#!/usr/bin/env node
import { BindvoClient, BindvoError, verifyWebhookSignature } from "@bindvo/sdk";
import { parseArgs } from "node:util";
import { readFile, mkdir, chmod, rename, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { buffer } from "node:stream/consumers";
import { Writable } from "node:stream";
import { setTimeout as wait } from "node:timers/promises";

const env = process.env;
const file = env.BINDVO_CONFIG_PATH || join(homedir(), ".config", "bindvo", "config.json");
const dir = dirname(resolve(file));
const version = "1.0.0";
const commands = {
  health: [], whoami: [], login: ["api-key"], logout: [],
  "config set": ["api-key", "api-version"], "config use": [], "config list": [],
  "mcp config": ["client", "auth"],
  "keys list": ["environment"], "keys create": ["name", "scopes", "environment", "expires-at", "rate-limit-per-min"],
  "keys rotate": ["id", "overlap-seconds"], "keys revoke": ["id"],
  "webhooks list": ["status"], "webhooks create": ["url", "events", "description", "status"],
  "webhooks get": ["id"], "webhooks update": ["id", "url", "events", "description", "status"],
  "webhooks delete": ["id"], "webhooks rotate-secret": ["id", "overlap-seconds"],
  "webhooks test": ["id"], "webhooks deliveries": ["id", "status", "event-type"],
  "webhooks redeliver": ["id", "delivery-id"],
  profiles: [], "webhooks verify": ["file", "payload", "signature", "secret"],
  "webhooks listen": ["webhook-id", "forward-to", "interval", "once"],
  listen: ["webhook-id", "forward-to", "interval", "once"],
  "audit list": ["action", "target-type", "since", "key-prefix"],
  "network list": ["connection-type", "status"], "network create": ["counterparty-name", "counterparty-email", "connection-type", "visibility", "name"],
  "network delete": ["id"], "contracts list": ["status", "tier", "carrier-slug"],
  "contracts create": ["carrier-slug", "tier", "states", "lines-of-authority"],
  "carriers list": ["category"], "transactions list": ["transaction-type", "status"],
  "leads search": ["vertical", "tier", "level", "state", "exclusivity", "freshness", "offset"],
  "leads quote": ["lead-ids"], "leads purchase": ["lead-ids", "payment-method", "dry-run", "yes"],
};
const help = `bindvo [--profile NAME] [--base-url URL] [--json | --output table|json|yaml] [--no-color]
  --version [--check-update]
  Lists accept --limit 1..100 --cursor TOKEN --all. Use commas for multiple values.
  Writes accept --idempotency-key KEY. Use config use NAME or config set --profile NAME.
  completion bash|zsh|fish
  ${Object.entries(commands).map(([name, flags]) => [name, ...flags.map(f => "--" + f)].join(" ")).join("\n  ")}`;

class UsageError extends Error {}
let format = process.stdout.isTTY ? "table" : "json";

function yaml(value, indent = "") {
  if (!value || typeof value !== "object" || !Object.keys(value).length) return JSON.stringify(value);
  return Object.entries(value).map(([k, v]) => {
    const prefix = Array.isArray(value) ? "-" : JSON.stringify(k) + ":";
    const nested = v && typeof v === "object" && Object.keys(v).length;
    return indent + prefix + (nested ? "\n" : " ") + yaml(v, indent + "  ");
  }).join("\n");
}

const collectionKeys = new Set(["carriers", "keys", "webhooks", "deliveries", "entries", "connections", "network", "contracts", "contractRequests", "transactions", "leads", "orders", "disputes", "members", "data", "items"]);

function print(value) {
  if (format === "json") return console.log(JSON.stringify(value));
  if (format === "yaml") return console.log(yaml(JSON.parse(JSON.stringify(value))));
  if (typeof value === "string") return console.log(value);
  const isRecord = row => row && typeof row === "object";
  const rows = Array.isArray(value) ? value : (Object.entries(value).find(([k, v]) => collectionKeys.has(k) && Array.isArray(v)) ?? Object.entries(value).find(([, v]) => Array.isArray(v) && v.length && v.every(isRecord)) ?? [])[1];
  if (Array.isArray(rows) && rows.length === 0) {
    console.log("No records.");
  } else if (rows?.length && rows.every(row => row && typeof row === "object")) {
    console.table(rows.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) =>
      [k, v && typeof v === "object" ? JSON.stringify(v) : v]))));
    if (value.pagination?.next_cursor) console.log("Next cursor", value.pagination.next_cursor);
  } else console.table(value);
}

