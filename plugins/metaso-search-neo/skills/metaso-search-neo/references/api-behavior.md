# MetaSo behavior reference

Read this reference when selecting advanced parameters, interpreting failures, or troubleshooting the bundled MCP tools.

## Tool-to-API map

| Tool | MetaSo endpoint |
|---|---|
| `metaso_capabilities` | Plugin-local capability report; no MetaSo call |
| `metaso_research_frontier` | Plugin-local settings; no MetaSo call |
| `metaso_resource_catalog` | Plugin-local state only; no MetaSo call |
| `metaso_search` | `POST /api/v1/search` |
| `metaso_read_url` | `POST /api/v1/reader` |
| `metaso_answer` | `POST /api/v1/chat/completions` |
| `metaso_research` | `POST /api/open/search/v2` |
| `metaso_deep_research` | Bounded orchestration over search, Reader, and answer |
| `metaso_topic_create` | `PUT /api/open/topic` |
| `metaso_topic_upload` | `PUT /api/open/file/{dirRootId}` |
| `metaso_topic_upload_directory` | Repeated bounded `PUT /api/open/file/{dirRootId}` calls |
| `metaso_file_status` | `GET /api/open/file/{fileId}/progress` |
| `metaso_wait_files_ready` | Bounded polling of `GET /api/open/file/{fileId}/progress` |
| `metaso_file_delete` | `POST /api/open/file/trash` |
| `metaso_topic_delete` | `POST /api/open/topic/trash` |
| `metaso_topic_search` | `POST /api/open/search/v2` with `searchTopicId` |
| `metaso_bookshelf_upload` | `PUT /api/open/book` |

## Routing and credit fields

| Need | Tool | Route |
|---|---|---|
| Sources to synthesize locally | `metaso_search` | v1 search |
| Full page by URL | `metaso_read_url` | v1 reader |
| Cited answer with model choice or messages | `metaso_answer` | v1 chat |
| One native turn or session follow-up | `metaso_research` | Open search v2 |
| Answer from one topic | `metaso_topic_search` | Open search v2 with searchTopicId |
| Multi-round report | `metaso_deep_research` | Multiple v1 calls |
| Balance only | `metaso_balance` | GET /api/my-info → data.user.creditRest |
| Connection and plan limit | `metaso_auth_status` | Balance plus GET /api/dashboard/qpm → data.qpm |
| Spending and requests | `metaso_usage` | GET /api/dashboard/daily-usage twice, metric=credit and metric=request |

`credits` is usage. `remainingCredits` is an account snapshot. Never subtract usage again. Zero is valid. Null means unknown. Concurrent callers and reporting delays may affect snapshots. Open v2 can supply `balance` directly. Otherwise credit-bearing results and native research get one best-effort balance read per outer tool call. Deep reports keep `diagnostics.creditsObserved`. Plain Markdown Reader has no usage metadata.

