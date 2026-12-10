/**
 * google-ads-mcp-server: an open-source MCP server for the Google Ads API.
 * Copyright 2026 GetMCPAds. https://www.getmcpads.com
 * SPDX-License-Identifier: Apache-2.0
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { formatMcpToolError } from "../../core/errors.js";
import type { GoogleAdsClient } from "./client.js";

type ToolSuccessFormatter = (data: unknown) => { content: Array<{ type: "text"; text: string }> };
type Row = Record<string, unknown>;

/**
 * The only host a shareable preview link may point to. The server never
 * fetches it: the link is returned for a person to open in a browser.
 */
export const GOOGLE_PREVIEW_HOSTS = ["ads.google.com"];

/** Images are kept only from Google's own asset host, never from an arbitrary URL. */
const IMAGE_HOSTS = ["tpc.googlesyndication.com"];
const CAP = { headlines: 15, longHeadlines: 5, descriptions: 5, images: 8, videos: 6 };

export type RenderImage = { url: string; width?: number; height?: number };
export type RenderVideo = { youtubeId: string; thumbnail: string; placement?: "in_feed" | "in_stream" | "shorts" };
export type GoogleRender = {
  kind: "performance_max" | "search" | "demand_gen" | "display" | "video";
  adType?: string;
  name?: string;
  businessName?: string;
  finalUrl?: string;
  displayUrl?: string;
  callToAction?: string;
  headlines: string[];
  longHeadlines: string[];
  descriptions: string[];
  logo?: RenderImage;
  landscapeLogo?: RenderImage;
  images: { landscape: RenderImage[]; square: RenderImage[]; portrait: RenderImage[] };
  videos: RenderVideo[];
  counts: { headlines: number; longHeadlines: number; descriptions: number; images: number; videos: number };
};

function record(value: unknown): Row | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : undefined;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function num(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Ad customizers such as {KeyWord:Shoes} resolve to their default text. */
export function resolveCustomizers(value: string): string {
  return value.replace(/\{[^{}:]+:([^{}]*)\}/g, "$1").replace(/\{[^{}]*\}/g, "").replace(/\s+/g, " ").trim();
}

export function callToActionText(value: unknown): string | undefined {
  const raw = text(value);
  if (!raw || raw === "UNSPECIFIED" || raw === "UNKNOWN" || raw === "AUTOMATED") return undefined;
  if (!/^[A-Z_]+$/.test(raw)) return raw;
  const words = raw.toLowerCase().split("_");
  return words.join(" ").replace(/^./, (c) => c.toUpperCase());
}

function image(asset: Row | undefined): RenderImage | undefined {
  const full = record(record(asset?.imageAsset)?.fullSize);
  const raw = text(full?.url);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !IMAGE_HOSTS.includes(url.hostname)) return undefined;
    return { url: url.toString(), width: num(full?.widthPixels), height: num(full?.heightPixels) };
  } catch {
    return undefined;
  }
}

function video(asset: Row | undefined, placement?: RenderVideo["placement"]): RenderVideo | undefined {
  const id = text(record(asset?.youtubeVideoAsset)?.youtubeVideoId);
  if (!id || !/^[A-Za-z0-9_-]{6,20}$/.test(id)) return undefined;
  return { youtubeId: id, thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, ...(placement ? { placement } : {}) };
}

function ratioOf(img: RenderImage): "landscape" | "square" | "portrait" {
  if (!img.width || !img.height) return "landscape";
  const r = img.width / img.height;
  return r > 1.1 ? "landscape" : r < 0.9 ? "portrait" : "square";
}

function displayUrl(finalUrl: string | undefined, path1?: string, path2?: string): string | undefined {
  if (!finalUrl) return undefined;
  try {
    const host = new URL(finalUrl).hostname.replace(/^www\./, "");
    return [host, path1, path2].filter(Boolean).join("/");
  } catch {
    return undefined;
  }
}

function uniq(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((v): v is string => Boolean(v)).map(resolveCustomizers).filter(Boolean))];
}

