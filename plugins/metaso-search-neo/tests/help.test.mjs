import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { handleRequest } from "../mcp/server.mjs";
import { listTools } from "../mcp/tools.mjs";

const guide = (await readFile(new URL("../references/agent-guide.md", import.meta.url), "utf8")).replaceAll("\r\n", "\n");
const help = listTools().find(tool => tool.name === "metaso_help");
const sections = ["overview", "search", "reader", "answer", "research", "knowledge_base", "account", "troubleshooting"];

async function request(method, params) {
  const touched = [];
  const blocked = new Proxy({}, { get(_, key) { touched.push(key); throw new Error("unexpected dependency"); } });
  const response = await handleRequest({ jsonrpc: "2.0", id: 1, method, params },
    { client: blocked, auth: blocked, settings: blocked });
  assert.deepEqual(touched, []);
  assert.equal(response.error, undefined);
  return response.result;
}

const read = args => request("tools/call", { name: help.name, arguments: args });

test("help is an optional offline tool with the full packaged Markdown as default", async () => {
  assert.equal(help.annotations.readOnlyHint, true);
  assert.equal(help.annotations.openWorldHint, false);
  const init = await request("initialize", {});
  assert.doesNotMatch(init.instructions, /metaso_help|_help\b/);
  for (const args of [undefined, {}, { section: "all" }]) {
    const result = await read(args);
    assert.deepEqual(result, { content: [{ type: "text", text: guide }] });
  }
  for (const tool of listTools()) assert.ok(guide.includes("`" + tool.name + "`"), tool.name);
});

test("every advertised section returns its full text without adjacent chapters", async () => {
  assert.deepEqual(help.inputSchema.properties.section.enum, ["all", ...sections]);
  const chapters = guide.split(/^## /m).slice(1);
  assert.deepEqual(chapters.map(c => c.split("\n")[0]), sections);
  for (const [i, section] of sections.entries()) {
    const result = await read({ section });
    assert.equal(result.content[0].text, "## " + chapters[i]);
    assert.ok(chapters[i].length > 100);
  }
});

test("reject unknown sections, paths, additional properties and wrong types locally", async () => {
  for (const args of [{ section: "../README.md" }, { section: "constructor" }, { section: "missing" },
    { section: null }, { section: ["all"] }, { path: "README.md" }, { section: "all", url: "https://example.com" }]) {
    const response = await read(args);
    assert.equal(response.isError, true);
    assert.equal(response.structuredContent.error.code, "SCHEMA_VALIDATION_FAILED");
    assert.equal(response.structuredContent.error.details.requestSent, false);
  }
});

test("native Skills are present and do not require a help call", async () => {
  const root = new URL("../skills/", import.meta.url);
  const dirs = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory());
  assert.equal(dirs.length, 7);
  for (const dir of dirs) {
    const text = await readFile(new URL(dir.name + "/SKILL.md", root), "utf8");
    assert.ok(text.includes("name: " + dir.name));
    assert.doesNotMatch(text, /metaso_help/);
  }
});
