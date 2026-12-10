import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "./catalogue";
import { adRender, callToActionText, googlePreviewResult, resolveCustomizers } from "../../src/platforms/google-ads/ad-preview.js";

/**
 * google_ads_get_ad_preview with a mocked fetch and synthetic rows shaped like
 * Google Ads API v26 searchStream batches.
 */

const CONFIG = {
  developerToken: "dev-token",
  clientId: "client-id",
  clientSecret: "client-secret",
  refreshToken: "refresh-token",
  loginCustomerId: "9998887777",
} as const;

type ToolResult = { content: [{ type: "text"; text: string }]; isError?: boolean };

function previewTool() {
  const tool = collect("google_ads", CONFIG).find((t) => t.name === "google_ads_get_ad_preview");
  if (!tool) throw new Error("google_ads_get_ad_preview is not registered");
  return tool;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const img = (id: string, w: number, h: number) => ({
  resourceName: `customers/1234567890/assets/${id}`,
  type: "IMAGE",
  imageAsset: { fullSize: { url: `https://tpc.googlesyndication.com/simgad/${id}`, widthPixels: String(w), heightPixels: String(h) } },
});

type Call = { url: string; body: Record<string, unknown> };

function stub(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "at-123", expires_in: 3600 });
    const call = { url, body: JSON.parse(init?.body ?? "{}") as Record<string, unknown> };
    calls.push(call);
    return answer(call);
  }));
  return calls;
}

async function run(args: Record<string, unknown>) {
  const result = await previewTool().handler(args) as ToolResult;
  expect(result.isError, result.content[0].text).not.toBe(true);
  return JSON.parse(result.content[0].text) as Record<string, any>;
}

afterEach(() => vi.unstubAllGlobals());

describe("pure helpers", () => {
  it("reads Google's shareable preview and its expiry, and refuses other hosts", () => {
    const response = { result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "https://ads.google.com/aw_cm/ExternalPreview?pt=abc" }, expirationDateTime: "2026-12-20 11:39:27" }] } };
    expect(googlePreviewResult(response)).toEqual({ url: "https://ads.google.com/aw_cm/ExternalPreview?pt=abc", expiresAt: "2026-12-20T11:39:27.000Z" });
    expect(googlePreviewResult({ result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "https://other.example/x" } }] } })).toBeNull();
    expect(googlePreviewResult({ result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "https://ads.google.com:8443/x" } }] } })).toBeNull();
    expect(googlePreviewResult({ result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "http://ads.google.com/x" } }] } })).toBeNull();
    expect(googlePreviewResult({})).toBeNull();
  });

  it("resolves customizers to their default text and spells calls to action", () => {
    expect(resolveCustomizers("Buy {KeyWord:Running Shoes} today")).toBe("Buy Running Shoes today");
    expect(resolveCustomizers("Sale {=Prices.Discount} now")).toBe("Sale now");
    expect(callToActionText("SHOP_NOW")).toBe("Shop now");
    expect(callToActionText("UNSPECIFIED")).toBeUndefined();
  });

  it("keeps images from Google's asset host only", () => {
    const row = { adGroupAd: { ad: { type: "RESPONSIVE_DISPLAY_AD", finalUrls: ["https://www.example.com/shoes"], responsiveDisplayAd: {
      headlines: [{ text: "Trail shoes" }],
      marketingImages: [{ asset: "customers/1234567890/assets/1" }, { asset: "customers/1234567890/assets/2" }],
    } } } };
    const assets = new Map<string, Record<string, unknown>>([
      ["customers/1234567890/assets/1", img("1", 1200, 628)],
      ["customers/1234567890/assets/2", { imageAsset: { fullSize: { url: "https://cdn.example.net/a.jpg" } } }],
    ]);
    const render = adRender(row, assets)!;
    expect(render.kind).toBe("display");
    expect(render.images.landscape.map((i) => i.url)).toEqual(["https://tpc.googlesyndication.com/simgad/1"]);
    expect(render.displayUrl).toBe("example.com");
  });
});

