import { afterEach, describe, expect, it, vi } from "vitest";
import { collect, writeToolNames } from "./catalogue";
import {
  googleBudgetNetworkSetting,
  googleEventWindow,
  googleRateLimited,
  googleSendTo,
  googleTargetField,
  googleUserList,
  nextPacificMidnight,
  normalizeGooglePlan,
  readbackTargets,
} from "../../src/platforms/google-ads/extended-writes";

const cid = "1234567890";
const root = `customers/${cid}/`;
const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
const tool = (name: string) => collect("google_ads", config).find((t) => t.name === name)!;
const data = (r: any) => JSON.parse(r.content[0].text);
afterEach(() => vi.unstubAllGlobals());

type Reply = (url: string, body: any) => Response | undefined;
function google(reply: Reply = () => undefined) {
  const calls: { url: string; body: any }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
    if (url.includes("oauth2")) return Response.json({ access_token: "x" });
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const custom = reply(url, body);
    if (custom) return custom;
    if (url.endsWith("googleAds:search") && String(body?.query).includes("FROM customer"))
      return Response.json({ results: [{ customer: { id: cid, currencyCode: "EUR", testAccount: false } }] });
    return Response.json({ results: [] });
  }));
  return calls;
}
const failure = (status: number, errorCode: Record<string, string>, details?: unknown) =>
  Response.json({ error: { details: [{ errors: [{ errorCode, message: "refused", ...(details ? { details } : {}) }] }] } }, { status });

describe("Google Ads write tools", () => {
  it("registers every write as a gated tool", () => {
    const writes = writeToolNames("google_ads");
    for (const name of [
      "google_ads_create_conversion_action", "google_ads_create_user_list", "google_ads_create_custom_audience",
      "google_ads_dismiss_recommendations", "google_ads_create_seasonality_adjustment", "google_ads_create_data_exclusion",
      "google_ads_remove_bidding_adjustments", "google_ads_set_budget_network_priorities", "google_ads_update_bidding_target",
    ]) expect(writes).toContain(name);
    expect(writes).toHaveLength(22);
  });
});

describe("apply plan normalisation", () => {
  it("accepts shared negative lists, portfolio strategies and goal updates", () => {
    expect(() => normalizeGooglePlan(cid, [
      { kind: "sharedSetOperation", create: { name: "Negatives", type: "NEGATIVE_KEYWORDS" } },
      { kind: "biddingStrategyOperation", create: { name: "Portfolio", targetRoas: { targetRoas: 3 } } },
      { kind: "campaignConversionGoalOperation", update: { resourceName: `${root}campaignConversionGoals/1~PURCHASE~WEBSITE`, biddable: true }, updateMask: "biddable" },
    ])).not.toThrow();
  });
  it("refuses to create or remove the goals Google creates with each campaign", () => {
    expect(() => normalizeGooglePlan(cid, [{ kind: "campaignConversionGoalOperation", create: { biddable: true } }])).toThrow("only updates");
  });
  it("rewrites a bare location or language constant into the object Google expects", () => {
    const [location, language] = normalizeGooglePlan(cid, [
      { kind: "campaignCriterionOperation", create: { campaign: `${root}campaigns/1`, location: "2250" } },
      { kind: "adGroupCriterionOperation", create: { adGroup: `${root}adGroups/1`, language: "languageConstants/1002" } },
    ]) as any[];
    expect(location.campaignCriterionOperation.create.location).toEqual({ geoTargetConstant: "geoTargetConstants/2250" });
    expect(language.adGroupCriterionOperation.create.language).toEqual({ languageConstant: "languageConstants/1002" });
  });
});