async function readKey() {
  if (!process.stdin.isTTY) {
    let value = "";
    for await (const chunk of process.stdin) value += chunk;
    return value.trim();
  }
  const output = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const prompt = createInterface({ input: process.stdin, output, terminal: true });
  process.stderr.write("API key: ");
  try {
    return (await prompt.question("")).trim();
  } finally {
    prompt.close();
    process.stderr.write("\n");
  }
}

async function load() {
  try {
    const data = JSON.parse(await readFile(file, "utf8"));
    return data.profiles ? data : { active: "default", profiles: { default: data } };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { active: "default", profiles: {} };
  }
}

async function save(config) {
  // Avoid changing permissions on shared directories if the override points there.
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (![tmpdir(), homedir(), process.cwd(), dirname(dir)].includes(dir)) await chmod(dir, 0o700);
  const temp = join(dir, crypto.randomUUID());
  await writeFile(temp, JSON.stringify(config), { flag: "wx", mode: 0o600 });
  await rename(temp, file);
}

function mcp(client = "claude", auth = "oauth") {
  if (!["oauth", "bearer"].includes(auth)) throw new UsageError("Choose oauth or bearer.");
  const url = "https://bindvo.com/api/mcp";
  const headers = auth === "bearer" ? { Authorization: "Bearer ${BINDVO_API_KEY}" } : undefined;
  switch (client) {
    case "claude": return { mcpServers: { bindvo: { type: "http", url, headers } } };
    case "cursor": return { mcpServers: { bindvo: { url, headers } } };
    case "chatgpt":
    case "generic": return { name: "Bindvo", url, authentication: auth, headers };
    default: throw new UsageError("Choose claude, cursor or generic.");
  }
}

function completion(shell) {
  const words = [...new Set([...Object.keys(commands).flatMap(c => c.split(" ")), "completion", "--help", "--version", "--profile", "--json"])].join(" ");
  switch (shell) {
    case "bash": return console.log("complete -W '" + words + "' bindvo");
    case "fish": return console.log("complete -c bindvo -f -a '" + words + "'");
    case "zsh": return console.log("compdef '_arguments \"*:command:(" + words + ")\"' bindvo");
    default: throw new UsageError("Choose bash, zsh or fish.");
  }
}

function positive(value, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw new UsageError("Integer outside the allowed range.");
  return Number(value);
}

function checkedUrl(value) {
  if (!URL.canParse(value) || !/^https?:\/\//i.test(value)) throw new UsageError("Supply an HTTP(S) URL.");
  return value;
}

async function listen(api, id, target, interval, once) {
  const seen = new Set();
  do {
    const deliveries = api.webhooks.iterateDeliveries(id, { limit: 100 });
    for await (const delivery of deliveries) {
      const { signatureHeader, payload } = delivery;
      const key = delivery.id + "/" + delivery.attemptCount;
      if (!signatureHeader || seen.has(key)) continue;
      const result = await fetch(target, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { "content-type": "application/json", "Bindvo-Signature": signatureHeader },
        body: typeof payload === "string" ? payload : JSON.stringify(payload),
      });
      await result.body?.cancel();
      if (!result.ok) throw new Error("Forwarding failed");
      seen.add(key);
      print({ forwarded: delivery.id, status: result.status });
    }
    if (!once) await wait(interval);
  } while (!once);
}

async function confirm(leadIds, method) {
  const prompt = createInterface({ input: process.stdin });
  try {
    process.stderr.write(`Start ${method} checkout for ${leadIds.length} selected leads? [y/N] `);
    for await (const answer of prompt) return /^y(es)?$/i.test(answer.trim());
    return false;
  } finally { prompt.close(); }
}

