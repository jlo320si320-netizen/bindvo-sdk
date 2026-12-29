import { createHmac } from "node:crypto";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, stat, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const { version } = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));
const home = await mkdtemp(join(process.cwd(), ".cli-test-"));
let base, status = 200, last, fixture;
const history = [];
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  last = { url: req.url, auth: req.headers.authorization, method: req.method, headers: req.headers, body };
  history.push(last);
  res.writeHead(status, { "Content-Type": "application/json", "x-request-id": "trace" });
  res.end(JSON.stringify(status === 200 ? fixture?.(last) ?? { profile: { accountId: "abc", name: "A" }, ok: true } :
    { error: { code: "failure", message: "Request failed", agentHint: "Try again.", retryable: false } }));
});
before(async () => {
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  base = "http://127.0.0.1:" + server.address().port;
});
after(async () => {
  server.close();
  await rm(home, { recursive: true, force: true });
});

async function run(args, input = "", key = "", extra = {}) {
  const proc = spawn(process.execPath, ["bin/bindvo.mjs", ...args.split(" ")], {
    env: { HOME: home, BINDVO_API_KEY: key, BINDVO_BASE_URL: base, ...extra },
  });
  let stdout = "", stderr = "";
  proc.stdout.on("data", chunk => stdout += chunk);
  proc.stderr.on("data", chunk => stderr += chunk);
  proc.stdin.end(input);
  const code = await new Promise(resolve => proc.once("close", resolve));
  return { code, stdout, stderr, data: args.includes("--output") || args.startsWith("completion") ? stdout : JSON.parse(stdout || stderr) };
}

test("login from stdin writes private files and never prints credentials", async () => {
  const saved = await run("login", "bv_test_secret\n");
  assert.equal(saved.code, 0);
  assert.doesNotMatch(saved.stdout + saved.stderr, /secret/);
  const dir = join(home, ".config/bindvo");
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.equal((await stat(join(dir,"config.json"))).mode & 0o777, 0o600);
  assert.equal((await run("whoami")).data.accountId, "abc");
  assert.equal(last.auth, "Bearer bv_test_secret");
  await run("whoami", "", "override");
  assert.equal(last.auth, "Bearer override");
  assert.equal((await run("logout")).code, 0);
});

test("piped output defaults to JSON and filters reach the API", async () => {
  for (const [command,path] of [["health","health"],["carriers list --category Life","carriers?category=Life"],
    ["leads list --state NY --limit 2","leads?state=NY&limit=2"],["contracts list","contracts"],
    ["network list","portal/network"],["transactions list --json","portal/transactions"]]) {
    assert.equal((await run(command)).data.ok, true);
    assert.equal(last.url, "/api/v1/" + path);
  }
  assert.match((await run("--help")).data,/login/);
  assert.equal((await run("--version")).data,version);
});

test("client configurations provide the public URL", async () => {
  for (const client of ["claude", "cursor", "chatgpt"]) {
    const { data } = await run("mcp config --client " + client);
    assert.equal(data.url ?? data.mcpServers.bindvo.url, "https://bindvo.com/api/mcp");
  }
});

test("named profiles, private custom storage and environment precedence", async () => {
  const path = join(home, "custom", "config.json");
  const local = (args, env = {}) => run(args, "", "", { BINDVO_CONFIG_PATH: path, ...env });
  assert.equal((await local("config set ops --api-key secret --api-version 2026-12-01")).code, 0);
  assert.equal((await local("config use ops")).code, 0);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(join(home, "custom"))).mode & 0o777, 0o700);
  assert.doesNotMatch((await local("config list")).stdout, /secret/);
  assert.deepEqual((await local("profiles")).data, (await local("config list")).data);
  await local("health");
  assert.equal(last.auth, "Bearer secret");
  assert.equal(last.headers["bindvo-version"], "2026-12-01");
  await local("config set two --api-key different");
  await local("health", { BINDVO_PROFILE: "two", BINDVO_API_VERSION: "2026-12-28" });
  assert.equal(last.auth, "Bearer different");
  assert.equal(last.headers["bindvo-version"], "2026-12-28");
  await local("health --profile ops", { BINDVO_PROFILE: "two", BINDVO_API_KEY: "env" });
  assert.equal(last.auth, "Bearer env");
});

test("command routing, idempotency and argument validation", async () => {
  for (const [command, method, path] of [
    ["keys list","GET","keys"], ["keys create --name app --scopes leads:read","POST","keys"],
    ["keys rotate x","POST","keys/x/rotate"], ["keys revoke --id x","DELETE","keys/x"],
    ["webhooks list","GET","webhooks"], ["webhooks create --url https://example.org --events webhook.test","POST","webhooks"],
    ["webhooks get x","GET","webhooks/x"], ["webhooks update x --status disabled","PATCH","webhooks/x"],
    ["webhooks delete x","DELETE","webhooks/x"], ["webhooks rotate-secret x","POST","webhooks/x/rotate-secret"],
    ["webhooks test x","POST","webhooks/x/test"], ["webhooks deliveries x","GET","webhooks/x/deliveries"],
    ["webhooks redeliver x --delivery-id y","POST","webhooks/x/deliveries/y/redeliver"],
    ["network create --name desk --connection-type agency","POST","portal/network"],
    ["network delete x","DELETE","portal/network/x"], ["contracts create --carrier-slug life --tier direct_automated","POST","contracts"],
    ["audit list --cursor token","GET","audit-logs?cursor=token"], ["leads search --state NY","GET","leads?state=NY"],
  ]) {
    assert.equal((await run(command + " --idempotency-key custom-key")).code, 0, command);
    assert.equal(last.method, method);
    assert.equal(last.url, "/api/v1/" + path);
    if (method !== "GET") assert.equal(last.headers["idempotency-key"], "custom-key");
  }
  for (const args of ["keys revoke", "audit list --limit 101", "health --dry-run", "webhooks redeliver x", "leads purchase --yes"]) {
    assert.equal((await run(args)).code, 2, args);
  }
});