function empty(kind: GoogleRender["kind"]): GoogleRender {
  return { kind, headlines: [], longHeadlines: [], descriptions: [], images: { landscape: [], square: [], portrait: [] }, videos: [], counts: { headlines: 0, longHeadlines: 0, descriptions: 0, images: 0, videos: 0 } };
}

function finish(render: GoogleRender): GoogleRender {
  const images = [...render.images.landscape, ...render.images.square, ...render.images.portrait];
  render.counts = { headlines: render.headlines.length, longHeadlines: render.longHeadlines.length, descriptions: render.descriptions.length, images: images.length, videos: render.videos.length };
  render.headlines = render.headlines.slice(0, CAP.headlines);
  render.longHeadlines = render.longHeadlines.slice(0, CAP.longHeadlines);
  render.descriptions = render.descriptions.slice(0, CAP.descriptions);
  render.images = { landscape: render.images.landscape.slice(0, CAP.images), square: render.images.square.slice(0, CAP.images), portrait: render.images.portrait.slice(0, CAP.images) };
  render.videos = render.videos.slice(0, CAP.videos);
  return render;
}

function placeImage(render: GoogleRender, img: RenderImage | undefined, ratio?: "landscape" | "square" | "portrait") {
  if (!img) return;
  const bucket = render.images[ratio ?? ratioOf(img)];
  if (!bucket.some((i) => i.url === img.url)) bucket.push(img);
}

export function assetGroupRender(rows: Row[], group: Row | undefined): GoogleRender {
  const render = empty("performance_max");
  const headlines: string[] = [];
  const longHeadlines: string[] = [];
  const descriptions: string[] = [];
  for (const row of rows) {
    const asset = record(row.asset);
    const field = text(record(row.assetGroupAsset)?.fieldType);
    const words = text(record(asset?.textAsset)?.text);
    switch (field) {
      case "HEADLINE": if (words) headlines.push(words); break;
      case "LONG_HEADLINE": if (words) longHeadlines.push(words); break;
      case "DESCRIPTION": if (words) descriptions.push(words); break;
      case "BUSINESS_NAME": render.businessName ??= words; break;
      case "CALL_TO_ACTION_SELECTION": render.callToAction ??= callToActionText(record(asset?.callToActionAsset)?.callToAction); break;
      case "LOGO": render.logo ??= image(asset); break;
      case "LANDSCAPE_LOGO": render.landscapeLogo ??= image(asset); break;
      case "MARKETING_IMAGE": placeImage(render, image(asset), "landscape"); break;
      case "SQUARE_MARKETING_IMAGE": placeImage(render, image(asset), "square"); break;
      case "PORTRAIT_MARKETING_IMAGE": case "TALL_PORTRAIT_MARKETING_IMAGE": placeImage(render, image(asset), "portrait"); break;
      case "YOUTUBE_VIDEO": { const v = video(asset); if (v && !render.videos.some((x) => x.youtubeId === v.youtubeId)) render.videos.push(v); break; }
    }
  }
  const assetGroup = record(group?.assetGroup);
  render.name = text(assetGroup?.name);
  render.finalUrl = text(list(assetGroup?.finalUrls)[0]);
  render.displayUrl = displayUrl(render.finalUrl, text(assetGroup?.path1), text(assetGroup?.path2));
  render.headlines = uniq(headlines);
  render.longHeadlines = uniq(longHeadlines);
  render.descriptions = uniq(descriptions);
  return finish(render);
}

