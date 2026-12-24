import { readFile } from "node:fs/promises";
import { MetasoError } from "./metaso-client.mjs";

const guideURL = new URL("../references/agent-guide.md", import.meta.url);
const sections = ["overview", "search", "reader", "answer", "research", "knowledge_base", "account", "troubleshooting"];

export const helpTool = {
  name: "metaso_help",
  description: "Offline MetaSo operating guide for clients without native Skills. Omit section for full text. No login or credits.",
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  inputSchema: {
    type: "object",
    properties: { section: { type: "string", enum: ["all", ...sections], default: "all" } },
    additionalProperties: false,
  },
};

export async function readHelp(section = "all") {
  // A single packaged file. User input can only select a heading, never a path.
  let guide;
  try {
    guide = (await readFile(guideURL, "utf8")).replaceAll("\r\n", "\n");
  } catch {
    throw new MetasoError("Bundled MetaSo guide unavailable. Check the plugin installation.", {
      code: "HELP_UNAVAILABLE", channel: "configuration",
    });
  }
  const text = section === "all" ? guide :
    guide.split(/(?=^## )/m).find(part => part.startsWith(`## ${section}\n`));
  if (!text?.trim()) {
    throw new MetasoError("Bundled MetaSo guide section missing.", {
      code: "HELP_UNAVAILABLE", channel: "configuration",
    });
  }
  return { content: [{ type: "text", text }] };
}
