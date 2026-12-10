import { describe, expect, it } from "vitest";
import { GoogleAdsApiException } from "../../src/platforms/google-ads/types.js";
import { formatMcpToolError } from "../../src/core/errors.js";

/**
 * Google answers 403 METRIC_ACCESS_DENIED to the auction insights metrics on
 * every account. That is a refused metric, not a credential problem.
 */
describe("restricted metrics", () => {
  const denied = new GoogleAdsApiException("The caller does not have permission to access the metric.", 403, "PERMISSION_DENIED", "req-1", [
    { errorCode: { authorizationError: "METRIC_ACCESS_DENIED" }, message: "Metric access denied." },
  ]);

  it("is not reported as an authentication error", () => {
    expect(denied.isRestrictedMetricError).toBe(true);
    expect(denied.isAuthError).toBe(false);
    expect(denied.suggestion).toContain("impression share");
    const payload = JSON.parse(formatMcpToolError(denied).content[0].text);
    expect(payload.isAuth).toBe(false);
    expect(payload.suggestion).toContain("not publicly available");
  });

  it("leaves other 403 answers as authentication errors", () => {
    const other = new GoogleAdsApiException("User doesn't have permission to access customer.", 403, "PERMISSION_DENIED", "req-2", [
      { errorCode: { authorizationError: "USER_PERMISSION_DENIED" } },
    ]);
    expect(other.isAuthError).toBe(true);
    expect(JSON.parse(formatMcpToolError(other).content[0].text).isAuth).toBe(true);
  });
});
