import { beforeEach, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("../../infra/database", () => ({
  default: { query },
}));

import passwordReset from "../../models/password-reset";

describe("modelo de recuperação de senha", () => {
  beforeEach(() => {
    query.mockResolvedValue({ rows: [{ status: "created" }] });
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("PASSWORD_RESET_SECRET", "test-secret");
  });

  it("persiste o hash do código e aplica a janela de expiração/rate limit", async () => {
    await expect(passwordReset.createForEmail(" User@Example.COM ", "hash", 15)).resolves.toBe("created");

    const queryObject = query.mock.calls[0][0];
    expect(queryObject.text).toContain("INSERT INTO password_reset_tokens");
    expect(queryObject.text).toContain("pg_advisory_xact_lock");
    expect(queryObject.values).toEqual(["user@example.com", "hash", 15]);
    expect(queryObject.text).toContain("'user_not_found'");
    expect(queryObject.text).toContain("'rate_limited'");
  });
});
