# Changelog

## 2.2.0 - 2026-12-10 - Ad previews, bidding and audience writes
- Add `google_ads_get_ad_preview`, read-only. It draws an existing ad from its own assets: Performance Max asset groups, responsive search ads, Demand Gen image, carousel and video ads, responsive display ads and video ads. For an asset group it also returns Google's shareable preview page, which opens in a browser only. Shopping, hotel, app and Smart campaign ads say why there is nothing to draw.
- Stop reporting the auction insights refusal as an authentication problem. Google answers 403 `METRIC_ACCESS_DENIED` to the `auction_insight_*` metrics, which are not publicly available. The error now has `isAuth: false` and points to the impression share metrics. The six catalog entries say so.
- Remove the `videoViewsP25`, `videoViewsP50`, `videoViewsP75` and `videoViewsP100` metrics. `metrics.video_quartile_pNN` does not exist in the API; the `_rate` quartile metrics remain.
- `google_ads_get_search_terms` with `reportType: campaign_search_term_insight` no longer selects `metrics.cost_micros`, which Google refuses for that resource.
- Retry a read once with a new access token when Google answers 401, and renew the access token five minutes before it expires instead of one. A refused refresh token is still reported once and never retried.
- Add nine write tools, registered only with `GOOGLE_ADS_ENABLE_WRITES=true`. Each previews first and applies only with `confirm: true` and the matching `expectedPlanHash`: `google_ads_create_conversion_action`, `google_ads_create_user_list`, `google_ads_create_custom_audience`, `google_ads_dismiss_recommendations`, `google_ads_create_seasonality_adjustment`, `google_ads_create_data_exclusion`, `google_ads_remove_bidding_adjustments`, `google_ads_set_budget_network_priorities` and `google_ads_update_bidding_target`. The bidding target tool writes the field of the strategy already in place and never switches the strategy.
- `google_ads_apply_plan` accepts portfolio bid strategies, shared negative keyword lists and their campaign links, asset group signals, audiences, ad group assets and campaign conversion goals. The goals Google creates with each campaign can only be updated. A location or language criterion given as a bare constant is rewritten into the object Google expects.
- Write refusals are conclusive: a 4xx reply, or a failure before the request is sent, returns `outcome: "rejected"` with nothing applied. A quota refusal returns `outcome: "rate_limited"` with the time to send the same request again. An ambiguous reply to a simple status, name, schedule or budget update is settled by reading the entities back, never by sending the write again.
- Google's error details, such as the minimum budget it accepts, are kept in write errors. The `testAccountOnly` description now says it applies only to accounts Google flags as test accounts.
- Update the lockfile to `hono` 4.13.24, `@hono/node-server` 2.1.11 and `cross-spawn` 7.1.2, which fix the advisories GHSA-ghv9-86vm-4v8m, GHSA-jpvv-r467-5p4w and GHSA-4m76-xfj5-7975 among others. `npm audit --omit=dev` reports no vulnerability again.

## 2.1.2 - 2026-11-08 - Maintainer metadata update
- List the getmcpads team as maintainer in `package.json`, the README and `SOURCE_SYNC.md`.
- No change to tools, parameters, descriptions or runtime behaviour.

## 2.1.1 - 2026-10-26 - Zod 4 security update
- Update `zod` to 4.6.7. Every Zod release before 4.6.6 is covered by the high-severity advisory GHSA-mrhx-c7xc-m3w5: validating an oversized constrained collection can exhaust memory, and no Zod 3 release carries the fix. `npm audit --omit=dev` reports no vulnerability again.
- Keep the Zod 3 validation behaviour. A parameter default is still validated and completed before use, so an omitted object must still supply its required fields.
- Keep each parameter's own description when the parameter is optional or has a default. Zod 4 stores a description on the wrapped schema only, so the shared fallback description could otherwise replace it.
- Tool names, parameters and descriptions published over MCP are unchanged. `server-card.json` is regenerated with Zod 4's JSON Schema output, which spells some constraints differently.

## 2.1.0 - 2026-10-23 - Renames, Google Ads API v26 and Search Lift
- Add `google_ads_rename_account`, `google_ads_rename_adgroup` and `google_ads_rename_asset_group` from the hosted gateway. Each previews by default and sends the name alone on `confirm: true`.
- Fix `google_ads_generate_keyword_forecast_metrics` for the current API: keywords, locations and languages use the request shape Google introduced in API v24. Negative keywords, a network and an expected conversion rate are no longer accepted, because Google removed them. Google no longer returns impressions or click-through rate for these forecasts; the conversion rate is derived from conversions and clicks.
- Move from Google Ads API v25 to v26. The official v25 to v26 proto differences remove or rename no resource, field or enum this server builds. Raw GAQL follows v26.
- Add the 15 Search Lift metrics of API v26, the `lift_measurement_config` resource, its ID and name, and the `search_lift_keyword_bundle` and `search_property` segments, with their compatibility rules.
- Share one access token between reads and writes. A refused refresh token (`invalid_grant`, `admin_policy_enforced`) now produces one re-authorization message and no further token requests.
- Add the optional `GOOGLE_ADS_ACCOUNT_IDS` allowlist, checked before every request and applied to account discovery. Unset, the server prints a recommendation on stderr. It becomes required in 3.0.0.
- Keep accepting `1`, `yes` and `on` for `GOOGLE_ADS_ENABLE_WRITES`, with a deprecation line on stderr. 3.0.0 will accept only `true`.
- Add timeouts to the write and token requests, bound every response body, and accept only numeric IDs in the simple write tools.
- Require Node.js `^22.23.4 || ^24.22.1 || >=26.12.1`, warn on stderr at startup and in `npm run doctor` on older releases, and test Node 22, 24 and 26 in CI.
- Update `@modelcontextprotocol/sdk` to 1.32.1 and regenerate the lockfile.
- Publish from version tags with `release.yml`, which replaces `publish-mcp.yml`. Add Dependabot.

## 2.0.1 - 2026-09-23 - Public repository restored

- Restore public source hosting under the get-mcp-ads GitHub organization.
- Update repository and support links while preserving npm package and MCP registry names.
- No changes to platform tools or credential requirements.

## 2.0.0 - 2026-09-20 - Gateway sync and security fixes
- Add descending image/video asset pagination.
- Add account-scoped upload processing reads and return the native upload ID.
- Retain API v25, standalone MCC discovery and credential redirect protection.
- Require Node.js 22.12 or newer and check Node 22/24 in CI.
- Update vulnerable dependencies and regenerate the MCP catalog.
- No hosted creative UI or MCP Apps integrations.


## 1.1.0 - 2026-09-13 - Platform capability sync and quality contracts
- Synchronize applicable platform features with GetMCPAds commit b1471be while retaining local read-only exploration tools and credential configuration.
- Expose 34 read tools and 10 explicitly enabled write tools.
- Add MCP annotations, parameter descriptions, structured results, server identity and an offline-generated discovery card.
- Preserve preview/confirmation boundaries; test provider request construction and errors with mocked APIs.
- Refuse credential-bearing redirects and document provider-specific limitations.

No live advertiser mutation is performed by the release tests.

## 1.0.2 - 2026-08-30

- Announce the package version over MCP. Version 1.0.1 still reported 1.0.0 in the handshake.

## 1.0.1 - 2026-08-30

- Add `server.json` and `mcpName` for the official MCP Registry, under `com.getmcpads/google-ads`.
- Skip registry publication when a version is already listed.

## 1.0.0 - 2026-08-29 - First open-source release

- Publish the server as open source under the Apache-2.0 license.