describe("apply plan outcomes", () => {
  const status = { customerId: cid, currency: "EUR", operations: [{ kind: "campaignOperation", update: { resourceName: `${root}campaigns/7`, status: "PAUSED" }, updateMask: "status" }] };
  const confirmed = async (reply: Reply) => {
    const calls = google(reply);
    const t = tool("google_ads_apply_plan");
    const preview = data(await t.handler(status));
    return { calls, answer: await t.handler({ ...status, confirm: true, expectedPlanHash: preview.planHash }) as any };
  };

  it("reports a 4xx refusal as rejected, nothing applied", async () => {
    const { answer } = await confirmed((url) => url.endsWith("mutate") ? failure(400, { fieldError: "REQUIRED" }) : undefined);
    expect(answer.isError).toBe(true);
    expect(data(answer)).toMatchObject({ applied: false, outcome: "rejected", httpStatus: 400 });
  });
  it("reports a quota refusal with the time to send it again", async () => {
    const { answer } = await confirmed((url) => url.endsWith("mutate") ? failure(429, { quotaError: "RESOURCE_TEMPORARILY_EXHAUSTED" }) : undefined);
    expect(data(answer)).toMatchObject({ applied: false, outcome: "rate_limited", quota: "short_term" });
  });
  it("settles an ambiguous reply to a status change by reading it back", async () => {
    const { calls, answer } = await confirmed((url, body) => {
      if (url.endsWith("mutate")) return Response.json({ error: { message: "internal" } }, { status: 500 });
      if (String(body?.query).includes("FROM campaign ")) return Response.json({ results: [{ campaign: { resourceName: `${root}campaigns/7`, status: "PAUSED" } }] });
      return undefined;
    });
    expect(data(answer)).toMatchObject({ applied: true, verification: { mode: "readback_after_error" } });
    expect(calls.filter((c) => c.url.endsWith("mutate"))).toHaveLength(1);
  });
  it("says nothing changed when the read shows the previous value", async () => {
    const { answer } = await confirmed((url, body) => {
      if (url.endsWith("mutate")) return Response.json({ error: { message: "internal" } }, { status: 500 });
      if (String(body?.query).includes("FROM campaign ")) return Response.json({ results: [{ campaign: { resourceName: `${root}campaigns/7`, status: "ENABLED" } }] });
      return undefined;
    });
    expect(answer.isError).toBe(true);
    expect(data(answer)).toMatchObject({ applied: false, outcome: "not_applied", retrySafe: true });
  });
  it("only settles simple updates of existing entities", () => {
    expect(readbackTargets([{ campaignOperation: { create: { name: "New" } } }])).toBeUndefined();
    expect(readbackTargets([{ campaignOperation: { update: { resourceName: `${root}campaigns/1`, biddingStrategy: "x" }, updateMask: "bidding_strategy" } }])).toBeUndefined();
  });
});

describe("quota refusals", () => {
  it("waits for the next Pacific midnight on the daily quota", () => {
    const now = Date.UTC(2026, 6, 15, 12, 0, 0);
    expect(new Date(nextPacificMidnight(now)).toISOString()).toBe("2026-07-16T07:00:00.000Z");
    const daily = googleRateLimited(400, [{ code: { quotaError: "RESOURCE_EXHAUSTED" } }], {}, now)!;
    expect(data(daily)).toMatchObject({ quota: "daily_operations", retryAt: "2026-07-16T07:05:00.000Z" });
  });
  it("uses Google's retry delay when longer than a minute", () => {
    const now = Date.UTC(2026, 0, 10, 9, 0, 0);
    const limited = googleRateLimited(429, [{ code: { quotaError: "RESOURCE_TEMPORARILY_EXHAUSTED" }, details: { quotaErrorDetails: { retryDelay: "120s" } } }], {}, now)!;
    expect(data(limited).retryAt).toBe("2026-01-10T09:02:00.000Z");
  });
  it("leaves other refusals alone", () => {
    expect(googleRateLimited(400, [{ code: { fieldError: "REQUIRED" } }])).toBeUndefined();
    expect(googleRateLimited(500, [])).toBeUndefined();
  });
});

