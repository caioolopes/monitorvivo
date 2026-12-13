import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn().mockResolvedValue({ messageId: "test" }),
}));

vi.mock("nodemailer", () => ({
  default: { createTransport: mocks.createTransport },
}));

import email from "../../infra/email";

describe("configuração SMTP", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("configura Gmail com TLS e converte porta/secure para os tipos corretos", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EMAIL_SMTP_HOST", "smtp.gmail.com");
    vi.stubEnv("EMAIL_SMTP_PORT", "465");
    vi.stubEnv("EMAIL_SMTP_USER", "conta@gmail.com");
    vi.stubEnv("EMAIL_SMTP_PASSWORD", "app-password");
    vi.stubEnv("EMAIL_SMTP_SECURE", "true");
    vi.stubEnv("EMAIL_FROM", "conta@gmail.com");

    expect(email.getSmtpConfiguration()).toMatchObject({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      username: "conta@gmail.com",
      from: "conta@gmail.com",
    });
  });

  it("remove a formatação de espaços da senha de aplicativo do Gmail", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EMAIL_SMTP_HOST", "smtp.gmail.com");
    vi.stubEnv("EMAIL_SMTP_PORT", "465");
    vi.stubEnv("EMAIL_SMTP_USER", "conta@gmail.com");
    vi.stubEnv("EMAIL_SMTP_PASSWORD", "abcd efgh ijkl mnop");
    vi.stubEnv("EMAIL_SMTP_SECURE", "true");
    vi.stubEnv("EMAIL_FROM", "conta@gmail.com");
    mocks.createTransport.mockReturnValue({ sendMail: mocks.sendMail });

    await email.sendPasswordResetEmail(
      "user@example.com",
      "123456",
      email.getSmtpConfiguration(),
    );

    expect(mocks.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        auth: { user: "conta@gmail.com", pass: "abcdefghijklmnop" },
      }),
    );
  });

  it("trata uma rejeição SMTP do destinatário como falha", async () => {
    const configuration = {
      host: "smtp.example.test",
      port: 587,
      secure: false,
      username: "mailer@example.test",
      password: "secret",
      from: "mailer@example.test",
    };
    mocks.createTransport.mockReturnValue({
      sendMail: vi
        .fn()
        .mockResolvedValue({ accepted: [], rejected: ["user@example.com"] }),
    });

    await expect(
      email.sendPasswordResetEmail("user@example.com", "123456", configuration),
    ).rejects.toThrow("Não foi possível enviar o email de recuperação.");
  });

  it("não envia credenciais ao frontend e usa autenticação no Nodemailer", async () => {
    const configuration = {
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      username: "conta@gmail.com",
      password: "app-password",
      from: "conta@gmail.com",
    };
    mocks.createTransport.mockReturnValue({ sendMail: mocks.sendMail });

    await email.sendPasswordResetEmail("user@example.com", "123456", configuration);

    expect(mocks.createTransport).toHaveBeenCalledWith({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: "conta@gmail.com", pass: "app-password" },
    });
    expect(mocks.sendMail).toHaveBeenCalledWith(expect.objectContaining({
      from: "conta@gmail.com",
      to: "user@example.com",
    }));
  });

  it("mantém MailDev sem autenticação no desenvolvimento", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("EMAIL_SMTP_HOST", "localhost");
    vi.stubEnv("EMAIL_SMTP_PORT", "1025");
    vi.stubEnv("EMAIL_SMTP_USER", "");
    vi.stubEnv("EMAIL_SMTP_PASSWORD", "");
    vi.stubEnv("EMAIL_SMTP_SECURE", "false");
    vi.stubEnv("EMAIL_FROM", "");

    expect(email.getSmtpConfiguration()).toMatchObject({
      host: "localhost",
      port: 1025,
      secure: false,
      from: "no-reply@alivemonitor.local",
    });
  });

  it("rejeita secure inválido e SMTP local em produção", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EMAIL_SMTP_HOST", "smtp.gmail.com");
    vi.stubEnv("EMAIL_SMTP_PORT", "465");
    vi.stubEnv("EMAIL_SMTP_USER", "conta@gmail.com");
    vi.stubEnv("EMAIL_SMTP_PASSWORD", "app-password");
    vi.stubEnv("EMAIL_SMTP_SECURE", "not-a-boolean");
    expect(() => email.getSmtpConfiguration()).toThrow();

    vi.stubEnv("EMAIL_SMTP_SECURE", "true");
    vi.stubEnv("EMAIL_SMTP_HOST", "localhost");
    expect(() => email.getSmtpConfiguration()).toThrow();
  });
});
