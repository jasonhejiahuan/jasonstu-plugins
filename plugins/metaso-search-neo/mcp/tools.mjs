import { SSH_DPAPI_CODE, SSH_DPAPI_MESSAGE } from "./credentials.mjs";
import { accountStatus, accountUsage, checkBalance, withBalance } from "./account.mjs";
import { MetasoClient, MetasoError } from "./metaso-client.mjs";
import { runDeepResearch } from "./deep-research.mjs";
import { FRONTIER_NAME, FRONTIER_RESOURCE_POLICY } from "./settings.mjs";
import { validateToolArguments } from "./schema.mjs";
import { helpTool, readHelp } from "./help.mjs";
import { basename } from "node:path";

const SEARCH_SCOPE_SCHEMA = {
  type: "string",
  enum: ["webpage", "document", "scholar", "image", "video", "podcast"],
  description: "Official REST search scope.",
};

const MODEL_SCHEMA = {
  type: "string",
  enum: ["fast", "fast_thinking", "ds-r1"],
  description: "v1 Answer credits observed per call (Dec 2026, may change): fast 6, fast_thinking 6, ds-r1 30.",
};

const TOOLS = [
  helpTool,
  {
    name: "metaso_auth_start",
    description: "Only on user request: open browser login, create or import a named key. Never pass secrets. Poll metaso_auth_status.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1, maxLength: 20, description: "Display name only. Required for import." },
        mode: { type: "string", enum: ["create", "import"], default: "create" },
        replace: { type: "boolean", default: false, description: "Explicitly replace the locally saved credential. Does not revoke or regenerate a MetaSo Key." },
        timeout_seconds: { type: "integer", minimum: 30, maximum: 900, default: 600 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_auth_status",
    description: "Login and QPM, last search and balance. Report storage warnings. localOnly skips dashboard reads.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: { type: "object", properties: { localOnly: { type: "boolean" } }, additionalProperties: false },
  },
  {
    name: "metaso_balance",
    description: "Live remaining account credits only.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "metaso_usage",
    description: "Account totals across keys. Shanghai calendar days including today (default 1), OR inclusive start/end dates, max 31.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: { days: { type: "integer", minimum: 1, maximum: 31 }, start: { type: "string", description: "YYYY-MM-DD" }, end: { type: "string", description: "YYYY-MM-DD" } },
    },
  },
  {
    name: "metaso_auth_cancel",
    description: "Cancel this MCP process's active browser connection and close its isolated browser. Does not delete or revoke Keys; inspect the named Key if creation was already submitted.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "metaso_capabilities",
    description: "Local scopes, models, credential source and Frontier settings. Does not check remote entitlements.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "metaso_research_frontier",
    description:
      `Persistent ${FRONTIER_NAME}. Off by default. Enable only on request. Defaults to size 100 and uncapped deep research. Explicit limits win.`,
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["status", "enable", "disable"],
          default: "status",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_resource_catalog",
    description: "Find locally recorded topic, file and bookshelf IDs. Records may be incomplete.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["all", "topics", "files", "books"], default: "all" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_search",
    description: "v1 sources. Only q required. Optional size OR page. Both together rejected before billing. Basic web observed 3 credits. Raw can cost extra.",
    inputSchema: {
      type: "object",
      required: ["q"],
      properties: {
        q: { type: "string", minLength: 1, description: "Keywords." },
        scope: SEARCH_SCOPE_SCHEMA,
        size: { type: "integer", enum: [10, 20, 30, 40, 50, 100], description: "Target count without pagination. May return fewer." },
        page: { type: "integer", minimum: 1, maximum: 10, description: "Up to 10 hits per page. Omit size. Keep q, scope and filters. Deduplicate after switching modes." },
        includeSummary: { type: "boolean", description: "Enhance recall using webpage summaries." },
        includeRawContent: { type: "boolean", description: "Fetch full source text; webpage only." },
        conciseSnippet: { type: "boolean", description: "Return about three sentences of original matching text." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_read_url",
    description: "v1 read one known URL. Large output. Markdown for text. JSON includes metadata and credits (observed 3).",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: { type: "string", minLength: 1 },
        format: { type: "string", enum: ["json", "markdown"], default: "json" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_answer",
    description: "v1 cited answer with model choice. Send question OR messages including history and latest turn. No session_id.",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", minLength: 1 },
        messages: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["role", "content"],
            properties: {
              role: { type: "string", enum: ["system", "user", "assistant"] },
              content: { type: "string", minLength: 1 },
            },
            additionalProperties: false,
          },
        },
        scope: SEARCH_SCOPE_SCHEMA,
        model: MODEL_SCHEMA,
        format: { type: "string", enum: ["simple", "chat_completions"] },
        stream: { type: "boolean", default: false },
        conciseSnippet: { type: "boolean", description: "Return about three sentences of original matching text." },
      },
      oneOf: [{ required: ["question"] }, { required: ["messages"] }],
      additionalProperties: false,
    },
  },
  {
    name: "metaso_research",
    description: "Open v2 public cited turn. Reuse returned sessionId as session_id for follow-ups. No model option. Highlights can be large.",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        question: { type: "string", minLength: 1 },
        language: { type: "string", default: "zh" },
        session_id: { type: ["string", "null"], description: "For follow-ups copy this tool’s sessionId exactly." },
        stream: { type: "boolean", default: false },
        enable_mix: { type: "boolean" },
        new_engine: { type: "boolean" },
        need_highlight: { type: "boolean", default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_deep_research",
    description: "Multi-round v1 search + Reader + Answer report. Large output. Counts do not cap credits. Prefer individual calls for strict budgets.",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        question: { type: "string", minLength: 1 },
        depth: { type: "string", enum: ["quick", "standard", "deep"], description: "Default rounds 1/2/3 respectively. Only deep adds draft and critique. max_iterations overrides rounds." },
        language: { type: "string", default: "zh" },
        scopes: { type: "array", minItems: 1, uniqueItems: true, items: SEARCH_SCOPE_SCHEMA },
        model: { ...MODEL_SCHEMA, description: "Draft and final synthesis. Planning, critique and repair use fast." },
        max_iterations: { type: ["integer", "null"], minimum: 1, description: "Round limit. null uncaps rounds." },
        queries_per_round: { type: "integer", minimum: 1, description: "Max planned searches per round." },
        max_sources: { type: ["integer", "null"], minimum: 5, description: "Source limit. null uncaps sources." },
        max_reads: { type: ["integer", "null"], minimum: 0, description: "Reader limit. 0 skips reads. null uncaps reads." },
        allow_high_cost: {
          type: "boolean",
          default: false,
          description: "Optional advisory only. No confirmation step or spending cap.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_topic_create",
    description: "Create topic. id → topic_id for search, dirRootId → dir_root_id for uploads.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string", minLength: 1 },
        description: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_topic_upload",
    description: "Upload file to topic dirRootId. wait_until_ready polls parsing for you.",
    inputSchema: {
      type: "object",
      required: ["dir_root_id", "file_path"],
      properties: {
        dir_root_id: { type: "string", minLength: 1, description: "Use topic_create.dirRootId, never topic id." },
        file_path: { type: "string", minLength: 1 },
        wait_until_ready: { type: "boolean", default: false },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 900, default: 180 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_topic_upload_directory",
    description: "Recursive topic upload to dirRootId. Over max_files fails before upload. wait_until_ready polls parsing.",
    inputSchema: {
      type: "object",
      required: ["dir_root_id", "directory_path"],
      properties: {
        dir_root_id: { type: "string", minLength: 1, description: "Use topic_create.dirRootId, never topic id." },
        directory_path: { type: "string", minLength: 1 },
        extensions: { type: "array", items: { type: "string" }, uniqueItems: true },
        include_hidden: { type: "boolean", default: false },
        max_files: { type: "integer", minimum: 1, maximum: 100, default: 50 },
        concurrency: { type: "integer", minimum: 1, maximum: 5, default: 2 },
        wait_until_ready: { type: "boolean", default: false },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 900, default: 300 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_file_status",
    description: "Parse progress for one uploaded file. Use fileId for Bookshelf, never Book.id.",
    inputSchema: {
      type: "object",
      required: ["file_id"],
      properties: { file_id: { type: "string", minLength: 1 } },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_wait_files_ready",
    description: "Poll 1-100 file IDs until all reach progress 100 or the bounded timeout expires.",
    inputSchema: {
      type: "object",
      required: ["file_ids"],
      properties: {
        file_ids: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          uniqueItems: true,
          items: { type: "string", minLength: 1 },
        },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 900, default: 180 },
        interval_seconds: { type: "integer", minimum: 1, maximum: 30, default: 2 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_topic_search",
    description: "Open v2 cited turn within one topic. Use topic id, keep follow-ups in that topic. Large output.",
    inputSchema: {
      type: "object",
      required: ["topic_id", "question"],
      properties: {
        topic_id: { type: "string", minLength: 1, description: "Use topic_create.id." },
        question: { type: "string", minLength: 1 },
        session_id: { type: ["string", "null"], description: "For follow-ups copy this tool’s sessionId exactly." },
        language: { type: "string", default: "zh" },
        stream: { type: "boolean", default: false },
        need_highlight: { type: "boolean", default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_file_delete",
    description:
      "Permanently move one or more topic/bookshelf files to trash by file ID. This is destructive; call only when the user clearly requests deletion and IDs are exact.",
    annotations: { destructiveHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      required: ["file_ids"],
      properties: {
        file_ids: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          uniqueItems: true,
          items: { type: "string", minLength: 1 },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_topic_delete",
    description:
      "Permanently move one or more topics to trash by topic ID. This is destructive; call only when the user clearly requests deletion and IDs are exact.",
    annotations: { destructiveHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      required: ["topic_ids"],
      properties: {
        topic_ids: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          uniqueItems: true,
          items: { type: "string", minLength: 1 },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "metaso_bookshelf_upload",
    description: "Upload a file or public URL to Bookshelf. Use fileId for progress or deletion.",
    inputSchema: {
      type: "object",
      required: ["source_type"],
      properties: {
        source_type: { type: "string", enum: ["file", "url"] },
        file_path: { type: "string", minLength: 1 },
        url: { type: "string", minLength: 1 },
        wait_until_ready: { type: "boolean", default: false },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 900, default: 180 },
      },
      oneOf: [
        {
          required: ["source_type", "file_path"],
          properties: { source_type: { const: "file" } },
          not: { required: ["url"] },
        },
        {
          required: ["source_type", "url"],
          properties: { source_type: { const: "url" } },
          not: { required: ["file_path"] },
        },
      ],
      additionalProperties: false,
    },
  },
];

const NOTICE_ELIGIBLE_TOOLS = new Set([
  "metaso_search",
  "metaso_read_url",
  "metaso_answer",
  "metaso_research",
  "metaso_deep_research",
  "metaso_topic_search",
]);

function jsonContent(value) {
  return JSON.stringify(value);
}

function resultText(toolName, value) {
  if (toolName === "metaso_deep_research" && typeof value?.report === "string")
    return value.report + "\n\n" + JSON.stringify({ highCost: value.diagnostics?.highCost, creditsObserved: value.diagnostics?.creditsObserved, remainingCredits: value.remainingCredits });
  if (toolName === "metaso_read_url" && typeof value?.markdown === "string" && !Object.hasOwn(value, "remainingCredits")) return value.markdown;
  return jsonContent(value);
}

function toolResult(toolName, value, notice = null) {
  const normalized = value && typeof value === "object" && !Array.isArray(value) ? value : { result: value };
  const text = `${resultText(toolName, value)}${notice ? `\n\n---\n\n${notice}` : ""}`;
  return {
    content: [{ type: "text", text }],
    structuredContent: notice ? { ...normalized, pluginNotice: notice } : normalized,
  };
}

function errorResult(error) {
  if (error?.code === SSH_DPAPI_CODE) {
    error = new MetasoError(SSH_DPAPI_MESSAGE, { channel: "configuration", code: SSH_DPAPI_CODE });
  }
  const normalized =
    error instanceof MetasoError
      ? error.toJSON()
      : {
          channel: "internal",
          message: String(error?.message ?? error),
          retryable: false,
        };
  return {
    isError: true,
    content: [{ type: "text", text: jsonContent({ error: normalized }) }],
    structuredContent: { error: normalized },
  };
}

function frontierDefaults(toolName, args, enabled) {
  if (!enabled) return { ...args };
  switch (toolName) {
    case "metaso_search":
      return args.size === undefined && args.page === undefined ? { size: 100, ...args } : { ...args };
    case "metaso_answer":
      return { model: "fast_thinking", ...args };
    case "metaso_research":
      return { enable_mix: true, new_engine: true, ...args };
    case "metaso_deep_research":
      if (args.depth !== undefined && args.depth !== "deep") {
        return { model: "fast_thinking", ...args };
      }
      return {
        depth: "deep",
        max_iterations: null,
        max_sources: null,
        max_reads: null,
        model: "fast_thinking",
        ...args,
      };
    default:
      return { ...args };
  }
}

function uploadedFileIds(uploadResult) {
  const ids = [];
  for (const entry of uploadResult ?? []) {
    const id = entry?.id ?? entry?.fileId;
    if (id) ids.push(String(id));
  }
  return ids;
}

async function updateCatalogSafely(operation) {
  try {
    await operation();
    return null;
  } catch (error) {
    return `MetaSo API operation succeeded, but the plugin-local resource catalog could not be updated: ${String(error?.message ?? error)}`;
  }
}

async function waitReadinessSafely(client, fileIds, timeoutSeconds) {
  if (!fileIds.length) return { readiness: null, readinessError: null };
  try {
    return {
      readiness: await client.waitFilesReady({
        file_ids: fileIds,
        timeout_seconds: timeoutSeconds,
      }),
      readinessError: null,
    };
  } catch (error) {
    const normalized = error instanceof MetasoError ? error.toJSON() : { message: String(error) };
    return {
      readiness: null,
      readinessError: {
        ...normalized,
        note: "Upload succeeded. Do not repeat the upload; check these file IDs with metaso_file_status.",
      },
    };
  }
}

export function listTools() {
  return TOOLS;
}

export async function callTool(name, args, context) {
  const { settings } = context;
  // Isolate mutable credential state across concurrent MCP calls and rotations.
  const client = context.client instanceof MetasoClient ? Object.create(context.client) : context.client;
  try {
    const tool = TOOLS.find((candidate) => candidate.name === name);
    if (!tool) {
      throw new MetasoError(`Unknown tool: ${name}`, {
        channel: "validation",
        code: "UNKNOWN_TOOL",
      });
    }
    validateToolArguments(tool, args ?? {});

    if (name === "metaso_help") return await readHelp(args?.section);
    if (name === "metaso_balance") return toolResult(name, await checkBalance(client));
    if (name === "metaso_usage") return toolResult(name, await accountUsage(client, args ?? {}));

    if (name.startsWith("metaso_auth_")) {
      if (!context.auth) throw new MetasoError("Connection manager unavailable.", { code: "AUTH_UNAVAILABLE", channel: "configuration" });
      if (name === "metaso_auth_start") {
        if (args?.mode === "import" && !args.name) throw new MetasoError("Import mode requires the exact Key name.", { code: "INVALID_KEY_NAME", channel: "validation" });
        return toolResult(name, context.auth.start(args));
      }
      if (name === "metaso_auth_cancel") return toolResult(name, await context.auth.cancel());
      return toolResult(name, {
        ...context.auth.status(),
        lastSuccessfulSearch: await client.lastSuccessfulSearch?.() ?? null,
        ...(args?.localOnly ? {} : await accountStatus(client)),
      });
    }

    if (name === "metaso_capabilities") {
      const current = await settings.read();
      return toolResult(name, {
        ...client.capabilities(),
        lastSuccessfulSearch: await client.lastSuccessfulSearch?.() ?? null,
        researchFrontier: {
          name: FRONTIER_NAME,
          enabled: current.researchFrontier,
          resourcePolicy: FRONTIER_RESOURCE_POLICY,
          default: false,
          firstUseNoticeShown: current.firstUseNoticeShown,
          stateWarning: settings.warning,
        },
      });
    }

    if (name === "metaso_research_frontier") {
      const action = args?.action ?? "status";
      if (!new Set(["status", "enable", "disable"]).has(action)) {
        throw new MetasoError("action must be status, enable, or disable", {
          channel: "validation",
          code: "INVALID_ACTION",
        });
      }
      const current =
        action === "status"
          ? await settings.read()
          : await settings.setFrontier(action === "enable");
      return toolResult(name, {
        name: FRONTIER_NAME,
        enabled: current.researchFrontier,
        resourcePolicy: FRONTIER_RESOURCE_POLICY,
        scope: "plugin-global",
        stateWarning: settings.warning,
        message: current.researchFrontier
          ? "Research Frontier is enabled. Search defaults to size=100; task-wide plugin resource ceilings are removed. Expand only while evidence quality benefits."
          : "Research Frontier is disabled. Standard defaults apply.",
      });
    }

    if (name === "metaso_resource_catalog") {
      return toolResult(name, {
        scope: "plugin-local",
        limitation: "Only resources created or uploaded through this plugin are recorded.",
        ...(await settings.resourceCatalog(args?.kind ?? "all")),
      });
    }

    const currentSettings = await settings.read();
    const input = frontierDefaults(name, args ?? {}, currentSettings.researchFrontier);
    let value;
    switch (name) {
      case "metaso_search":
        value = await client.search(input);
        break;
      case "metaso_read_url":
        value = await client.readUrl(input);
        break;
      case "metaso_answer":
        value = await client.answer(input);
        break;
      case "metaso_research":
        value = await client.openSearch(input);
        break;
      case "metaso_deep_research":
        value = await runDeepResearch(client, input);
        break;
      case "metaso_topic_create":
        value = await client.createTopic(input);
        {
          const catalogWarning = await updateCatalogSafely(() => settings.recordTopic(value));
          if (catalogWarning) value = { ...value, catalogWarning };
        }
        break;
      case "metaso_topic_upload": {
        const uploaded = await client.uploadTopicFile(input);
        const catalogWarning = await updateCatalogSafely(() =>
          settings.recordFiles(uploaded, {
            dirRootId: input.dir_root_id,
            fileName: basename(input.file_path),
          }),
        );
        const fileIds = uploadedFileIds(uploaded);
        const readinessResult = input.wait_until_ready
          ? await waitReadinessSafely(client, fileIds, input.timeout_seconds)
          : { readiness: null, readinessError: null };
        value = {
          uploaded,
          fileIds,
          ...readinessResult,
          ...(catalogWarning ? { catalogWarning } : {}),
        };
        break;
      }
      case "metaso_topic_upload_directory": {
        const uploaded = await client.uploadTopicDirectory(input);
        const catalogFiles = uploaded.uploaded.flatMap((entry) =>
          (entry.files ?? []).map((file) => ({
            ...file,
            fileName: file.fileName ?? file.file_name ?? basename(entry.path),
          })),
        );
        const catalogWarning = await updateCatalogSafely(() =>
          settings.recordFiles(catalogFiles, { dirRootId: input.dir_root_id }),
        );
        const fileIds = uploaded.uploaded.flatMap((entry) => uploadedFileIds(entry.files));
        const readinessResult = input.wait_until_ready
          ? await waitReadinessSafely(client, fileIds, input.timeout_seconds)
          : { readiness: null, readinessError: null };
        value = {
          ...uploaded,
          fileIds,
          ...readinessResult,
          ...(catalogWarning ? { catalogWarning } : {}),
        };
        break;
      }
      case "metaso_file_status":
        value = await client.fileProgress(input);
        break;
      case "metaso_wait_files_ready":
        value = await client.waitFilesReady(input);
        break;
      case "metaso_topic_search":
        value = await client.openSearch({
          question: input.question,
          search_topic_id: input.topic_id,
          session_id: input.session_id,
          language: input.language,
          stream: input.stream,
          need_highlight: input.need_highlight,
          ...(currentSettings.researchFrontier ? { enable_mix: true, new_engine: true } : {}),
        });
        break;
      case "metaso_file_delete":
        value = await client.deleteFiles(input);
        {
          const catalogWarning = await updateCatalogSafely(() => settings.removeFiles(input.file_ids));
          if (catalogWarning) value = { ...value, catalogWarning };
        }
        break;
      case "metaso_topic_delete":
        value = await client.deleteTopics(input);
        {
          const catalogWarning = await updateCatalogSafely(() => settings.removeTopics(input.topic_ids));
          if (catalogWarning) value = { ...value, catalogWarning };
        }
        break;
      case "metaso_bookshelf_upload": {
        const book = await client.uploadBook(input);
        const catalogWarning = await updateCatalogSafely(() => settings.recordBook(book));
        const fileId = book?.fileId ?? book?.file_id;
        const readinessResult = input.wait_until_ready && fileId
          ? await waitReadinessSafely(client, [String(fileId)], input.timeout_seconds)
          : { readiness: null, readinessError: null };
        value = {
          book,
          fileId,
          ...readinessResult,
          ...(catalogWarning ? { catalogWarning } : {}),
        };
        break;
      }
      default:
        throw new MetasoError(`Tool handler missing: ${name}`, {
          channel: "internal",
          code: "MISSING_HANDLER",
        });
    }

    let notice = null;
    if (NOTICE_ELIGIBLE_TOOLS.has(name)) {
      notice = (await settings.consumeFirstUseNotice()).notice;
    }
    return toolResult(name, await withBalance(client, name, value), notice);
  } catch (error) {
    return errorResult(error);
  }
}
