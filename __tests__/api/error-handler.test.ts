import { handleServiceError, passwordGateBusyResponse } from "@/lib/api/error-handler";
import { ServiceError } from "@/lib/services/errors";

describe("handleServiceError", () => {
  it("tells the caller when to retry a request the password gate turned away", () => {
    const res = handleServiceError(new ServiceError("Too many requests", "TOO_MANY_REQUESTS"));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("2");
  });

  it("sends no Retry-After with other errors", () => {
    const res = handleServiceError(new ServiceError("Permission denied", "FORBIDDEN"));

    expect(res.status).toBe(403);
    expect(res.headers.get("Retry-After")).toBeNull();
  });

  it("matches the header of the direct busy response", () => {
    const res = passwordGateBusyResponse();

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("2");
  });
});
