import { MetasoError } from "./metaso-client.mjs";

// Dashboard responses can contain private account fields. Only return validated
// scalars, never upstream objects, error messages, headers or redirect targets.
const origin = "https://metaso.cn";
function number(value) {
  if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value)) value = Number(value);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

async function read(client, path, project) {
  if (client.baseUrl !== origin || !client.apiKey) return null;
  try {
    const response = await client.fetch(origin + path, {
      headers: { Authorization: "Bearer " + client.apiKey, Accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(Math.min(client.timeoutMs, 3500)),
    });
    if (!response.ok) return null;
    const body = await response.json();
    if (body?.errCode !== 0 && body?.errCode !== "0") return null;
    return project(body.data);
  } catch { return null; }
}

const balance = client => read(client, "/api/my-info", data => number(data.user.creditRest));

export async function accountStatus(client) {
  if (!client.apiKey) return {};
  const [remainingCredits, rateLimitQPM] = await Promise.all([
    balance(client), read(client, "/api/dashboard/qpm", data => number(data.qpm)),
  ]);
  return { remainingCredits, rateLimitQPM };
}

function unavailable() {
  throw new MetasoError("MetaSo dashboard data unavailable. Check account access or retry later.",
    { channel: "account", code: "DASHBOARD_UNAVAILABLE" });
}

export async function checkBalance(client) {
  client.requireApiKey();
  const remainingCredits = await balance(client);
  if (remainingCredits === null) unavailable();
  return { remainingCredits };
}

export async function withBalance(client, name, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const open = name === "metaso_research" || name === "metaso_topic_search";
  const native = number(value.remainingCredits) ?? (open ? number(value.balance) : null);
  const credits = value.credits ?? value.usage?.credits;
  if (native === null && credits == null && !open && name !== "metaso_deep_research") return value;
  // Only one balance lookup per completed MCP operation, including research batches.
  return { ...value, ...(credits == null ? {} : { credits }), remainingCredits: native ?? await balance(client) };
}

function dateMillis(day) {
  const ms = Date.parse(day + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10) !== day)
    throw new MetasoError("Expected a valid YYYY-MM-DD date.", { channel: "validation", code: "INVALID_DATE" });
  return ms;
}

export function usageRange(input, now = new Date()) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(now);
  if (input.days !== undefined) {
    if (!Number.isInteger(input.days) || input.days < 1 || input.days > 31 ||
        input.start !== undefined || input.end !== undefined) {
      throw new MetasoError("Use days (1–31) alone or omit days and send dates.", {
        channel: "validation", code: "INVALID_RANGE", details: { requestSent: false },
      });
    }
    const first = dateMillis(today) - (input.days - 1) * 86400000;
    return { start: new Date(first).toISOString().slice(0, 10), end: today, today };
  }
  const start = input.start ?? input.end ?? today;
  const end = input.end ?? start;
  const span = dateMillis(end) - dateMillis(start);
  if (span < 0 || span > 30 * 86400000 || end > today)
    throw new MetasoError("Use 1–31 days through today (Asia/Shanghai).", { channel: "validation", code: "INVALID_RANGE" });
  return { start, end, today };
}

export async function accountUsage(client, input) {
  const { start, end, today } = usageRange(input);
  client.requireApiKey();
  const total = metric => {
    const params = new URLSearchParams({ start, end, metric, type: "", key: "" });
    return read(client, "/api/dashboard/daily-usage?" + params, result => {
      if (!Array.isArray(result.data)) return null;
      let sum = 0;
      for (const row of result.data) {
        const count = number(row.count);
        if (count === null) return null;
        sum += count;
      }
      return sum;
    });
  };
  const [creditsUsed, requests] = await Promise.all([total("credit"), total("request")]);
  if (creditsUsed === null || requests === null) unavailable();
  const field = start === today && end === today ? "accountUsageToday" : "accountUsage";
  return { start, end, timeZone: "Asia/Shanghai", [field]: { creditsUsed, requests } };
}