const AD_FIELDS = [
  "ad_group_ad.ad.id", "ad_group_ad.ad.type", "ad_group_ad.ad.name", "ad_group_ad.ad.final_urls", "ad_group_ad.status", "campaign.name", "campaign.advertising_channel_type",
  "ad_group_ad.ad.responsive_search_ad.headlines", "ad_group_ad.ad.responsive_search_ad.descriptions", "ad_group_ad.ad.responsive_search_ad.path1", "ad_group_ad.ad.responsive_search_ad.path2",
  "ad_group_ad.ad.responsive_display_ad.marketing_images", "ad_group_ad.ad.responsive_display_ad.square_marketing_images", "ad_group_ad.ad.responsive_display_ad.logo_images",
  "ad_group_ad.ad.responsive_display_ad.headlines", "ad_group_ad.ad.responsive_display_ad.long_headline", "ad_group_ad.ad.responsive_display_ad.descriptions",
  "ad_group_ad.ad.responsive_display_ad.business_name", "ad_group_ad.ad.responsive_display_ad.call_to_action_text", "ad_group_ad.ad.responsive_display_ad.youtube_videos",
  "ad_group_ad.ad.demand_gen_multi_asset_ad.marketing_images", "ad_group_ad.ad.demand_gen_multi_asset_ad.square_marketing_images", "ad_group_ad.ad.demand_gen_multi_asset_ad.portrait_marketing_images",
  "ad_group_ad.ad.demand_gen_multi_asset_ad.logo_images", "ad_group_ad.ad.demand_gen_multi_asset_ad.headlines", "ad_group_ad.ad.demand_gen_multi_asset_ad.descriptions",
  "ad_group_ad.ad.demand_gen_multi_asset_ad.business_name", "ad_group_ad.ad.demand_gen_multi_asset_ad.call_to_action_text",
  "ad_group_ad.ad.demand_gen_carousel_ad.business_name", "ad_group_ad.ad.demand_gen_carousel_ad.logo_image", "ad_group_ad.ad.demand_gen_carousel_ad.headline",
  "ad_group_ad.ad.demand_gen_carousel_ad.description", "ad_group_ad.ad.demand_gen_carousel_ad.call_to_action_text", "ad_group_ad.ad.demand_gen_carousel_ad.carousel_cards",
  "ad_group_ad.ad.demand_gen_video_responsive_ad.headlines", "ad_group_ad.ad.demand_gen_video_responsive_ad.long_headlines", "ad_group_ad.ad.demand_gen_video_responsive_ad.descriptions",
  "ad_group_ad.ad.demand_gen_video_responsive_ad.videos", "ad_group_ad.ad.demand_gen_video_responsive_ad.logo_images", "ad_group_ad.ad.demand_gen_video_responsive_ad.business_name",
  "ad_group_ad.ad.demand_gen_video_responsive_ad.call_to_actions",
  "ad_group_ad.ad.video_responsive_ad.headlines", "ad_group_ad.ad.video_responsive_ad.long_headlines", "ad_group_ad.ad.video_responsive_ad.descriptions",
  "ad_group_ad.ad.video_responsive_ad.videos", "ad_group_ad.ad.video_responsive_ad.call_to_actions",
];

function texts(value: unknown): string[] {
  return list(value).map((v) => text(record(v)?.text)).filter((v): v is string => Boolean(v));
}

function assetRefs(value: unknown): string[] {
  return list(value).map((v) => text(record(v)?.asset)).filter((v): v is string => Boolean(v));
}

function videoPlacement(entry: unknown): RenderVideo["placement"] {
  const prefs = record(record(record(entry)?.adVideoAssetInfo)?.adVideoAssetInventoryPreferences);
  if (prefs?.shortsPreference === true && prefs.inFeedPreference !== true && prefs.inStreamPreference !== true) return "shorts";
  if (prefs?.inStreamPreference === true && prefs.inFeedPreference !== true) return "in_stream";
  if (prefs?.inFeedPreference === true) return "in_feed";
  return undefined;
}

export function adAssetNames(ad: Row): string[] {
  const names: string[] = [];
  for (const key of ["responsiveDisplayAd", "demandGenMultiAssetAd", "demandGenCarouselAd", "demandGenVideoResponsiveAd", "videoResponsiveAd"]) {
    const body = record(ad[key]);
    if (!body) continue;
    for (const value of Object.values(body)) {
      if (Array.isArray(value)) names.push(...assetRefs(value));
      else { const one = text(record(value)?.asset); if (one) names.push(one); }
    }
  }
  return [...new Set(names)].filter((n) => /^customers\/\d+\/assets\/\d+$/.test(n)).slice(0, 60);
}