Dashboard routes are internal to [MetaSo statistics](https://metaso.cn/search-api/bashboard), verified with Bearer auth on 2026-12-24. Dashboard reads use the official origin only, reject redirects and time out after 3.5 seconds without retries. A dashboard failure cannot replay a paid operation. Explicit balance or usage failures return DASHBOARD_UNAVAILABLE. Status supports `localOnly:true`. History covers all keys, defaults to today in Asia/Shanghai and accepts up to 31 inclusive dates. Both counters are sums of dashboard buckets. The plugin does not derive per-key quotas.

Use `days:7` for today and six preceding Shanghai calendar dates. Omit start and end in this mode.

## Observed credits

On 2026-12-24 the plugin ran nine sequential calls. Each response's usage matched the account balance change. This sample does not establish a fixed tariff.

| Operation | Calls | Credits per call |
|---|---:|---:|
| v1 Answer fast | 2 | 6 |
| v1 Answer fast_thinking | 2 | 6 |
| v1 Answer ds-r1 | 2 | 30 |
| v1 webpage search, size 10 and 30, no raw content or summaries | 2 | 3 |
| v1 JSON Reader, example.com | 1 | 3 |

Both short questions (HTTP 404 name and HTML Living Standard publisher) ran on all three models in different orders. Search returned 10 and 22 results. Open v2, raw content and complete multi-round reports were outside this sample. Do not extrapolate v1 rates to them.

## Stable enums

Search scopes are `webpage`, `document`, `scholar`, `image`, `video`, and `podcast`. Use `paper` only when working with the separate official remote MCP schema.

Chat models are `fast`, `fast_thinking`, and `ds-r1`. Always pass an explicit model; MetaSo's omitted/invalid-model behavior is not reliable.

All returned identifier fields are normalized to strings before JavaScript number parsing can lose precision. Always replay the returned `sessionId` string unchanged for native-research or topic-search follow-ups.

## Request invariants

- Search `size` and `page` are mutually exclusive. Prefer the UI sizes 10/20/30/40/50/100. Use integer pages 1–10. The server accepts legacy digit strings and serializes pages as strings for REST. Neither control guarantees the returned count.
- Official `q`, `includeSummary`, `includeRawContent`, and `conciseSnippet` names are exposed by the tools without legacy aliases.
- Answer defaults to `chat_completions` (omitted upstream); only explicit `simple` is sent. Questions are serialized as `messages`. Webpage scope is omitted upstream.
- `includeRawContent` is webpage-only and can add credits per returned page.
- Reader response format is controlled by the HTTP `Accept` header. The client handles this.
- Bookshelf URL import must be `application/x-www-form-urlencoded`; JSON URL bodies can return a business 500.
- Topic upload uses `dirRootId`; topic search uses the topic `id` as `searchTopicId`.
- Book progress/deletion uses `fileId`, not Book `id`.

## Error semantics

MetaSo often returns HTTP 200 for business errors. The MCP client rejects nonzero `errCode` or `code` and returns a structured tool error. Common observed codes include:

| Code | Meaning observed |
|---:|---|
| 2005 | Invalid public API key |
| 401 | Invalid Open API authentication |
| 400 / 1000 | Invalid parameters |
| 3000 | Reported insufficient balance. Follow the bounded [recovery procedure](../../metaso-auth/SKILL.md#metaso-error-3000) once, even when automatic retries are disabled. |
| 4000 | Reader data not found |
| 404 | Topic/file deleted or inaccessible |
| 500 / 5000 | Server or internal error |

Unknown codes must be preserved. Outside the 3000 procedure, retry only network failures, 429, transport 5xx, or an explicitly retryable error. Do not retry authentication, validation, or not-found errors.

Tool arguments are validated against the advertised JSON Schemas inside the MCP server. Extra fields, ambiguous answer inputs, duplicate destructive IDs, and mixed bookshelf file/URL modes are rejected before an API call.

## Streaming

The server aggregates MetaSo SSE because MCP stdio tool calls return one result. Chat streams can contain citations, content, highlights, final usage, and `[DONE]`. Open streams can contain `balance`, `query`, `set-reference`, `heartbeat`, `append-text`, `answer-link-num-highlights`, and `[DONE]`.

The plugin returns compact event counts instead of the duplicate raw event list and deduplicates citations/highlights. For `fast_thinking` and `ds-r1`, a caller's non-stream request is streamed upstream and normalized back to a non-stream result; this prevents upstream reasoning traces from being exposed as answer text.

## Research Frontier

`metaso_research_frontier` stores a plugin-global profile outside the immutable plugin package. Default state is disabled. When enabled, it raises only unspecified defaults:

- search size 100 (maximum in the supplied API guide; actual count may be lower);
- answer model `fast_thinking`;
- native research `enableMix=true` and `newEngine=true`;
- deep research uses deep/null round, source, and Reader budgets/critique and revision. Null removes the plugin count ceiling; explicit numeric budgets and explicit quick/standard depth take precedence.

There is no known documented task-wide API maximum for rounds, sources, or Reader calls. These are plugin orchestration concepts. Account quota, rate limits, and explicit task budgets still apply. The optional pipeline stops when its planner returns an empty array, repeats previous queries, or a round adds no new sources; invalid follow-up plans stop expansion and appear in diagnostics. With no Reader count ceiling, it selects useful pages in prompt-sized batches instead of reading every hit. Query batches, concurrent requests, and prompt/excerpt windows are implementation bounds rather than API maxima. Use direct host-driven tools and topic-level evidence summaries for research beyond a single synthesis window.

Explicit call arguments take precedence. Raw content remains explicit.

The first successful research-capable call while the profile is disabled emits a one-time `pluginNotice`. Include it in that same answer to the user.

## Local resource catalog and state recovery

The reviewed API does not provide a general list-files endpoint for Open topics. The plugin records returned topic IDs, directory-root IDs, topic file IDs, and Book file IDs locally. `metaso_resource_catalog` can recover only resources created through this plugin. Never guess an ID for deletion.

Malformed settings JSON is moved aside with a `.corrupt-<timestamp>` suffix before defaults are restored. Capabilities and Research Frontier status expose the recovery warning. API mutations remain successful even if a later local catalog update fails; the tool result then includes `catalogWarning` so callers do not retry and accidentally duplicate the remote mutation.

Uploads likewise remain successful if optional readiness polling later fails. In that case the result preserves `fileIds`, sets `readinessError`, and instructs the caller to check those IDs with `metaso_file_status` instead of repeating the upload.

## Deep-research validation

The pipeline flags ds-r1, deep or large configurations in `diagnostics.highCost`. The legacy `allow_high_cost` input has no effect on execution. The estimated call count excludes transport retries and does not cap charges. Track actual usage and respect user budgets.

After synthesis, every `[S#]` marker is checked against the returned source registry. Missing or unknown IDs trigger one repair pass. If validation still fails, the report is prefixed with a warning and `diagnostics.citationValidation.valid` remains false. Semantic support is additionally reviewed by the model in deep mode, but deterministic validation proves only citation-ID integrity.

Native MetaSo `[[n]]` markers are resolved against that answer response's source array and converted to stable registry IDs. Unmapped native markers fail validation. The registry never exceeds `max_sources`, including sources introduced by synthesis or repair. English, Simplified Chinese, Japanese, and Korean receive deterministic script-ratio checks and locale-specific fallback queries. Other languages use neutral fallback queries and are explicitly reported as unchecked rather than being overclaimed as validated.

## Official remote MCP alternative

The bundled server keeps using REST to expose the full parameter set and preserve local topic/research tools. No additional remote connection is required. Official endpoint: `https://metaso.cn/api/mcp`, authenticated with an `Authorization: Bearer <API key>` header. Never store an actual key in documentation.

The supplied official MCP guide lists `metaso_web_search` (`q`, `scope`, `includeSummary`, `includeRawContent`, `size`), `metaso_web_reader` (`url`, `format: json|markdown`), and `metaso_chat` (`message`, `model`). Its search scholarly scope is `paper`; REST is `scholar`. Do not assume remote MCP exposes every REST option; inspect its advertised schema when connecting.

API reference checked 2026-09-16: https://metaso.cn/search-api/playground . The user's supplied API examples provide the detailed options; the attached result.json is response-shape evidence only, not verified factual content.
