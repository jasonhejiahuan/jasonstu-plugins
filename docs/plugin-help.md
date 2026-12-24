# JASON Studio plugin help convention

Use this convention when a plugin needs to explain workflows to a tool-only client such as oMLX. It lets a model read the complete guide the first time it needs the plugin. It requires no separate skill server, model-specific plugin fork or extra filesystem access for the model.

## Client responsibilities

| Client | Loading behavior |
| --- | --- |
| oMLX with the optional prompt | On first use of a relevant plugin, request the full local guide. Reuse it within that conversation. |
| Codex | Keep using native Skills. The shared help tool is visible and optional. Do not add a routine help call to Skills or global instructions. |
| Future complex Codex plugin | Only when the full wiki cannot reasonably fit in SKILL.md, let the relevant Skill point to the specific supplemental chapter needed for the task. |

**Manual activation.** Copy [the standalone prompt](omlx-plugin-prompt.txt) into the desired oMLX system prompt. Preserve other instructions. Start a fresh chat after reloading updated MCP tools. To disable this behavior, remove that prompt. Installing the plugin alone does not change the host configuration.

## Contract for plugin authors

- Package a self-contained, model-facing Markdown guide inside the plugin so a marketplace install contains everything required at runtime. Include decision criteria, parameter interactions, resource costs and uncertainties, failure handling and examples. Avoid substituting short skill labels for workflow guidance.
- Advertise one read-only MCP tool named `<plugin>_help`. Use the plugin's established tool prefix. Match the actual server namespace in client calls. Never derive a callable name from a display label alone.
- Accept `{}` for the complete guide. For chapter support use a fixed `section` enum with `all` as the default. Reject unknown keys, sections and paths locally. Return plain Markdown as MCP text. Never accept arbitrary paths or URLs.
- Serve help without login, API requests, credit use, persistent writes or operational side effects. Keep it available without credentials. Return a concise error if the guide is unavailable.
- Keep the loading policy in the client prompt. Do not put a mandatory preflight in server initialization, business tools or native Skills. A user ban on tool calls also covers help. The client can fall back to advertised schemas if help is missing.
- Test the installed package layout, the complete guide, each section and invalid input. Keep the guide synchronized with schemas and behavior. Mark measured prices and estimates separately.

## MetaSo example

[MetaSo Search Neo](../plugins/metaso-search-neo/README.md) packages its [operating guide](../plugins/metaso-search-neo/references/agent-guide.md) with the server. Its tool is `metaso_help`. With an oMLX server alias of `metaso`, the host exposes `metaso__metaso_help`. The alias may differ on other installations.

| Scenario | Expected trace with the prompt enabled |
| --- | --- |
| Fresh chat asking for academic sources | `metaso__metaso_help({})` then `metaso__metaso_search` in scholar scope |
| Same chat asking for the next page | Search with the same query and scope, page only. No repeated guide while it remains available. |
| User asks to analyze tool definitions without calling tools | Zero tool calls, including help |
| Missing help or a plugin without the convention | Use visible tools within their documented limits |
| New version or context truncation | Refresh missing guidance before relying on it |

These traces describe the intended model behavior. The server cannot enforce conversation-level reuse. For a no-credit check, use a mock operational backend or inspect the first proposed call before dispatch.