describe("conversion actions", () => {
  const args = { customerId: cid, currency: "EUR", name: "Sign-up", category: "SIGNUP" };
  it("previews without network access and creates an ENABLED secondary action", async () => {
    const calls = google();
    const preview = data(await tool("google_ads_create_conversion_action").handler(args));
    expect(calls).toHaveLength(0);
    expect(preview.create).toMatchObject({ type: "WEBPAGE", status: "ENABLED", primaryForGoal: false, countingType: "ONE_PER_CLICK" });
  });
  it("refuses a customer whose conversions a manager tracks", async () => {
    const calls = google((url, body) => String(body?.query).includes("conversion_tracking_setting")
      ? Response.json({ results: [{ customer: { conversionTrackingSetting: { googleAdsConversionCustomer: "customers/9999999999" } } }] })
      : undefined);
    const t = tool("google_ads_create_conversion_action");
    const preview = data(await t.handler(args));
    const answer: any = await t.handler({ ...args, confirm: true, expectedPlanHash: preview.planHash });
    expect(data(answer)).toMatchObject({ applied: false, outcome: "rejected" });
    expect(calls.filter((c) => c.url.endsWith("mutate"))).toHaveLength(0);
  });
  it("reads the site tag from the event snippet", () => {
    expect(googleSendTo([{ eventSnippet: "gtag('event', 'conversion', {'send_to': 'AW-123456/AbC_d-1'});" }]))
      .toEqual({ sendTo: "AW-123456/AbC_d-1", conversionId: "123456", label: "AbC_d-1" });
    expect(googleSendTo([{ eventSnippet: "no tag" }])).toBeNull();
  });
});

describe("user lists", () => {
  it("builds a website visitors list from URL rules", () => {
    const list = googleUserList(cid, { kind: "website_visitors", name: "Pricing", urlRules: [{ operator: "CONTAINS", value: "example.com/pricing" }], excludeUrlRules: [{ operator: "CONTAINS", value: "/thanks" }] });
    expect(list.membershipLifeSpan).toBe("30");
    expect(list.ruleBasedUserList.flexibleRuleUserList.inclusiveOperands[0].rule.ruleItemGroups[0].ruleItems[0]).toEqual({ name: "url__", stringRuleItem: { operator: "CONTAINS", value: "example.com/pricing" } });
    expect(list.ruleBasedUserList.flexibleRuleUserList.exclusiveOperands).toHaveLength(1);
  });
  it("refuses fields that belong to another kind of list", () => {
    expect(() => googleUserList(cid, { kind: "combined", name: "Both", rules: [{ operator: "ALL", userListIds: ["1"] }], urlRules: [{ operator: "CONTAINS", value: "x" }] })).toThrow("does not apply");
    expect(() => googleUserList(cid, { kind: "customer_match", name: "CRM" })).toThrow("uploadKeyType");
  });
});

describe("seasonality adjustments and data exclusions", () => {
  it("keeps a window of at most 14 days with an exclusive end", () => {
    expect(googleEventWindow("2026-11-27", "2026-11-30")).toMatchObject({ startDateTime: "2026-11-27 00:00:00", endDateTime: "2026-11-30 00:00:00", hours: 72 });
    expect(() => googleEventWindow("2026-11-01", "2026-11-20")).toThrow("14 days");
    expect(() => googleEventWindow("2026-02-30", "2026-03-02")).toThrow("not a real date");
    expect(() => googleEventWindow("2026-03-02", "2026-03-02")).toThrow("after start");
  });
  it("refuses an adjustment of another customer before any request", async () => {
    const calls = google();
    await expect(tool("google_ads_remove_bidding_adjustments").handler({ customerId: cid, currency: "EUR", resourceNames: ["customers/9999999999/biddingDataExclusions/1"] })).rejects.toThrow("selected customer");
    expect(calls).toHaveLength(0);
  });
});

describe("budget network priorities", () => {
  it("puts the listed networks on the lower tier with their caps", () => {
    expect(googleBudgetNetworkSetting("PERFORMANCE_MAX", ["GOOGLE_DISPLAY"], { GOOGLE_DISPLAY: 10 })).toEqual({
      advertisingChannelType: "PERFORMANCE_MAX",
      channelPriorities: [
        { priorityTier: "TIER1", networkChannels: ["OWNED_AND_OPERATED", "SEARCH_PARTNER"] },
        { priorityTier: "TIER2", networkChannels: ["GOOGLE_DISPLAY"] },
      ],
      budgetCaps: [{ networkChannel: "GOOGLE_DISPLAY", capPercentMillis: 10000 }],
    });
  });
  it("refuses what Google refuses", () => {
    expect(() => googleBudgetNetworkSetting("SHOPPING", [])).toThrow("Performance Max, Search and Demand Gen");
    expect(() => googleBudgetNetworkSetting("DEMAND_GEN", ["SEARCH_PARTNER"])).toThrow("do not serve");
    expect(() => googleBudgetNetworkSetting("DEMAND_GEN", ["GOOGLE_DISPLAY"], { GOOGLE_DISPLAY: 5 })).toThrow("does not cap");
    expect(() => googleBudgetNetworkSetting("SEARCH", [], { SEARCH_PARTNER: 5 })).toThrow("lower priority tier");
  });
});

