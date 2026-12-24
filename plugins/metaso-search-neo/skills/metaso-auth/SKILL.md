---
name: metaso-auth
description: Check remaining credits, usage, QPM or login status. Connect or reconnect the MetaSo plugin, create a named API Key after interactive login, import an existing named Key, or check local connection progress.
---

# Connect MetaSo

Balance only → `metaso_balance`. Login or plan QPM → `metaso_auth_status` (offline: `localOnly:true`). Spending or request counts → `metaso_usage` only on request. Defaults to today across keys (Asia/Shanghai). For the past week use `days:7` (today plus six prior calendar days). Alternatively pass inclusive start/end YYYY-MM-DD, up to 31 days. Poll setup with localOnly until complete.

`credits` = used. `remainingCredits` = account balance (null unknown). Do not request usage history unless asked.

When the user requests connection or setup, call `metaso_auth_start`. It opens an isolated browser on the MCP host; the user completes MetaSo login there. The program creates a unique named Key by default and saves it locally without returning its value. First use may install pinned Playwright and, if Chrome/Edge is unavailable, Chromium.

This is the plugin's local connection workflow, not Codex-native OAuth. It needs a desktop browser on the MCP host. Do not claim that `authentication: ON_INSTALL` invokes it automatically.

Use the user's chosen `name` (at most 20 UTF-16 units), or let the tool generate a short unique name. To recover or import an existing Key, pass `mode: "import"` and its exact name. Set `replace: true` only when replacing the local credential is part of the user's request; it does not revoke the old Key on MetaSo.

Tell the user to finish login in the opened browser. Check `metaso_auth_status` for completion without rapid polling; while waiting, continue independent work or return the pending state. Use `metaso_auth_cancel` when the user cancels. If creation was submitted but completion is uncertain, inspect/import the same name instead of generating another Key.

Never request a Key, password, login code, cookie, or browser storage dump in chat or MCP arguments. Avoid screenshots, DOM dumps, and traces of the API Keys page. The helper uses the website's same-origin create/list requests in the logged-in browser and selects the exact named record from JSON; it does not click buttons or extract a Key from table DOM. These internal website endpoints are not a documented public provisioning API. A saved credential is not proof of successful API authentication; distinguish local setup from an actual successful MetaSo API call.

For command-line/manual fallback and storage details, read [connection setup](../../docs/auth.md).

Account display metadata, when captured after browser setup, is available through `metaso_auth_status` under `credential.metadata`. Use it to describe which account a credential belongs to; missing metadata does not mean the Key is invalid. Never treat a display name or masked phone as a unique account ID. Account total and daily Token quotas are shared across all Keys of the same user; do not offer independent per-Key limits. Headless profile enrichment only reads the four allowlisted account-page rows and transfers browser session state in memory; never expose or persist that session state.

Report the saved credential storage and any warning after setup. If credential.warning indicates plaintext fallback, tell the user prominently. A locked protected record must be preserved until explicit replacement. Never request a Mac password or PIN.

When reporting status, show `lastSuccessfulSearch` with its time zone, or say no local success is recorded. This field does not verify current access.

## Windows SSH and DPAPI

If a tool returns `WINDOWS_SSH_DPAPI_UNAVAILABLE`, or this code appears in `metaso_auth_status.credential.error` or `metaso_capabilities.credentialError.code`, **tell the user that Windows could not decrypt the saved MetaSo key in this SSH session.** The encrypted record is still present even if status says `configured: false`. Windows SSH public-key sessions may lack the required user context. The error cannot establish the SSH authentication method, the root cause or whether MetaSo accepts the key.

Stop automatic retries. Skip error 3000 probes and browser login. Never delete, replace or downgrade the record, change SSH settings, or ask for secrets. Suggest checking `metaso_auth_status` under the original Windows user on the same desktop, then restarting the MCP there. For headless use, an operator can provision `METASO_API_KEY` securely in the MCP host environment. Check `metaso_capabilities` for the effective source because local status may still report the inaccessible file. Keep all keys out of chat, command arguments and logs.

## MetaSo error 3000

On API error `3000` (including partial failures), follow `error.recovery` once per task across all tools. **Tell the user prominently before checking.** The reported balance error alone cannot establish the cause. Before probing, check `metaso_auth_status.lastSuccessfulSearch` (UTC, null if unknown). One unverified hypothesis is that after key inactivity MetaSo may return 3000 while refreshing quota state. A long gap in local searches is a clue only. Other clients can use the key, and successful probes update this timestamp. With the same key, call `metaso_search` with `{"q":"MetaSo","scope":"webpage","size":10,"includeSummary":false,"includeRawContent":false,"conciseSnippet":false}`. Wait 30 seconds or spend that time on other assigned work, then repeat that check once. Both calls can consume credits. Respect explicit limits. Never restart recovery on a diagnostic call.

If the second check succeeds, tell the user and resume pending safe reads once. Preserve progress and never blindly replay writes or jobs. If the check fails or 3000 returns, stop MetaSo calls, report the error in bold and ask whether to try reconnecting with `metaso-auth`. Do not change credentials without approval. Local auth status cannot confirm recovery.
