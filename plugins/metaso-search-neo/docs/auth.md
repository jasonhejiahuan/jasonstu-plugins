# Local MetaSo connection setup

Version 0.3.0 adds an optional local browser workflow and persistent credential file. It keeps the core MCP server dependency-free and does not require a hosted credential service. This is a plugin-implemented setup tool, not a Codex OAuth connection or encrypted secret vault.

## Contract and scope

The marketplace's `policy.authentication` controls authentication timing. It does not register a custom callback that runs `scripts/auth.mjs`, and `ON_INSTALL` does not start this plugin's local browser helper. Users explicitly invoke the MetaSo Auth skill, `metaso_auth_start`, or the CLI. [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins#bundled-mcp-servers-and-lifecycle-hooks)

OpenAI's remote MCP connection contract uses OAuth 2.1, an authorization server and protected-resource metadata. This local stdio integration does not implement that remote contract. OpenAI's migration guide also distinguishes documented local configuration from remote OAuth and does not support Claude `userConfig` install prompts. [Authentication contract](https://developers.openai.com/plugins/build/auth), [local configuration guidance](https://developers.openai.com/plugins/guides/submit-claude-plugin#replace-claude-userconfig)

The new sixth skill, `metaso-auth`, guides these explicit tools:

| Tool | Behavior |
|---|---|
| `metaso_auth_start` | Begin visible browser setup; optional `name`, `mode: "create"` or `"import"`, `replace`, and `timeout_seconds` |
| `metaso_auth_status` | Return local status plus remainingCredits and rateLimitQPM when a key is available. Use localOnly=true to skip dashboard reads |
| `metaso_auth_cancel` | Cancel the active local session and close its browser; do not revoke a Key that may already exist |

The default timeout is 600 seconds; callers may choose 30–900 seconds. Starting setup does not mean login has completed. Only `complete` means the helper saved the selected Key; a successful API request is still needed to confirm upstream access.

## Browser-session request workflow

1. Open an isolated, visible browser at `https://metaso.cn/search-api/api-keys`.
2. Let the user handle login, CAPTCHA, SMS or QR authentication. Website session requests provide the token header in memory; a successful API-Key list response confirms login readiness. The helper does not extract cookies or inspect page elements to determine authentication.
3. Use same-origin `fetch` in that browser context, with browser-managed credentials and the session token header, to list API Keys. In create mode, require a unique name and submit the website's create request once. The default name includes a short date and random suffix.
4. In import mode, skip creation and select the existing exact name from the JSON list. Require a unique matching record and validate the returned Key. No DOM selectors, table reads, input reads or button clicks are used for Key provisioning.
5. Validate the Key, save it using the platform storage below, and close the browser.

MetaSo's create dialog limits names to 20 characters. The helper conservatively enforces 20 UTF-16 code units after trimming (JavaScript string length, so some emoji count as two); control/format characters and API-Key-shaped text are rejected. Default names such as `Codex-260923-a1b2c3` fit this limit. Existing matching names in create mode and duplicate matches in either mode stop setup. A submission with an uncertain outcome is not retried automatically: inspect the website and import the exact name if it was created. No existing Key is regenerated or deleted.

The browser uses an ephemeral context, so it does not reuse the user's ordinary browser login. It does not save a profile or `storageState`, enable tracing/video/HAR/screenshots, or forward page console logs. The website session token stays in memory and is not saved with the API Key. Tool outputs contain state, name and storage metadata, never the Key or the raw response containing it.

## Website request contract and evidence

The first-party website JavaScript inspected on 2026-09-23 exposes these operations:

| Purpose | Website request | Relevant raw response |
|---|---|---|
| List API Keys | `GET /api/get_api_keys` | `data.apiKeys`, containing records with `name`, `sensitiveId` and `createdAt` |
| Create a Key | `POST /api/edit_api_key` with JSON `{ "action": "create", "name": "<chosen name>" }` | `data`, containing the created record |

The request definitions are visible in [MetaSo's first-party shared JavaScript](https://static-1.metaso.cn/_next/static/chunks/84578-7c7801c66ded2f9c.js); the JSON record use is visible in the [API Key page JavaScript](https://static-1.metaso.cn/_next/static/chunks/app/%28pages%29/%28menu-attached%29/search-api/api-keys/page-deb5cc62837b1b10.js). The shared client uses a session `token` header and credentialed website requests. The helper observes the browser's own session header in memory and makes same-origin requests with `credentials: "include"`; it does not read or export browser cookie values. An unauthenticated live list request returned business error `errCode: 401`; this is treated as not logged in, not as a usable Key list.

These are internal website endpoints discovered from public first-party code. They are not part of a documented stable MetaSo provisioning API or an OAuth delegation flow; paths, headers, names and response shapes can change. A live authenticated run on 2026-09-23 verified the current create-and-confirm contract. The helper validates response shapes and fails closed when the contract is not met, without blindly retrying a potentially completed create request. The user-observed create form also established the 20-character name limit used by both browser setup and local storage.

## Browser dependencies

Node.js 20+, npm, network access and a graphical desktop are required for browser setup. On first invocation, the helper installs pinned `playwright@1.63.0` into `<credential-directory>/browser-runtime/1.63.0`, outside the plugin's installation cache. It first tries installed Chrome and Edge (Edge first on Windows). If neither can be launched, it downloads Playwright Chromium into the normal Playwright OS cache. A headless server or desktop policy may still prevent launching; manual import remains available. Normal MetaSo API calls do not require Playwright.

Playwright's normal browser cache is `~/Library/Caches/ms-playwright` on macOS, `~/.cache/ms-playwright` on Linux, and `%USERPROFILE%\AppData\Local\ms-playwright` on Windows. Browser downloads can occupy hundreds of megabytes. [Playwright browser documentation](https://playwright.dev/docs/browsers)

## Credential storage

The file is `credential.json` in the first applicable directory below:

| Configuration | Credential directory |
|---|---|
| Absolute `METASO_CREDENTIALS_DIR` | The specified directory |
| Explicitly provided absolute `PLUGIN_DATA` | `<PLUGIN_DATA>/credentials` |
| Absolute `CODEX_HOME` | `<CODEX_HOME>/state/metaso-search-neo/credentials` |
| No override | `~/.codex/state/metaso-search-neo/credentials` |

Relative overrides are rejected. The official `PLUGIN_DATA` environment variable is documented for plugin hook commands; its presence is not guaranteed for this bundled stdio MCP. The fallback is therefore intentional. This directory convention is implemented by this plugin and is not a promise of Codex-managed secret storage. [Plugin hooks and data directory contract](https://developers.openai.com/plugins/build/plugins#bundled-mcp-servers-and-lifecycle-hooks)

New saves use the following storage modes. `metaso_auth_status` and `--status` report `storage`, `encrypted` and any fallback warning. These fields describe the API key. Display name, creation time and optional account metadata remain readable in the private JSON file.

- **macOS** (`macos_keychain`). The plugin compiles a small native helper on first save using Xcode or Command Line Tools. Keep the helper in its original private directory across plugin upgrades. It disables Keychain interaction and uses a noninteractive authentication context. The login Keychain holds the secret. The JSON contains a random reference. No password prompt is requested for Keychain operations. MetaSo browser login is separate.
- **macOS fallback** (`file`). If compilation, Keychain insertion or read-back fails, or `METASO_DISABLE_KEYCHAIN=true`, an explicit save uses a private **plaintext** file and returns a warning. A failed read of an existing protected record leaves it untouched. Unlock the account and retry or explicitly reimport by name. No permanent plaintext backup is kept alongside a protected record.
- **Windows** (`windows_dpapi`). Current-user DPAPI protects the key. The plugin verifies decryption before saving ciphertext and fails the write if verification fails. Use the same Windows account and profile. A DPAPI error never triggers a plaintext downgrade.
- **Other platforms and legacy files** (`file`). The key is plaintext. Existing records are not automatically migrated. Use an explicit replacement after updating all readers. Older versions cannot read protected records.

POSIX uses a current-user-owned `0700` directory and `0600` file. Windows enforces current-user ACLs. Save operations use an exclusive lock and atomic publication. Do not share this directory or sync it to other machines.

Windows selects an available PowerShell 7 runtime first, including its standard installation location when it is absent from `PATH`. A nonsecret, read-only capability probe must return the exact success marker; exit code zero with no output is not accepted. Windows PowerShell 5 is considered only if the PowerShell 7 probes fail. Once selected, the runtime is reused: a failed ACL application or verification never retries through another engine or relaxes the permission checks. A new current-user-only descriptor is applied with `Set-Acl` only to newly created empty storage objects; existing unsafe files and directories are rejected, not repaired. [Microsoft Set-Acl reference](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/set-acl?view=powershell-7.5)

Each Windows PowerShell child removes inherited `PSModulePath` so its runtime can construct compatible module paths. Without this, launching Node from PowerShell 7 can make Windows PowerShell 5's `Get-Acl` fail to load. This changes only the child environment, not user settings, security software or ACL checks. If no runtime passes the probe, private-file setup stops; the plugin does not install PowerShell or attempt to bypass host policy. [Microsoft module-path guidance](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_psmodulepath?view=powershell-7.6#starting-windows-powershell-from-powershell-7)

These measures protect data at rest. A process with access as the same user may invoke the helper or DPAPI. Do not treat this as isolation from other apps in the same login session. Interrupted saves or failed cleanup may leave a Keychain entry. Deleting a local record does not revoke a remote key.

## Windows SSH and DPAPI

The MCP tries current-user DPAPI normally, including over SSH. If Windows reports a cryptographic error on decryption and the MCP inherits a nonempty `SSH_CONNECTION` or `SSH_CLIENT`, it reports `WINDOWS_SSH_DPAPI_UNAVAILABLE` as a non-retryable configuration error. These markers cannot identify the SSH login method or prove the cause. A damaged record can produce the same symptom. Without those markers the ordinary `PROTECTED_KEY_UNAVAILABLE` applies. No SSH address is included in this diagnostic.

See the [Auth skill](../skills/metaso-auth/SKILL.md#windows-ssh-and-dpapi) for recovery. A failed local read does not validate the remote credential. Check the original desktop session first. For headless deployments an operator may use a secret manager to supply `METASO_API_KEY` to the MCP process. This overrides the stored key without changing it. See the [Win32-OpenSSH discussion](https://github.com/PowerShell/Win32-OpenSSH/discussions/2420).

## Priority and compatibility

The client selects an explicit constructor key, then `METASO_API_KEY`, then the local credential record. Each dynamic request reloads the record. Environment keys bypass platform storage.

The legacy Keychain importer is separate. MCP no longer invokes the interactive security CLI or automatically selects legacy profiles. To reconnect, use the exact key name with import mode. Restart Codex after installing the update.

## Interrupted setup and writes

A killed setup process can leave `.browser-auth-lock` with nonsecret ownership metadata. A stale or ambiguous lock fails closed. Confirm that the recorded process and all other MetaSo setup processes have exited before removing only that lock directory. Never remove a lock while setup is active. A broken optional browser-runtime install is moved to an `.incomplete-<random>` sibling before one clean reinstall; the plugin does not silently delete it.

A process killed during the short credential-write transaction can leave `.write-lock` in the credential directory. The plugin deliberately does not guess that this lock is stale. Close all MetaSo setup processes and confirm that no writer is active before inspecting and removing only this empty lock directory; never clear the whole credential directory to recover a lock.

First-time publication uses a no-clobber hard link followed by removal of its private `.credential-<random>.tmp` alias. A crash between those operations can leave both names referring to the same file; reads then fail closed because the credential has multiple links. After confirming no writer is active, inspect owner, permissions, file IDs and link counts without printing file contents. Remove only a verified private temporary alias that refers to the same file as `credential.json`; preserve `credential.json`. If the relationship is uncertain, stop and investigate instead of deleting files or weakening permissions. An unpublished temporary file can also contain a Key and must be treated as secret data during recovery.

## Command-line setup

Run one appropriate command from the plugin directory:

```bash
node scripts/auth.mjs
node scripts/auth.mjs --name "Codex personal"
node scripts/auth.mjs --import-existing --name "Codex personal"
node scripts/auth.mjs --import-existing --name "Codex replacement" --replace
node scripts/auth.mjs --status
```

`--replace` changes the locally selected credential only; it does not revoke the old MetaSo Key. Ctrl+C cancels an active CLI session. Cancellation after submission may leave a newly created Key on MetaSo, so inspect the named row before retrying.

## Manual import

`--stdin` accepts a Key from redirected local input; it refuses an interactive terminal. Never place the actual Key in arguments, shell history, chat, MCP tool inputs, or tracked files. Copy a Key from the MetaSo website, then run the applicable command:

```bash
# macOS
pbpaste | node scripts/auth.mjs --stdin --name "Codex personal"

# Linux Wayland, if wl-clipboard is installed
wl-paste --no-newline | node scripts/auth.mjs --stdin --name "Codex personal"
```

```powershell
# Windows PowerShell
Get-Clipboard -Raw | node scripts/auth.mjs --stdin --name "Codex personal"
```

Add `--replace` only to replace an existing local credential. Clear the clipboard after import. Clipboard managers are separate from this plugin and may retain clipboard history.

## Verification limits

On 2026-09-23, a live macOS run completed user login, one direct create request, exact-name confirmation and private-file storage. A subsequent public MetaSo search used that saved file credential, returned 10 results and consumed 3 credits. The credential directory and file were verified as `0700` and `0600`; no Key value was included in test output.

On the same date, an authorized physical Windows host with PowerShell 7.6.6 and portable Node.js 22.23.2 passed 59 storage/auth/client tests (two POSIX-only tests skipped) and the MCP initialization/tool-list/status smoke check. This included native rejection of an Everyone-read ACE, exact fresh-object ACL initialization, concurrent writes and credential replacement. PowerShell 5 was unusable on that host; successful PowerShell 7 selection required no changes to security software, system installation or `PATH`. Only synthetic test credentials were used on Windows, not a real MetaSo Key.

Storage and client tests cover permission rejection, symlinks/hardlinks, no-clobber concurrent writes, explicit replacement, credential priority, live reload and secret-free status/errors. Website-request fixtures cover late login, duplicate/import cases, one-POST recovery, response validation, cancellation and origin restrictions without DOM selectors. These fixtures are distinct from the live test above. CI separately exercises portable storage/client tests on macOS, Linux and Windows; mocked ACL-command tests alone do not establish native Windows behavior. Real-account browser setup has only been verified on macOS, not Windows or Linux.

## Account metadata (0.3.1)

After browser-based creation or import, setup attempts a separate headless browser visit to `https://metaso.cn/meta-user-info`. The authenticated context's cookies and local storage are transferred via an in-memory `storageState` object, never written as a session file. Session-storage-only authentication may not transfer; enrichment then remains unavailable. Only the username, displayed (possibly masked) phone, email and account type rows are extracted. Password rows, raw HTML and session values are never included in tool output or credential metadata. Both browsers close after setup.

Optional `metadata` in the version-1 credential file preserves compatibility with existing credentials. It contains `account` (`username`, `phone`, `email`, `accountType`, `source`, `capturedAt`), `accountProfileStatus` (`available`, `partial`, `unavailable`) and `quotaScope: "account"`. Status tools and CLI status return these display fields, so users requesting status can see personal account information. Metadata has the same private-file permissions and plaintext-at-rest limitations as the Key. Missing fields are omitted, and enrichment failure does not fail otherwise successful connection. Manual imports and legacy credentials may have no metadata. A new credential replacement never inherits the previous account's metadata.

Account total and daily token quotas are shared across that account's Keys; independent per-Key quota settings are not supported. Display names, editable emails and masked phones are not stable unique account identifiers. No account ID is fabricated or account merging performed. This release adds metadata to the single active credential, not multi-Key storage or selection. Existing saved credentials are enriched on a subsequent explicit browser connection/import, not by reusing the public API Key as a website login session.

## Account reads

MCP status uses the effective API key, which may differ from the saved profile if an environment override is present. Local CLI status and MCP `localOnly: true` stay offline. Dashboard failures leave local state intact. Only `metaso_usage` requests usage history. See [dashboard behavior](../skills/metaso-search-neo/references/api-behavior.md#routing-and-credit-fields).

## Last successful search

Both `metaso_auth_status` and `metaso_capabilities` report `lastSuccessfulSearch` in UTC. A valid REST search response with a results array counts, even if empty. Search tests and recovery probes count. Reader, failed searches and local status checks leave the timestamp unchanged.

The plugin stores one timestamp per key and endpoint under `$METASO_STATE_DIR/search-activity/` (default `~/.codex/state/metaso-search-neo/search-activity/`). The filename uses a SHA-256 digest of the endpoint and key. The file contains only the timestamp. Writes are best effort. Missing, unreadable or invalid records return null. There is no backfill, and changing keys can change the reported time.

For error 3000, note the timestamp before the first probe. One hypothesis is that MetaSo may refresh quota state lazily after an API key has been idle. A local gap cannot confirm this explanation or determine account balance. Other clients may use the same key. Follow the bounded recovery steps in the [Auth skill](../skills/metaso-auth/SKILL.md#metaso-error-3000).
