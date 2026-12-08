import { authLogger } from "@/lib/auth/logger";

describe("authLogger", () => {
  afterEach(() => jest.restoreAllMocks());

  it("logs the code and the error message but never the profile", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    authLogger.error!("OAUTH_PARSE_PROFILE_ERROR", {
      error: new Error("EMAIL_HASH_SECRET is not set"),
      OAuthProfile: { email: "leak@example.com", name: "Leak" },
    } as never);
    const printed = JSON.stringify(spy.mock.calls);
    expect(printed).toContain("OAUTH_PARSE_PROFILE_ERROR");
    expect(printed).toContain("EMAIL_HASH_SECRET is not set");
    expect(printed).not.toContain("leak@example.com");
    expect(printed).not.toContain("Leak");
  });

  it("handles an Error passed directly as metadata", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    authLogger.error!("SOME_CODE", new Error("boom"));
    expect(JSON.stringify(spy.mock.calls)).toContain("boom");
  });

  it("warn logs only the code", () => {
    const spy = jest.spyOn(console, "warn").mockImplementation(() => {});
    authLogger.warn!("SOME_WARNING" as never);
    expect(spy).toHaveBeenCalledWith("[next-auth][warn]", "SOME_WARNING");
  });

  it("does not print a forged code, from error or warn", () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const forged = "FAKE\n[next-auth][error] FORGED";
    authLogger.error!(forged as never, new Error("x"));
    authLogger.warn!(forged as never);
    for (const spy of [err, warn]) {
      const printed = JSON.stringify(spy.mock.calls);
      expect(printed).toContain("INVALID_CODE");
      expect(printed).not.toContain("FORGED");
    }
  });

  it("prints next-auth adapter error codes as is", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    authLogger.error!("adapter_error_createUser" as never, new Error("x"));
    expect(spy.mock.calls[0][1]).toBe("adapter_error_createUser");
  });

  it("prints a code longer than 64 characters as INVALID_CODE", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    authLogger.error!("A".repeat(65) as never, new Error("x"));
    authLogger.error!("A".repeat(64) as never, new Error("x"));
    expect(spy.mock.calls[0][1]).toBe("INVALID_CODE");
    expect(spy.mock.calls[1][1]).toBe("A".repeat(64));
  });

  it("strips control characters such as ANSI escapes from the message", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    authLogger.error!("CODE", new Error("\u001b[31mred"));
    expect(spy.mock.calls[0][2]).not.toContain("\u001b");
    expect(spy.mock.calls[0][2]).toContain("red");
  });

  it("prints a non-string code as INVALID_CODE", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    authLogger.error!({ a: 1 } as never, undefined as never);
    expect(spy).toHaveBeenCalledWith("[next-auth][error]", "INVALID_CODE", "");
  });

  it("prints the message without newlines and capped", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    authLogger.error!("CODE", new Error("line1\nline2\r\nline3"));
    expect(spy.mock.calls[0][2]).toBe("line1 line2 line3");
    authLogger.error!("CODE", new Error("a".repeat(900)));
    expect(spy.mock.calls[1][2]).toHaveLength(500);
  });

  it("falls back to metadata.message, then a string metadata.error", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    authLogger.error!("CODE", { message: "from message\nx" } as never);
    authLogger.error!("CODE", { error: "from error" } as never);
    expect(spy.mock.calls[0][2]).toBe("from message x");
    expect(spy.mock.calls[1][2]).toBe("from error");
  });

  it("debug is a no-op that prints nothing", () => {
    expect(authLogger.debug).toBeDefined();
    const spies = (["log", "debug", "warn", "error"] as const).map((m) =>
      jest.spyOn(console, m).mockImplementation(() => {})
    );
    authLogger.debug!("PROFILE_DATA", { OAuthProfile: { email: "leak@example.com" } });
    spies.forEach((s) => expect(s).not.toHaveBeenCalled());
  });
});