async function main() {
  const booleans = ["all", "yes", "once", "dry-run", "json", "no-color", "check-update"];
  const strings = ["base-url", "profile", "output", "limit", "cursor", "idempotency-key", ...Object.values(commands).flat()];
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: {
      ...Object.fromEntries(strings.map(k => [k, { type: "string" }])),
      ...Object.fromEntries(booleans.map(k => [k, { type: "boolean" }])),
      help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
    } });
  } catch { throw new UsageError("Invalid arguments. Run bindvo --help."); }
  const { values: v, positionals: parts } = args;
  if (v["no-color"]) { delete env.FORCE_COLOR; env.NO_COLOR = "1"; }
  if (v.output && !["json", "table", "yaml"].includes(v.output)) throw new UsageError("Unknown output format.");
  format = v.json ? "json" : v.output ?? format;
  if (v.version || (v["check-update"] && !parts.length)) {
    if (!v["check-update"] && env.BINDVO_CHECK_UPDATES !== "1") return print(version);
    const response = await fetch("https://registry.npmjs.org/bindvo/latest", { signal: AbortSignal.timeout(5000) });
    return print({ version, latest: response.ok ? (await response.json()).version : null });
  }
  if (v.help || !parts.length) return print(help);
  if (parts[0] === "completion") return completion(parts[1]);
  if (parts[0] === "profiles") parts.splice(0, 1, "config", "list");
  if (parts[0] === "leads" && parts[1] === "list") parts[1] = "search";
  const command = parts.slice(0, 2).join(" ");
  if (!Object.hasOwn(commands, command)) throw new UsageError("Unknown command.");
  const flags = commands[command];
  if (parts.length > 2) {
    const positional = command === "config use" || command === "config set" ? "profile" : command === "webhooks verify" ? "file" : flags.includes("id") ? "id" : null;
    if (!positional || v[positional] || parts.length > 3) throw new UsageError("Unexpected argument.");
    v[positional] = parts[2];
  }
  const list = command !== "config list" && / (list|search|deliveries)$/.test(command);
  const allowed = [...flags, "json", "no-color", "output", "profile", "base-url", "idempotency-key"];
  if (list) allowed.push("limit", "cursor", "all");
  for (const key of Object.keys(v)) if (!allowed.includes(key)) throw new UsageError("Unsupported option --" + key);
  function need(key) {
    if (!v[key]?.trim()) throw new UsageError("Supply --" + key);
    return v[key];
  }
  function csv(key) {
    const values = need(key).split(",").map(s => s.trim());
    if (values.some(x => !x)) throw new UsageError("Empty value in --" + key);
    return values;
  }
  if (command === "mcp config") return print(mcp(v.client, v.auth));
  if (command === "webhooks verify") {
    const signatureHeader = need("signature"), secret = need("secret");
    if (v.file && v.payload) throw new UsageError("Choose one payload file.");
    const path = v.file ?? v.payload;
    const payload = path && path !== "-" ? await readFile(path) : await buffer(process.stdin);
    const valid = await verifyWebhookSignature({ payload, signatureHeader, secret });
    if (!valid) process.exitCode = 1;
    return print({ valid });
  }
  const config = await load();
  const name = v.profile ?? env.BINDVO_PROFILE ?? config.active;
  if (!/^[\w.-]+$/.test(name) || name in Object.prototype) throw new UsageError("Invalid profile name.");
  const profile = config.profiles[name] ?? {};
  if (v["base-url"] !== undefined) checkedUrl(v["base-url"]);
  if (command === "config list") return print({
    active: config.active, profiles: Object.entries(config.profiles).map(([name, p]) =>
      ({ name, baseUrl: p.baseUrl, apiVersion: p.apiVersion, hasApiKey: !!p.apiKey })),
  });
  if (command === "config use") {
    if (!config.profiles[need("profile")]) throw new UsageError("Unknown profile.");
    config.active = name;
    await save(config);
    return print({ active: name });
  }
  if (["login", "logout", "config set"].includes(command)) {
    if (command === "logout") delete profile.apiKey;
    else {
      if (command === "config set") {
        if (v["base-url"]) profile.baseUrl = v["base-url"];
        if (v["api-version"]) profile.apiVersion = v["api-version"];
      }
      if (v["api-key"] !== undefined || command === "login" || !(v["base-url"] || v["api-version"])) {
        const key = v["api-key"]?.trim() ?? await readKey();
        if (!key || /\s/.test(key)) throw new UsageError("Provide an API key.");
        profile.apiKey = key;
      }
    }
    config.profiles[name] = profile;
    await save(config);
    return print({ profile: name, saved: command !== "logout" });
  }
  if (!config.profiles[name] && (v.profile || env.BINDVO_PROFILE)) throw new UsageError("Unknown profile.");
  const baseUrl = v["base-url"] ?? env.BINDVO_BASE_URL ?? profile.baseUrl;
  if (baseUrl !== undefined) checkedUrl(baseUrl);
  const api = new BindvoClient({ baseUrl, apiKey: env.BINDVO_API_KEY || profile.apiKey,
    apiVersion: env.BINDVO_API_VERSION || profile.apiVersion, maxRetries: 0 });
  const options = { idempotencyKey: v["idempotency-key"] };
  const id = flags.includes("id") ? need("id") : undefined;
  if (list) {
    const query = {};
    for (const key of [...flags, "limit", "cursor"]) {
      if (key === "id" || v[key] === undefined) continue;
      query[key.replaceAll("-", "_")] = key === "limit" ? positive(v[key], 1, 100) : key === "offset" ? positive(v[key], 0) : v[key];
    }
    const resource = api[parts[0] === "audit" ? "auditLogs" : parts[0]];
    const deliveries = command === "webhooks deliveries";
    if (!v.all) return print(await (deliveries ? api.webhooks.deliveries(id, query) : resource.list(query)));
    const items = deliveries ? api.webhooks.iterateDeliveries(id, query) : resource.iterate(query);
    const rows = [];
    for await (const row of items) rows.push(row);
    return print(rows);
  }
  const rotation = { overlapSeconds: v["overlap-seconds"] === undefined ? undefined : positive(v["overlap-seconds"], 0) };
  const hook = { url: v.url, events: v.events && csv("events"), description: v.description, status: v.status };
  switch (command) {
    case "health": return print(await api.health.get());
    case "whoami": {
      const { profile: { accountId, name, email }, requestId } = await api.profile.get();
      return print({ accountId, name, email, requestId });
    }
    case "keys create": return print(await api.keys.create({ name: need("name"), environment: v.environment,
      scopes: v.scopes && csv("scopes"), expiresAt: v["expires-at"],
      rateLimitPerMin: v["rate-limit-per-min"] && positive(v["rate-limit-per-min"]) }, options));
    case "keys rotate": return print(await api.keys.rotate(id, rotation, options));
    case "keys revoke": return print(await api.keys.revoke(id, options));
    case "webhooks create": return print(await api.webhooks.create({ ...hook, url: checkedUrl(need("url")) }, options));
    case "webhooks get": return print(await api.webhooks.get(id));
    case "webhooks update": return print(await api.webhooks.update(id, hook, options));
    case "webhooks delete": return print(await api.webhooks.delete(id, options));
    case "webhooks rotate-secret": return print(await api.webhooks.rotateSecret(id, rotation, options));
    case "webhooks test": return print(await api.webhooks.test(id, options));
    case "webhooks redeliver": return print(await api.webhooks.redeliver(id, need("delivery-id"), options));
    case "webhooks listen":
    case "listen": return listen(api, need("webhook-id"), checkedUrl(need("forward-to")), positive(v.interval ?? "5000", 1, 2147483647), v.once);
    case "network create": return print(await api.network.create({ counterpartyName: v.name || need("counterparty-name"),
      counterpartyEmail: v["counterparty-email"], connectionType: need("connection-type"), visibility: v.visibility }, options));
    case "network delete": return print(await api.network.delete(id, options));
    case "contracts create": return print(await api.contracts.create({ carrierSlug: need("carrier-slug"), tier: need("tier"),
      states: v.states && csv("states"), linesOfAuthority: v["lines-of-authority"] && csv("lines-of-authority") }, options));
    case "leads quote":
    case "leads purchase": {
      const leadIds = csv("lead-ids");
      if (command === "leads quote" || v["dry-run"]) return print(await api.leads.quotePacket({ leadIds }, options));
      const paymentMethod = need("payment-method");
      if (!["card", "ach"].includes(paymentMethod)) throw new UsageError("Choose card or ach.");
      if (!v.yes && !await confirm(leadIds, paymentMethod)) return print({ cancelled: true });
      return print(await api.leads.purchasePacket({ leadIds, paymentMethod, customerAuthorized: true }, options));
    }
  }
}

const exits = {
  ValidationError: 2, AuthenticationError: 3, PermissionError: 3, NotFoundError: 4,
  RateLimitError: 5, NetworkError: 5, ServiceUnavailableError: 5, ConflictError: 1,
};
main().catch(error => {
  const usage = error instanceof UsageError;
  const api = error instanceof BindvoError;
  process.exitCode = api ? exits[error.name] ?? 1 : usage ? 2 : 1;
  const detail = {
    code: api ? error.code : usage ? "usage_error" : "internal_error",
    message: api || usage ? error.message : "Command failed.",
    requestId: error.requestId ?? null,
    agentHint: error.agentHint ?? (usage ? "Run bindvo --help." : "Check the local configuration."),
  };
  console.error(format === "json" ? JSON.stringify({ error: detail }) :
    `${detail.code}: ${detail.message}\nRequest ID: ${detail.requestId ?? "unavailable"}\n${detail.agentHint}`);
});