test("all pages, output styles, completion and bearer placeholders", async t => {
  t.after(() => { fixture = undefined; });
  fixture = ({url}) => url.includes("cursor=next") ? { keys: [2] } : { keys: [1], pagination: { next_cursor: "next" } };
  assert.deepEqual((await run("keys list --limit 1 --all")).data, [1,2]);
  assert.match((await run("keys list --output yaml")).stdout, /"keys":\n  - 1/);
  assert.match((await run("health --output table --no-color")).stdout, /keys/);
  for (const shell of ["bash","zsh","fish"]) assert.match((await run("completion " + shell)).stdout, /bindvo/);
  const config = await run("mcp config --client generic --auth bearer", "", "never-log-this");
  assert.match(config.data.headers.Authorization, /BINDVO_API_KEY/);
  assert.doesNotMatch(config.stdout, /never-log-this/);
});

test("quotes and dry runs only assemble packets, checkout requires consent", async () => {
  for (const command of ["quote", "purchase --dry-run --yes"]) {
    assert.equal((await run("leads " + command + " --lead-ids a,b")).code, 0);
    assert.equal(last.url, "/api/v1/portal/leads/packets");
    assert.deepEqual(JSON.parse(last.body), { action: "assemble", packetSize: 2, leadIds: ["a","b"] });
  }
  const args = "leads purchase --lead-ids a,b --payment-method ach";
  const before = history.length;
  assert.equal((await run(args, "n\n")).data.cancelled, true);
  assert.equal((await run(args)).data.cancelled, true);
  assert.equal(history.length, before);
  for (const [flags, input] of [["", "y\n"], [" --yes", ""]]) {
    assert.equal((await run(args + flags, input)).code, 0);
    assert.equal(last.url, "/api/v1/leads/orders");
    assert.deepEqual(JSON.parse(last.body), { leadIds: ["a","b"], paymentMethod: "ach", customerAuthorized: true });
  }
});

test("listen polls all pages, deduplicates and forwards only the payload and signature", async t => {
  t.after(() => { fixture = undefined; });
  const event = { id: "evt", type: "webhook.test" };
  const signatureHeader = "t=123,v1=original";
  fixture = ({url}) => ({ deliveries: [{ id: "d1", payload: event, signatureHeader }, { id: "pending" }],
    pagination: { next_cursor: url.includes("cursor=") ? null : "more" } });
  const result = await run("listen --webhook-id x --forward-to " + base + "/receive --once --interval 1", "", "private");
  assert.equal(result.data.forwarded, "d1");
  const forwards = history.filter(row => row.url === "/receive");
  assert.equal(forwards.length, 1);
  assert.equal(forwards[0].auth, undefined);
  assert.equal(forwards[0].headers["bindvo-signature"], signatureHeader);
  assert.equal(forwards[0].body, JSON.stringify(event));
  assert.equal((await run("webhooks listen --webhook-id x --forward-to " + base + "/receive --once")).code, 0);
});
test("registry requests require an explicit update opt-in", async () => {
  const mock = `globalThis.fetch = async url => {
    if (url !== "https://registry.npmjs.org/bindvo/latest") throw Error();
    process.stderr.write("registry");
    return Response.json({ version: "1.2.3" });
  };`;
  const env = { NODE_OPTIONS: "--import=data:text/javascript," + encodeURIComponent(mock) };
  const offline = await run("--version", "", "", env);
  assert.equal(offline.data, version);
  assert.equal(offline.stderr, "");
  for (const result of [await run("--version --check-update", "", "", env),
    await run("--version", "", "", { ...env, BINDVO_CHECK_UPDATES: "1" })]) {
    assert.equal(result.stderr, "registry");
    assert.equal(result.data.latest, "1.2.3");
  }
});

test("exit codes, structured stderr and no stacks", async () => {
  assert.equal((await run("bad")).code, 2);
  for (const [http,exit] of [[500,1],[401,3],[403,3],[422,2],[404,4],[409,1],[429,5],[503,5],[504,5]]) {
    status = http;
    const result = await run("health");
    assert.equal(result.code,exit);
    assert.equal(result.stdout,"");
    assert.equal(result.data.error.requestId,"trace");
    assert.equal(result.data.error.agentHint,"Try again.");
    assert.doesNotMatch(result.stderr,/stack/);
  }
  base = "http://127.0.0.1:1";
  assert.equal((await run("health")).code,5);
});


test("verify uses the exact file or standard input bytes without API access", async () => {
  const body = '{"agency":"é"}\n';
  const t = Math.floor(Date.now() / 1000);
  const mac = createHmac("sha256", "demo").update(t + "." + body).digest("hex");
  const cmd = "webhooks verify --secret demo --signature t=" + t + ",v1=" + mac;
  const file = join(home, "event.json");
  await writeFile(file, body);
  assert.deepEqual((await run(cmd + " --file " + file)).data, { valid: true });
  assert.equal((await run(cmd, body)).code, 0);
  assert.equal((await run(cmd, body.trim())).code, 1);
});