export function adRender(row: Row, assets: Map<string, Row>): GoogleRender | null {
  const ad = record(record(row.adGroupAd)?.ad) ?? {};
  const type = text(ad.type) ?? "";
  const finalUrl = text(list(ad.finalUrls)[0]);
  const asset = (ref: unknown) => { const name = text(record(ref)?.asset) ?? text(ref); return name ? assets.get(name) : undefined; };
  const rsa = record(ad.responsiveSearchAd);
  const rda = record(ad.responsiveDisplayAd);
  const dgm = record(ad.demandGenMultiAssetAd);
  const dgc = record(ad.demandGenCarouselAd);
  const dgv = record(ad.demandGenVideoResponsiveAd);
  const vra = record(ad.videoResponsiveAd);
  let render: GoogleRender;
  if (rsa) {
    render = empty("search");
    render.headlines = uniq(texts(rsa.headlines));
    render.descriptions = uniq(texts(rsa.descriptions));
    render.displayUrl = displayUrl(finalUrl, text(rsa.path1), text(rsa.path2));
  } else if (rda || dgm) {
    const body = (rda ?? dgm)!;
    render = empty(rda ? "display" : "demand_gen");
    render.headlines = uniq(texts(body.headlines));
    render.longHeadlines = uniq([text(record(body.longHeadline)?.text)]);
    render.descriptions = uniq(texts(body.descriptions));
    render.businessName = text(record(body.businessName)?.text) ?? text(body.businessName);
    render.callToAction = callToActionText(text(record(body.callToActionText)?.text) ?? body.callToActionText);
    render.logo = image(asset(list(body.logoImages)[0]));
    for (const ref of list(body.marketingImages)) placeImage(render, image(asset(ref)), "landscape");
    for (const ref of list(body.squareMarketingImages)) placeImage(render, image(asset(ref)), "square");
    for (const ref of list(body.portraitMarketingImages)) placeImage(render, image(asset(ref)), "portrait");
    for (const ref of list(body.youtubeVideos)) { const v = video(asset(ref)); if (v) render.videos.push(v); }
  } else if (dgc) {
    render = empty("demand_gen");
    render.headlines = uniq([text(record(dgc.headline)?.text)]);
    render.descriptions = uniq([text(record(dgc.description)?.text)]);
    render.businessName = text(record(dgc.businessName)?.text) ?? text(dgc.businessName);
    render.callToAction = callToActionText(text(record(dgc.callToActionText)?.text) ?? dgc.callToActionText);
    render.logo = image(asset(dgc.logoImage));
    for (const ref of list(dgc.carouselCards)) {
      const card = record(asset(ref)?.demandGenCarouselCardAsset);
      const marketing = asset(card?.marketingImageAsset) ?? asset(card?.squareMarketingImageAsset) ?? asset(card?.portraitMarketingImageAsset);
      placeImage(render, image(marketing));
    }
  } else if (dgv || vra) {
    const body = (dgv ?? vra)!;
    render = empty(dgv ? "demand_gen" : "video");
    render.headlines = uniq(texts(body.headlines));
    render.longHeadlines = uniq(texts(body.longHeadlines));
    render.descriptions = uniq(texts(body.descriptions));
    render.businessName = text(record(body.businessName)?.text);
    render.logo = image(asset(list(body.logoImages)[0]));
    const cta = asset(list(body.callToActions)[0]);
    render.callToAction = callToActionText(record(cta?.callToActionAsset)?.callToAction);
    for (const entry of list(body.videos)) {
      const v = video(asset(entry), videoPlacement(entry));
      if (v && !render.videos.some((x) => x.youtubeId === v.youtubeId)) render.videos.push(v);
    }
  } else {
    return null;
  }
  render.adType = type || undefined;
  render.name = text(ad.name);
  render.finalUrl = finalUrl;
  render.displayUrl ??= displayUrl(finalUrl);
  return finish(render);
}

