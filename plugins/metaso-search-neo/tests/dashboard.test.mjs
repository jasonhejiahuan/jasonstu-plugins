import test from "node:test";
import assert from "node:assert/strict";
import { createContext } from "../mcp/server.mjs";
import { usageRange } from "../mcp/account.mjs";
import { callTool, listTools } from "../mcp/tools.mjs";

function fixture(reply, baseUrl = "https://metaso.cn") {
  const calls = [];
  const context = createContext({
    clientOptions: { apiKey: "fixture", baseUrl, fetchImpl: async (url, options) => {
      const parsed = new URL(url);
      calls.push({ path: parsed.pathname, params: parsed.searchParams, options });
      const body = await reply(parsed.pathname, parsed.searchParams, options);
      return body instanceof Response ? body : Response.json(body);
    } },
    auth: { status: () => ({ state: "idle" }) },
    settings: { read: async () => ({}), lastSuccessfulSearch: async () => null,
      recordSearch: async () => {}, consumeFirstUseNotice: async () => ({}) },
  });
  return { calls, run: (name, args = {}) => callTool("metaso_" + name, args, context) };
}

const info = { errCode: 0, data: { user: { creditRest: "0", email: "private" } } };

test("status and balance expose only selected numbers, keeping local status offline", async () => {
  const { run, calls } = fixture(path => path === "/api/my-info" ? info :
    { errCode: 0, data: { uid: "private", qpm: 200 } });
  await run("auth_status", { localOnly: true });
  await run("capabilities");
  assert.equal(calls.length, 0);
  assert.deepEqual((await run("balance")).structuredContent, { remainingCredits: 0 });
  const status = await run("auth_status");
  assert.equal(status.structuredContent.rateLimitQPM, 200);
  assert.equal(status.structuredContent.remainingCredits, 0);
  assert.doesNotMatch(JSON.stringify(status), /private|accountUsageToday/);
  assert.deepEqual(calls.map(c => c.path), ["/api/my-info", "/api/my-info", "/api/dashboard/qpm"]);
  for (const {options} of calls) {
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer fixture");
  }
});

test("usage is opt-in, sums both dashboard metrics and validates inclusive dates", async () => {
  const { run, calls } = fixture((path, params) => ({ errCode: 0, data: {
    data: [{ count: params.get("metric") === "credit" ? 3 : 1 }, { count: "0" }] } }));
  for (const args of [{start:"2024-02-31"}, {start:"2024-02-05",end:"2024-02-01"},
    {start:"2024-01-01",end:"2024-02-01"}, {key:"x"}]) assert.ok((await run("usage",args)).isError);
  assert.equal(calls.length, 0);
  const today = await run("usage");
  assert.deepEqual(today.structuredContent.accountUsageToday, { creditsUsed: 3, requests: 1 });
  const history = await run("usage", { start:"2024-01-01", end:"2024-01-31" });
  assert.deepEqual(history.structuredContent.accountUsage, { creditsUsed: 3, requests: 1 });
  assert.equal(history.structuredContent.accountUsageToday, undefined);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(c => c.path === "/api/dashboard/daily-usage"));
});

test("v1 costs retain type and gain balance in both MCP formats without usage or QPM", async () => {
  for (const [name, args, response] of [
    ["search", {q:"example"}, {credits:"3", webpages:[]}],
    ["read_url", {url:"https://example.org"}, {markdown:"page", credits:0}],
    ["answer", {question:"test",model:"fast"}, {usage:{credits:3},answer:"answer"}],
  ]) {
    const {run,calls} = fixture(path => path === "/api/my-info" ? info : response);
    const result = await run(name,args);
    const data = result.structuredContent;
    assert.equal(data.credits,response.credits ?? response.usage.credits);
    assert.equal(data.remainingCredits,0);
    assert.equal(JSON.parse(result.content[0].text).remainingCredits,0);
    assert.doesNotMatch(JSON.stringify(result), /accountUsageToday|rateLimitQPM|private/);
    assert.deepEqual(calls.slice(1).map(c => c.path), ["/api/my-info"]);
  }
});