describe("google_ads_get_ad_preview", () => {
  it("draws a Performance Max asset group and keeps Google's shareable page", async () => {
    const calls = stub((call) => {
      if (call.url.endsWith(":generateShareablePreviews")) {
        return json({ result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "https://ads.google.com/aw_cm/ExternalPreview?pt=abc" }, expirationDateTime: "2026-12-20 11:39:27" }] } });
      }
      const query = String(call.body.query ?? "");
      if (/FROM asset_group_asset/.test(query)) {
        return json([{ results: [
          { assetGroupAsset: { fieldType: "HEADLINE" }, asset: { textAsset: { text: "Trail shoes" } } },
          { assetGroupAsset: { fieldType: "HEADLINE" }, asset: { textAsset: { text: "Trail shoes" } } },
          { assetGroupAsset: { fieldType: "DESCRIPTION" }, asset: { textAsset: { text: "Light and grippy." } } },
          { assetGroupAsset: { fieldType: "BUSINESS_NAME" }, asset: { textAsset: { text: "Example Outdoor" } } },
          { assetGroupAsset: { fieldType: "LOGO" }, asset: img("10", 500, 500) },
          { assetGroupAsset: { fieldType: "SQUARE_MARKETING_IMAGE" }, asset: img("11", 1200, 1200) },
          { assetGroupAsset: { fieldType: "YOUTUBE_VIDEO" }, asset: { youtubeVideoAsset: { youtubeVideoId: "abcDEF12345" } } },
          { assetGroupAsset: { fieldType: "CALL_TO_ACTION_SELECTION" }, asset: { callToActionAsset: { callToAction: "SHOP_NOW" } } },
        ] }]);
      }
      return json([{ results: [{ assetGroup: { id: "55", name: "Spring range", finalUrls: ["https://www.example.com/spring"], status: "ENABLED" }, campaign: { name: "PMax spring" } }] }]);
    });
    const payload = await run({ customerId: "123-456-7890", assetGroupId: "55" });
    expect(payload.render).toMatchObject({
      kind: "performance_max",
      name: "Spring range",
      businessName: "Example Outdoor",
      headlines: ["Trail shoes"],
      descriptions: ["Light and grippy."],
      callToAction: "Shop now",
      displayUrl: "example.com",
      logo: { url: "https://tpc.googlesyndication.com/simgad/10", width: 500, height: 500 },
    });
    expect(payload.render.videos[0].youtubeId).toBe("abcDEF12345");
    expect(payload.previews).toEqual([{ format: "GOOGLE_PMAX", label: "Google surfaces", url: "https://ads.google.com/aw_cm/ExternalPreview?pt=abc", frameable: false, expiresAt: "2026-12-20T11:39:27.000Z" }]);
    const share = calls.find((c) => c.url.endsWith(":generateShareablePreviews"))!;
    expect(share.url).toContain("/v26/customers/1234567890:generateShareablePreviews");
    expect(share.body).toEqual({ operation: { shareablePreviews: [{ assetGroup: "customers/1234567890/assetGroups/55", previewType: "UI_PREVIEW" }] } });
  });

  it("still draws the asset group when Google refuses its shareable page", async () => {
    stub((call) => {
      if (call.url.endsWith(":generateShareablePreviews")) return json({ error: { code: 400, status: "INVALID_ARGUMENT", message: "Preview not available." } }, 400);
      if (/FROM asset_group_asset/.test(String(call.body.query))) return json([{ results: [{ assetGroupAsset: { fieldType: "HEADLINE" }, asset: { textAsset: { text: "Trail shoes" } } }] }]);
      return json([{ results: [{ assetGroup: { id: "55", name: "Spring range" } }] }]);
    });
    const payload = await run({ customerId: "1234567890", assetGroupId: "55" });
    expect(payload.render.headlines).toEqual(["Trail shoes"]);
    expect(payload.previews).toEqual([]);
    expect(payload.warnings[0].area).toBe("ad_preview_shareable");
  });

  it("draws a responsive search ad by adId", async () => {
    stub(() => json([{ results: [{ adGroupAd: { status: "ENABLED", ad: { id: "77", type: "RESPONSIVE_SEARCH_AD", finalUrls: ["https://www.example.com/"], responsiveSearchAd: {
      headlines: [{ text: "Trail shoes" }, { text: "Free returns" }], descriptions: [{ text: "Light and grippy." }], path1: "shoes", path2: "trail",
    } } }, campaign: { name: "Search shoes" } }] }]));
    const payload = await run({ customerId: "1234567890", adId: "77" });
    expect(payload.render).toMatchObject({ kind: "search", adType: "RESPONSIVE_SEARCH_AD", headlines: ["Trail shoes", "Free returns"], displayUrl: "example.com/shoes/trail" });
    expect(payload.ad).toMatchObject({ id: "77", campaignName: "Search shoes", status: "ENABLED" });
  });

  it("explains why a Shopping ad has nothing to draw", async () => {
    stub(() => json([{ results: [{ adGroupAd: { ad: { id: "88", type: "SHOPPING_PRODUCT_AD" } } }] }]));
    const payload = await run({ customerId: "1234567890", adId: "88" });
    expect(payload.render).toBeUndefined();
    expect(payload.warnings[0].message).toContain("product feed");
  });

  it("asks for exactly one of assetGroupId or adId without calling Google", async () => {
    const calls = stub(() => json([]));
    const payload = await run({ customerId: "1234567890" });
    expect(payload.warnings[0].message).toContain("exactly one");
    expect(calls).toHaveLength(0);
  });
});