describe("bidding targets", () => {
  it("writes only the field of the strategy in place", () => {
    expect(googleTargetField("MAXIMIZE_CONVERSIONS", "cpa", "campaign")).toMatchObject({ path: "maximize_conversions.target_cpa_micros", field: "maximizeConversions" });
    expect(googleTargetField("TARGET_ROAS", "roas", "ad_group")).toMatchObject({ path: "target_roas" });
    expect(() => googleTargetField("TARGET_CPA", "roas", "campaign")).toThrow("never does");
    expect(() => googleTargetField("TARGET_CPA", "clear", "campaign")).toThrow("needs a target");
    expect(() => googleTargetField("MANUAL_CPC", "cpa", "campaign")).toThrow("no CPA or ROAS target");
  });
  it("previews the change in percent and flags a large one", async () => {
    google((_url, body) => String(body?.query).includes("FROM campaign WHERE")
      ? Response.json({ results: [{ campaign: { resourceName: `${root}campaigns/5`, name: "Search", advertisingChannelType: "SEARCH", biddingStrategyType: "TARGET_CPA", targetCpa: { targetCpaMicros: "20000000" } } }] })
      : undefined);
    const preview = data(await tool("google_ads_update_bidding_target").handler({ customerId: cid, currency: "EUR", campaignId: "5", targetCpa: 30 }));
    expect(preview).toMatchObject({ applied: false, before: "20.00 EUR", after: "30.00 EUR", changePercent: 50 });
    expect(preview.warning).toContain("50%");
    expect(preview.operation).toEqual({ update: { resourceName: `${root}campaigns/5`, targetCpa: { targetCpaMicros: "30000000" } }, updateMask: "target_cpa.target_cpa_micros" });
  });
  it("sends a campaign on a portfolio strategy to that strategy", async () => {
    google((_url, body) => String(body?.query).includes("FROM campaign WHERE")
      ? Response.json({ results: [{ campaign: { name: "Shared", biddingStrategyType: "TARGET_ROAS", biddingStrategy: `${root}biddingStrategies/77` } }] })
      : undefined);
    await expect(tool("google_ads_update_bidding_target").handler({ customerId: cid, currency: "EUR", campaignId: "5", targetRoasPercent: 400 })).rejects.toThrow('biddingStrategyId:"77"');
  });
});

describe("recommendations", () => {
  it("refuses recommendations of another customer", async () => {
    await expect(tool("google_ads_dismiss_recommendations").handler({ customerId: cid, currency: "EUR", resourceNames: ["customers/9999999999/recommendations/abc"] })).rejects.toThrow("selected customer");
  });
  it("dismisses after a matching preview and reads the result back", async () => {
    const name = `${root}recommendations/abc`;
    const calls = google((url, body) => {
      if (url.endsWith("recommendations:dismiss")) return Response.json({ results: [{ resourceName: name }] });
      if (String(body?.query).includes("FROM recommendation")) return Response.json({ results: [{ recommendation: { resourceName: name, dismissed: true } }] });
      return undefined;
    });
    const t = tool("google_ads_dismiss_recommendations");
    const preview = data(await t.handler({ customerId: cid, currency: "EUR", resourceNames: [name] }));
    const answer = data(await t.handler({ customerId: cid, currency: "EUR", resourceNames: [name], confirm: true, expectedPlanHash: preview.planHash }));
    expect(answer).toMatchObject({ applied: true, dismissed: [name], verification: { confirmed: true } });
    expect(calls.find((c) => c.url.endsWith("recommendations:dismiss"))!.body).toEqual({ operations: [{ resourceName: name }], partialFailure: true });
  });
});
