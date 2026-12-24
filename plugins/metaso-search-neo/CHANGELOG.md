# Changelog

## 0.6.0 — 2026-12-24

- Add offline `metaso_help` with a bundled operating guide and eight selectable chapters.
- Document the optional oMLX loading convention and manual prompt. Codex retains native Skills.
- Clarify pagination, session ownership, research depth, cost limits and upload identifiers.

## 0.5.1 — 2026-12-24

- Advertise integer pages and reject mixed count/page requests with a correction before dispatch. Preserve legacy string pages.
- Clarify model costs, session ownership and upload IDs. Report high cost as advisory and remove the confirmation gate.
- Add inclusive Shanghai calendar windows to usage via `days` (1–31).

## 0.5.0 — 2026-12-24

- Return `remainingCredits` with usage, preserving zero and returning null when balance is unavailable. Prefer native Open v2 balance. Deep research checks once at completion.
- Add `metaso_balance` and explicit `metaso_usage` totals. Login status includes QPM and balance unless `localOnly` is set.
- Shorten tool descriptions and flag calls with large outputs.

## 0.4.1 — 2026-12-24

- Report Windows SSH DPAPI decryption failures through MCP and document recovery without automatic retries or credential replacement.

## 0.4.0 — 2026-12-24

- Use a noninteractive login Keychain helper for new macOS credentials with a visible private plaintext fallback on save failure. Stop automatically calling the interactive legacy CLI.
- Protect new Windows credentials with current-user DPAPI and keep the existing private ACL checks. Preserve legacy records until explicit replacement.

## 0.3.4 — 2026-12-24

- Show the last locally recorded successful search for the active key and endpoint in auth status and capabilities. Explain the unverified inactivity hypothesis before troubleshooting 3000.

## 0.3.3 — 2026-12-24

- Add MetaSo Search Test for a single low-credit search through MCP. Give MetaSo Auth an explicit display name in the skill picker.

## 0.3.2 — 2026-12-24

- Guide the assistant through one visible recovery attempt for API error 3000. Two minimal searches 30 seconds apart can consume credits. Resume safe reads on recovery or ask before reconnecting. The MCP server makes no additional calls on its own.

## 0.3.1 — 2026-09-29

- After browser connection, read the MetaSo account page in a separate headless browser and save the displayed username, masked phone, email, and account type with the local credential.
- Expose the account metadata and its availability through `metaso_auth_status` and CLI status without returning the API Key or browser session. Preserve existing credentials and allow Key setup to succeed when the account page cannot be read.
- Clarify that total and daily Token quotas are shared by an account's API Keys; per-Key limits are unavailable. Keep display fields separate from stable account identity.
- Verify a real macOS connection with full account metadata capture and a successful search using the new Key.

## 2026-09-16 Marketplace repository rename

- Rename the GitHub repository to `jasonstu-plugins` and align the plugin's published links and installation instructions with the `JASON Studio Plugins` marketplace.

## 2026-09-16 GitHub Marketplace packaging

- Place the plugin under `plugins/metaso-search-neo/` and add the repository marketplace catalog at `.agents/plugins/marketplace.json`.
- Publish installation and upgrade commands in the repository README while keeping the tested Codex MCP configuration intact.

## 2026-09-16 Frontier resource policy

- Frontier searches use the API guide's maximum size 100; cumulative round/source/Reader ceilings are removed using null budgets.
- Add evidence-driven stopping, query reuse, selective Reader verification, and explicit resource-policy diagnostics.
- Distinguish API limits and account quotas from local orchestration bounds; teach the skills to expand only while evidence quality benefits.

## 2026-09-16 API and skill architecture update

- Split into five focused skills with distinct discovery names.
- Make host-driven research the primary skill workflow; keep bounded orchestration optional.

- Expose official search/answer parameter names; retire legacy aliases.
- Accept page strings and document recommended sizes, partial result counts, and snippet/summary semantics.
- Use messages and omitted default format/webpage scope for chat completions.
- Preserve citations across SSE chunks, reject stream errors, and accept JSON fallback responses.
- Document reasoning/latency model choices and the official remote MCP alternative.

# Changelog

## 0.2.0 — 2026-09-03

- Preserve large MetaSo identifiers as exact strings so native and topic session follow-ups work.
- Stream thinking models internally to prevent reasoning-trace leakage from non-stream answers.
- Compact SSE results by removing raw event duplication and deduplicating citations and highlights.
- Raise the default per-request timeout from 60 to 120 seconds for thinking-model research calls.
- Normalize native `[[n]]` citations into the deep-research `[S#]` registry and reject unmapped markers.
- Enforce `max_sources` across search, synthesis, and citation-repair sources.
- Make fallback queries language-aware and validate English output before accepting a report.
- Add named macOS Login Keychain credential profiles and a verified import/selection script.
- Use the `cc.jasonstu` Keychain namespace with selected-profile compatibility for the pre-release namespace, safe non-overwriting rotation, and truthful deletion failures.
- Validate output script ratios for English, Simplified Chinese, Japanese, and Korean, with locale-specific fallback queries.
- Document observed upstream topic literal-date and Bookshelf metadata limitations.

## 0.1.0 — 2026-08-21

- Initial open-source release.