export function googlePreviewResult(response: unknown): { url: string; expiresAt?: string } | null {
  const previews = record(record(response)?.result)?.previews;
  const first = Array.isArray(previews) ? record(previews[0]) : undefined;
  const raw = record(first?.uiPreviewResult)?.shareablePreviewUrl;
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.port !== "" || url.username || url.password || !GOOGLE_PREVIEW_HOSTS.includes(url.hostname)) return null;
    const expiry = typeof first?.expirationDateTime === "string" ? first.expirationDateTime : undefined;
    const iso = expiry ? new Date(expiry.replace(" ", "T") + "Z") : undefined;
    return { url: url.toString(), expiresAt: iso && !Number.isNaN(iso.getTime()) ? iso.toISOString() : undefined };
  } catch {
    return null;
  }
}

const UNPREVIEWABLE: Record<string, string> = {
  SHOPPING_PRODUCT_AD: "Shopping ads are drawn by Google from the product feed: there is no creative to show.",
  SHOPPING_COMPARISON_LISTING_AD: "Shopping ads are drawn by Google from the product feed: there is no creative to show.",
  HOTEL_AD: "Hotel ads are drawn by Google from the hotel feed: there is no creative to show.",
  SMART_CAMPAIGN_AD: "Smart campaign ads are assembled by Google: there is no fixed creative to show.",
  APP_AD: "App ads are assembled by Google from the app assets: open them in Google Ads.",
};