test("Open v2 uses native balance before considering a dashboard read", async () => {
  const {run,calls} = fixture(() => ({data:{balance:"44", text:"answer"}}));
  for (const [name,args] of [["research",{}],["topic_search",{topic_id:"123"}]]) {
    const result = await run(name,{question:"example",...args});
    assert.equal(result.structuredContent.remainingCredits,44);
    assert.equal(result.structuredContent.credits,undefined);
  }
  assert.deepEqual(calls.map(c=>c.path),["/api/open/search/v2","/api/open/search/v2"]);
});

test("dashboard failure never repeats paid work, leaks raw data or changes custom origins", async () => {
  for (const base of ["https://metaso.cn","https://example.org"]) {
    const {run,calls} = fixture(path => path === "/api/my-info"
      ? {errCode:401,errMsg:"private"} : {credits:3,webpages:[]}, base);
    const result = await run("search",{q:"example"});
    assert.equal(result.structuredContent.remainingCredits,null);
    assert.equal(result.structuredContent.credits,3);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    assert.equal((await run("balance")).structuredContent.error.code,"DASHBOARD_UNAVAILABLE");
    assert.equal(calls.filter(c=>c.path==="/api/v1/search").length,1);
    assert.equal(calls.length,base==="https://metaso.cn"?3:1);
  }
});

test("deep research performs one final balance read and emits it alongside the report", async () => {
  const { withBalance } = await import("../mcp/account.mjs");
  let reads = 0;
  const value = await withBalance({baseUrl:"https://metaso.cn", apiKey:"test",timeoutMs:3000,
    fetch:async()=>{reads++;return Response.json(info);}}, "metaso_deep_research", {report:"report",diagnostics:{creditsObserved:6}});
  assert.equal(value.remainingCredits,0);
  assert.equal(reads,1);
});

test("relative usage includes Shanghai today across leap days and year boundaries", async () => {
  assert.deepEqual(usageRange({ days: 7 }, new Date("2025-12-31T16:00:00Z")),
    { start: "2025-12-26", end: "2026-01-01", today: "2026-01-01" });
  assert.equal(usageRange({ days: 2 }, new Date("2024-03-01T00:00:00Z")).start, "2024-02-29");
  const { run, calls } = fixture(() => ({ errCode: 0, data: { data: [] } }));
  for (const args of [{ days: 0 }, { days: 32 }, { days: 7, start: "2025-01-01" }, { days: 1, end: "2025-01-01" }])
    assert.ok((await run("usage", args)).isError);
  assert.equal(calls.length, 0);
  const { start, end, accountUsage } = (await run("usage", { days: 7 })).structuredContent;
  assert.equal(Date.parse(end) - Date.parse(start), 6 * 86400000);
  assert.equal(accountUsage.requests, 0);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.params.get("start") === start && c.params.get("end") === end));
});

test("count and page are independent modes with actionable preflight failures", async () => {
  const schema = listTools().find(t => t.name === "metaso_search").inputSchema;
  assert.deepEqual(schema.required, ["q"]);
  assert.equal(schema.not, undefined);
  assert.equal(schema.properties.page.type, "integer");
  const { run, calls } = fixture(() => ({ webpages: [] }));
  for (const page of [1, "1", 2, "2"]) {
    const { error } = (await run("search", { q: "papers", scope: "scholar", size: 30, page })).structuredContent;
    assert.equal(error.code, "MUTUALLY_EXCLUSIVE");
    assert.equal(error.details.requestSent, false);
    assert.match(error.message, /size.*page/);
  }
  assert.match((await run("research", { question: "test", model: "fast" })).structuredContent.error.message, /metaso_answer/);
  assert.equal(calls.length, 0);
  for (const options of [{}, { size: 30 }, { page: 2 }, { page: "10" }]) {
    const result = await run("search", { q: "papers", scope: "scholar", ...options });
    assert.equal(result.isError, undefined);
    const body = JSON.parse(calls.at(-1).options.body);
    assert.equal(body.page, options.page ? String(options.page) : undefined);
    assert.equal(body.size, options.size);
  }
});
