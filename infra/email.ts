import nodemailer from "nodemailer";
import { ServiceError } from "./errors";

export interface SmtpConfiguration {
  host: string;
  port: number;
  secure: boolean;
  username?: string;
  password?: string;
  from: string;
}

function getEnvironmentValue(...names: string[]) {
  return names.map((name) => process.env[name]?.trim()).find(Boolean);
}

function getBooleanEnvironmentValue(name: string, fallback: boolean) {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;
  if (value === "true") return true;
  if (value === "false") return false;

  throw new ServiceError({
    message: "A configuração de segurança SMTP é inválida.",
    cause: new Error(`${name} must be either true or false.`),
  });
}

/** Reads SMTP settings without exposing credentials to the client bundle. */
function getSmtpConfiguration(): SmtpConfiguration | null {
  // EMAIL_SMTP_* is the documented format; SMTP_* remains supported for compatibility.
  const host = getEnvironmentValue("EMAIL_SMTP_HOST", "SMTP_HOST");
  const port = getEnvironmentValue("EMAIL_SMTP_PORT", "SMTP_PORT");
  const username = getEnvironmentValue("EMAIL_SMTP_USER", "SMTP_USER");
  const configuredPassword = getEnvironmentValue(
    "EMAIL_SMTP_PASSWORD",
    "SMTP_PASSWORD",
  );
  const from = getEnvironmentValue("EMAIL_FROM", "EMAIL_SMTP_FROM", "SMTP_FROM");

  if (!host && !port && !username && !configuredPassword && !from) {
    if (process.env.NODE_ENV === "production") {
      throw new ServiceError({
        message: "O envio de emails não está configurado.",
        cause: new Error("SMTP configuration is missing."),
      });
    }
    return null;
  }

  if (!host || !port) {
    throw new ServiceError({
      message: "A configuração SMTP está incompleta.",
      cause: new Error("SMTP configuration is incomplete."),
    });
  }

  // Validação técnica da porta
  // Garante que a porta informada é um número inteiro válido para conexões de rede (entre 1 e 65535).
  const portNumber = Number(port);
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
    throw new ServiceError({
      message: "A porta SMTP configurada é inválida.",
      cause: new Error("SMTP_PORT must be a valid TCP port."),
    });
  }

  if ((username && !configuredPassword) || (!username && configuredPassword)) {
    throw new ServiceError({
      message: "A autenticação SMTP está incompleta.",
      cause: new Error("SMTP_USER and SMTP_PASSWORD must be configured together."),
    });
  }

  const secure = getBooleanEnvironmentValue(
    "EMAIL_SMTP_SECURE",
    portNumber === 465,
  );

  if (portNumber === 465 && !secure) {
    throw new ServiceError({
      message: "A porta SMTP 465 exige uma conexão TLS segura.",
      cause: new Error("SMTP port 465 must use secure TLS."),
    });
  }

  if (process.env.NODE_ENV === "production") {
    if (/^(localhost|127\.0\.0\.1|::1)$/i.test(host)) {
      throw new ServiceError({
        message: "O SMTP de produção não pode apontar para um serviço local.",
        cause: new Error("Local SMTP hosts are not allowed in production."),
      });
    }

    if (!username || !configuredPassword) {
      throw new ServiceError({
        message: "A autenticação SMTP é obrigatória em produção.",
        cause: new Error("SMTP credentials are required in production."),
      });
    }
  }

  // Google displays app passwords grouped with spaces, but SMTP authentication
  // must receive the value without that presentation formatting.
  const password = normalizeSmtpPassword(host, configuredPassword);

  // A porta 1025 (MailHog/Mailpit) normalmente não exige autenticação.
  return {
    host,
    port: portNumber,
    secure,
    username,
    password,
    from: from || username || "no-reply@alivemonitor.local",
  };
}

// 2. DISPARO DO EMAIL
// Função assíncrona que recebe o destinatário, o código gerado pelo seu banco de dados, e as configurações validadas acima.
async function sendPasswordResetEmail(
  recipient: string,
  code: string,
  configuration: SmtpConfiguration,
  requestId?: string,
) {
  const transporter = nodemailer.createTransport({
    host: configuration.host,
    port: configuration.port,
    secure: configuration.secure,
    ...(configuration.username && configuration.password
      ? { auth: { user: configuration.username, pass: configuration.password } }
      : {}),
  });

  logEmailEvent("send_started", requestId);
  try {
    const result = await transporter.sendMail({
      from: configuration.from,
      to: recipient,
      subject: "Código para redefinir sua senha do AliveMonitor",
      text: `Seu código de recuperação de senha é ${code}. Ele expira em 15 minutos. Se você não solicitou esta alteração, ignore esta mensagem.`,
    });
    const accepted = Array.isArray(result?.accepted) ? result.accepted : [];
    const rejected = Array.isArray(result?.rejected) ? result.rejected : [];
    const recipientAccepted = accepted.some(
      (address) =>
        typeof address === "string" &&
        address.toLowerCase() === recipient.trim().toLowerCase(),
    );

    logEmailEvent("smtp_confirmed", requestId, {
      acceptedCount: accepted.length,
      rejectedCount: rejected.length,
      responseCode: getSafeResponseCode(result),
    });

    // Nodemailer may resolve when a recipient was rejected at the SMTP
    // envelope stage. Treat that as a failed handoff so the token is rolled back.
    if (Array.isArray(result?.accepted) && !recipientAccepted) {
      throw new Error("SMTP rejected the password reset recipient.");
    }

    logEmailEvent("send_succeeded", requestId);
  } catch (cause) {
    logEmailEvent("send_failed", requestId, {
      errorType: cause instanceof Error ? cause.name : "UnknownError",
      errorCode: getSafeErrorCode(cause),
      responseCode: getSafeResponseCode(cause),
    });
    throw new ServiceError({
      message: "Não foi possível enviar o email de recuperação.",
      cause,
    });
  }
}

function normalizeSmtpPassword(host: string, password?: string) {
  if (!password) return password;
  return /(?:^|\.)gmail\.com$|(?:^|\.)googlemail\.com$/i.test(host)
    ? password.replace(/\s+/g, "")
    : password;
}

function logEmailEvent(event: string, requestId?: string, details = {}) {
  console.info(
    JSON.stringify({
      event: `password_reset.email.${event}`,
      ...(requestId ? { requestId } : {}),
      ...details,
    }),
  );
}

function getSafeErrorCode(error: unknown) {
  if (!error || typeof error !== "object" || !("code" in error)) return undefined;
  const code = error.code;
  return typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code)
    ? code
    : undefined;
}

function getSafeResponseCode(error: unknown) {
  if (!error || typeof error !== "object" || !("responseCode" in error)) {
    return undefined;
  }
  const responseCode = error.responseCode;
  return typeof responseCode === "number" && Number.isInteger(responseCode)
    ? responseCode
    : undefined;
}

const email = {
  getSmtpConfiguration,
  sendPasswordResetEmail,
};

export default email;