export function registerGoogleAdsAdPreviewTool(server: McpServer, client: GoogleAdsClient, ok: ToolSuccessFormatter): void {
  server.tool(
    "google_ads_get_ad_preview",
    "Show how a Google Ads ad looks, built from its own assets: Performance Max asset groups, responsive search ads, Demand Gen (image, carousel, video) ads, responsive display ads and video ads. Returns the creative pieces (headlines, descriptions, images, logo, YouTube videos, call to action, display URL) ready to draw. For a Performance Max asset group it also returns Google's shareable preview page, which opens only in a browser. Changes nothing.",
    {
      customerId: z.string().trim().regex(/^\d[\d-]*\d$/).describe("Google Ads customer that owns the ad"),
      assetGroupId: z.string().trim().regex(/^\d+$/).optional().describe("Performance Max asset group ID. Provide this or adId."),
      adId: z.string().trim().regex(/^\d+$/).optional().describe("Ad ID (the number after ~ in adGroupAds/<adGroupId>~<adId>). Provide this or assetGroupId."),
    },
    async ({ customerId, assetGroupId, adId }) => {
      try {
        const customer = customerId.replace(/-/g, "");
        if (Boolean(assetGroupId) === Boolean(adId)) {
          return ok({ previews: [], count: 0, warnings: [{ area: "ad_preview", message: "Provide exactly one of assetGroupId or adId." }] });
        }
        const warnings: Array<{ area: string; message: string; suggestion?: string }> = [];
        if (assetGroupId) {
          const [groups, rows, shareable] = await Promise.all([
            client.searchStream(customer, `SELECT asset_group.id, asset_group.name, asset_group.final_urls, asset_group.path1, asset_group.path2, asset_group.status, campaign.name FROM asset_group WHERE asset_group.id = ${assetGroupId}`),
            client.searchStream(customer, `SELECT asset_group_asset.field_type, asset_group_asset.status, asset.id, asset.type, asset.text_asset.text, asset.image_asset.full_size.url, asset.image_asset.full_size.width_pixels, asset.image_asset.full_size.height_pixels, asset.youtube_video_asset.youtube_video_id, asset.call_to_action_asset.call_to_action FROM asset_group_asset WHERE asset_group.id = ${assetGroupId} AND asset_group_asset.status != 'REMOVED'`),
            client.runReadOnlyService(`customers/${customer}:generateShareablePreviews`, "POST", {
              operation: { shareablePreviews: [{ assetGroup: `customers/${customer}/assetGroups/${assetGroupId}`, previewType: "UI_PREVIEW" }] },
            }).then(googlePreviewResult, (error: unknown) => {
              warnings.push({ area: "ad_preview_shareable", message: `Google did not return its shareable preview: ${error instanceof Error ? error.message : String(error)}` });
              return null;
            }),
          ]);
          if (!groups.length) {
            return ok({ previews: [], count: 0, warnings: [{ area: "ad_preview", message: "This asset group was not found in this account.", suggestion: "Pass the account that owns the Performance Max campaign." }] });
          }
          const render = assetGroupRender(rows as Row[], groups[0] as Row);
          const previews = shareable ? [{ format: "GOOGLE_PMAX", label: "Google surfaces", url: shareable.url, frameable: false, expiresAt: shareable.expiresAt }] : [];
          return ok({
            assetGroup: { id: assetGroupId, name: render.name, campaignName: text(record(record(groups[0])?.campaign)?.name), status: text(record(record(groups[0])?.assetGroup)?.status) },
            adAccountId: customer,
            render,
            previews,
            count: previews.length,
            warnings,
            limitations: [
              "render holds the asset group's own assets; Google combines them differently on each surface, so a drawing shows one plausible combination, not every one.",
              "Google's shareable page opens only in a browser (it refuses frames) and works without a login until it expires: share it only with intended reviewers.",
            ],
          });
        }
        const rows = await client.searchStream(customer, `SELECT ${AD_FIELDS.join(", ")} FROM ad_group_ad WHERE ad_group_ad.ad.id = ${adId} LIMIT 1`) as Row[];
        if (!rows.length) {
          return ok({ previews: [], count: 0, warnings: [{ area: "ad_preview", message: "This ad was not found in this account.", suggestion: "Pass the account that owns the ad." }] });
        }
        const ad = record(record(rows[0].adGroupAd)?.ad) ?? {};
        const type = text(ad.type) ?? "";
        const facts = { campaignName: text(record(rows[0].campaign)?.name), status: text(record(rows[0].adGroupAd)?.status) };
        const names = adAssetNames(ad);
        const assets = new Map<string, Row>();
        if (names.length) {
          const found = await client.searchStream(customer, `SELECT asset.resource_name, asset.type, asset.image_asset.full_size.url, asset.image_asset.full_size.width_pixels, asset.image_asset.full_size.height_pixels, asset.youtube_video_asset.youtube_video_id, asset.call_to_action_asset.call_to_action, asset.demand_gen_carousel_card_asset.marketing_image_asset, asset.demand_gen_carousel_card_asset.square_marketing_image_asset, asset.demand_gen_carousel_card_asset.portrait_marketing_image_asset FROM asset WHERE asset.resource_name IN (${names.map((n) => `'${n}'`).join(", ")})`) as Row[];
          for (const row of found) { const a = record(row.asset); const name = text(a?.resourceName); if (a && name) assets.set(name, a); }
          const nested = [...assets.values()].flatMap((a) => Object.values(record(a.demandGenCarouselCardAsset) ?? {})).map(text).filter((n): n is string => Boolean(n) && /^customers\/\d+\/assets\/\d+$/.test(n!) && !assets.has(n!));
          if (nested.length) {
            const more = await client.searchStream(customer, `SELECT asset.resource_name, asset.image_asset.full_size.url, asset.image_asset.full_size.width_pixels, asset.image_asset.full_size.height_pixels FROM asset WHERE asset.resource_name IN (${[...new Set(nested)].slice(0, 40).map((n) => `'${n}'`).join(", ")})`) as Row[];
            for (const row of more) { const a = record(row.asset); const name = text(a?.resourceName); if (a && name) assets.set(name, a); }
          }
        }
        const render = adRender(rows[0], assets);
        if (!render) {
          return ok({ ad: { id: adId, type, ...facts }, adAccountId: customer, previews: [], count: 0, warnings: [{ area: "ad_preview", message: UNPREVIEWABLE[type] ?? `Google ad type ${type || "unknown"} has no creative to draw here.` }] });
        }
        return ok({
          ad: { id: adId, type, name: render.name, ...facts },
          adAccountId: customer,
          render,
          previews: [],
          count: 0,
          warnings,
          limitations: [
            "render holds the ad's own assets; Google combines them differently on each surface, so a drawing shows one plausible combination, not every one.",
            "Google has no shareable preview page for this ad type through the API.",
          ],
        });
      } catch (e) {
        return formatMcpToolError(e);
      }
    },
  );
}
