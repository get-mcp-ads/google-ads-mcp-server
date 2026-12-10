# Source synchronization

Reviewed on 2026-12-10 against getmcpads source revision `c1b22d03`. The previous review used `3e1c2c8`.

## Synchronized in 2.2.0

- `google_ads_get_ad_preview`, from commits `3809d602` and `adaa36db`. It keeps the gateway's parameters, GAQL reads, asset handling and the `generateShareablePreviews` request. The account check is the server's own allowlist, applied before the tool runs. The preview link is accepted only from `https://ads.google.com` on the default port and is never fetched by the server.
- The auction insights refusal, from commit `2f07597c`. Google answers 403 `METRIC_ACCESS_DENIED` to the `auction_insight_*` metrics; the error is no longer an authentication error, its suggestion names the impression share metrics, and the six catalog descriptions say the metrics are not publicly available.
- The removal of the four `videoViewsP25` to `videoViewsP100` metrics, from commit `4a886c76`. `metrics.video_quartile_pNN` does not exist; the `_rate` metrics stay.
- `campaign_search_term_insight` without `metrics.cost_micros`, from commit `dae822b4`, following the v26 field reference.
- The provider-facing part of the token cache, from commits `9e0174f9`, `45e0b296` and the merge `41cd74fe`: renewal five minutes before expiry, and one retry with a new access token when the API answers 401. A refusal from the token endpoint is never retried. This server already kept one access token per process, shared by reads and writes, so the gateway's cross-request cache keyed by a hash of the client and refresh token is not needed here.
- The write layer, `apps/mcp/src/google-ads-writes.ts`. The nine tools added since `3e1c2c8`: conversion actions (`945758e1`, `1d49960c`), user lists and custom segments (`70d014a6`), dismissed recommendations (`499afb11`), seasonality adjustments and data exclusions (`7918d788`), budget network priorities (`5cebd2c6`, `7e81da0f`) and bidding targets (`66986c06`). In `google_ads_apply_plan`: the new resource kinds (`ab51f757`, `1d49960c`), bare location and language constants (`f3a31c8d`), Google's error details (`e2f2366d`), conclusive 4xx refusals (`f90bcdec`), quota refusals with their retry time (`133d5c5e`), readback after an ambiguous reply (`4a886c76`) and the `testAccountOnly` text (`4835a756`). Clearer previews and refusals from `0f3a2992` and `f6243ecd` come with them. Every tool keeps this server's preview, `confirm`, `expectedPlanHash`, write flag, account allowlist, timeouts and bounded reads.

## Reviewed and not synchronized

- Commit `718f7e27` moves the gateway to API v26 and fixes keyword forecasts. This server made the same changes in 2.1.0.
- Commit `76afe7b3` migrates the gateway to Zod 4. This server moved to Zod 4 in 2.1.1.
- Commits `cc56acbe` and `98d10c3b` draw Google ads inside the hosted Launcher card. The card is hosted UI; the data tool behind it is synchronized above.
- Commit `45e0b296` also stops queued Meta insights sub-queries after a failure. It concerns another source.
- Commit `22ce3676` sends Customer Match members through Google's Data Manager API, with the `google_ads_upload_customer_match` and `google_ads_get_customer_match_status` tools. It needs a separate OAuth scope, a new outbound host and member hashing; it is left for a release of its own. `google_ads_create_user_list` can still create an empty Customer Match list.
- The quota refusal in the gateway also carries `_meta` fields read by the hosted Launcher. This server returns the same JSON answer without them.
- Commits `133d5c5e` and `4946a678` otherwise change the hosted Launcher, and `3092f6e8` titles tools and splits the hosted router. `apps/mcp/src/google-compatibility.ts` only adds the hosted `run_write_tool` router entry.
- Commit `dae822b4` otherwise adds a hosted search terms dashboard.

## Kept standalone

- **API version.** Google Ads API v26, as in the gateway since `718f7e27`. `test/api-version.test.mjs` fails if a field removed in v26 appears.
- **Search Lift.** The 15 metrics, the two segments and the `lift_measurement_config` resource come from the official v26 field reference. They are selectable only from `lift_measurement_config`, and the compatibility rules refuse them elsewhere.
- **Account allowlist.** The gateway receives the selected accounts from its database. This server reads them from the optional `GOOGLE_ADS_ACCOUNT_IDS`. Manager accounts outside the list are queried only to find which manager holds an allowed account.
- **Refused refresh token.** This server has no stored connection, so it remembers an `invalid_grant` or `admin_policy_enforced` refusal for the life of the process and answers every later call with one re-authorization message naming `GOOGLE_ADS_REFRESH_TOKEN`.
- **Errors.** This server adds no workspace decoration, and its errors keep the plain MCP error shape.
- **Outbound hosts.** Only Google's API and OAuth hosts are contacted, every fetch refuses redirects, and writes preview before they apply.

## Hosted only

Hosted billing, workspaces, account-selection storage, a second OAuth client per connection, creative galleries, alerts, Google Sheets exports, dashboards, client memory, Launcher files and MCP Apps UI are outside this synchronization.

Validation uses synthetic data and a mocked `fetch`. No live advertising write is required by the test suite. The generated server-card.json is the source of truth for this revision's tool schemas.

Maintainer: the getmcpads team. Contact: hello@getmcpads.com.
