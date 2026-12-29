import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Bindvo, AuthenticationError, PermissionError, RateLimitError, ServiceUnavailableError,
  ValidationError, ConflictError, NotFoundError, NetworkError } from "./dist/index.js";

test("ESM and CommonJS clients expose the same methods", () => {
  const sdk = createRequire(import.meta.url)("./dist/index.cjs");
  assert.deepEqual(Object.getOwnPropertyNames(sdk.Bindvo.prototype), Object.getOwnPropertyNames(Bindvo.prototype));
});

test("retryable writes preserve input, authorization and one generated key", async () => {
  const attempts = [];
  const api = new Bindvo({ apiKey: "token", fetch: async (url, init) => {
    attempts.push([url.href, init.body, init.headers.get("authorization"), init.headers.get("idempotency-key")]);
    if (attempts.length === 1) throw new TypeError("offline");
    if (attempts.length === 2) return Response.json({}, { status: 429, headers: { "retry-after": "0" } });
    return Response.json({ replayed: true }, { headers: { "x-request-id": "id" } });
  }});
  const body = { leadIds: ["first"], paymentMethod: "ach", customerAuthorized: true };
  assert.equal((await api.createLeadOrder(body)).requestId, "id");
  assert.equal(attempts.length, 3);
  assert.ok(attempts[0][3]);
  for (const attempt of attempts) assert.deepEqual(attempt, ["https://bindvo.com/api/v1/leads/orders", JSON.stringify(body), "Bearer token", attempts[0][3]]);
  await api.createLeadOrder(body, { idempotencyKey: "manual-key" });
  assert.equal(attempts[3][3], "manual-key");
});

test("non-retryable quote errors are typed and serializable", async () => {
  let count = 0;
  const api = new Bindvo({ fetch: async () => {
    count++;
    return Response.json({ error: { code: "upstream_unavailable", message: "No quote", retryable: false, agentHint: "Do not retry." } }, { status: 503 });
  }});
  await assert.rejects(api.requestQuote("life-desk"), error => {
    assert.ok(error instanceof ServiceUnavailableError);
    assert.equal(error.code, "upstream_unavailable");
    assert.equal(JSON.parse(JSON.stringify(error)).message, "No quote");
    return true;
  });
  assert.equal(count, 1);
});

test("white-label requests enforce the gate through the partner host and rebrand failures", async () => {
  const api = new Bindvo({ whiteLabel: { brandName: "Acme", hideBindvoBranding: true, baseUrl: "https://api.partner.com/" },
    fetch: async (url, { headers }) => {
      assert.equal(url.href, "https://api.partner.com/api/v1/carriers?category=Life");
      assert.match(headers.get("user-agent"), /^Acme/);
      assert.equal(headers.get("X-Bindvo-White-Label"), "1");
      return Response.json({ error: { code: "not_enabled_for_plan", message: "Bindvo unavailable", agentHint: "Contact hello@bindvo.com." } }, { status: 403 });
    } });
  await assert.rejects(api.listCarriers({ category: "Life" }), e => e instanceof PermissionError &&
    e.message === "Acme unavailable" && e.agentHint.includes("support"));
});

test("HTTP errors map to subclasses and retain rate limit and request metadata", async () => {
  for (const [status, cls] of [[401, AuthenticationError],[403,PermissionError],[422,ValidationError],[404,NotFoundError],
    [409,ConflictError],[429,RateLimitError],[502,ServiceUnavailableError]]) {
    const api = new Bindvo({ maxRetries: 0, fetch: async () => Response.json({ error: { fieldErrors: { id: "Invalid" } } },
      { status, headers: { "retry-after": "4", "x-request-id": "trace" } }) });
    await assert.rejects(api.health(), e => e instanceof cls && e.retryAfterSeconds === 4 && e.requestId === "trace" && e.fieldErrors.id === "Invalid");
  }
});

test("per-attempt aborts are distinct from network failures", async () => {
  const api = new Bindvo({ timeoutMs: 5, maxRetries: 0, fetch: (_, { signal }) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))) });
  await assert.rejects(api.health(), e => e instanceof ServiceUnavailableError && e.code === "timeout");
  await assert.rejects(new Bindvo({ maxRetries: 0, fetch: async () => { throw new Error(); } }).health(), NetworkError);
});

import { BindvoClient, BindvoError, endpoints, verifyWebhookSignature } from "./dist/index.js";
import { createHmac } from "node:crypto";

test("each paged resource preserves filters and advances the server cursor", async () => {
  for (const [resource, path, field] of [
    ["keys","keys","keys"], ["webhooks","webhooks","webhooks"], ["auditLogs","audit-logs","entries"],
    ["network","portal/network","connections"], ["carriers","carriers","carriers"],
    ["contracts","contracts","contractRequests"], ["leads","leads","leads"],
    ["transactions","portal/transactions","transactions"], ["ledger","ledger","ledgerEntries"],
    ["team","portal/team","members"],
  ]) {
    const calls = [];
    const api = new BindvoClient({ fetch: async url => {
      calls.push(url.pathname + url.search);
      const more = calls.length === 1;
      return Response.json({ [field]: [calls.length], pagination: { has_more: more, next_cursor: more ? "a+b" : null } });
    } });
    assert.deepEqual(await Array.fromAsync(api[resource].iterate({ limit: 1, sort: "asc" })), [1, 2]);
    const first = "/api/v1/" + path + "?limit=1&sort=asc";
    assert.deepEqual(calls, [first, first + "&cursor=a%2Bb"]);
  }
});

test("resource methods use the documented HTTP verbs, paths, idempotency and packet bodies", async () => {
  let actual;
  const api = new BindvoClient({ maxRetries: 0, fetch: async (url, init) => {
    actual = [init.method, url.pathname.slice(8), init.headers, JSON.parse(init.body ?? "null")];
    return Response.json({});
  } });
  const packet = { leadIds: ["lead"] };
  const order = { ...packet, paymentMethod: "ach", customerAuthorized: true };
  const ids = new Set();
  for (const [method, path, invoke, body] of [
    ["GET","health",api.health.get], ["GET","portal/workspace",api.workspace.get],
    ["GET","profile",api.profile.get], ["GET","white-label",api.whiteLabel.get],
    ["POST","keys",() => api.keys.create({ name: "key" })],
    ["POST","keys/x/rotate",() => api.keys.rotate("x")], ["DELETE","keys/x",() => api.keys.revoke("x")],
    ["POST","webhooks",() => api.webhooks.create({})], ["GET","webhooks/a%2Fb",() => api.webhooks.get("a/b")],
    ["PATCH","webhooks/x",() => api.webhooks.update("x", {})], ["DELETE","webhooks/x",() => api.webhooks.delete("x")],
    ["POST","webhooks/x/rotate-secret",() => api.webhooks.rotateSecret("x")],
    ["POST","webhooks/x/test",() => api.webhooks.test("x")],
    ["GET","webhooks/x/deliveries",() => api.webhooks.deliveries("x")],
    ["POST","webhooks/x/deliveries/y/redeliver",() => api.webhooks.redeliver("x", "y")],
    ["POST","portal/network",() => api.network.create({})], ["PATCH","portal/network",() => api.network.update({ id: "x" })],
    ["DELETE","portal/network/x",() => api.network.delete("x")], ["POST","contracts",() => api.contracts.create({})],
    ["POST","carriers/life/quote",() => api.carriers.quote("life")], ["POST","carriers/life/contract",() => api.carriers.contract("life", {})],
    ["POST","leads/verify",() => api.leads.verify({})], ["POST","leads/intake",() => api.leads.intake({})],
    ["GET","leads/orders",api.leads.orders], ["GET","leads/disputes",api.leads.disputes],
    ["POST","leads/disputes",() => api.leads.createDispute({})], ["POST","leads/orders",() => api.leads.createOrder(order),order],
    ["POST","portal/leads/packets",() => api.leads.quotePacket(packet),{ ...packet, action: "assemble", packetSize: 1 }],
    ["POST","leads/orders",() => api.leads.purchasePacket(order),order],
  ]) {
    await invoke();
    assert.deepEqual(actual.slice(0,2), [method, path]);
    assert.equal(actual[2].get("Bindvo-Version"), "2026-12-28");
    const key = actual[2].get("Idempotency-Key");
    if (method === "GET") assert.equal(key, null);
    else {
      assert.match(key, /^[a-f0-9-]{36}$/);
      assert.ok(!ids.has(key));
      ids.add(key);
    }
    if (body) assert.deepEqual(actual[3], body);
  }
  assert.equal(endpoints.listKeys.scope, "keys:manage");
});

test("version pinning, scope errors and sanitized telemetry", async () => {
  const log = [];
  const api = new BindvoClient({ apiKey: "private", apiVersion: "2026-12-01", whiteLabel: {},
    onRequest: info => log.push(info), onResponse: info => log.push(info),
    fetch: async (_, { headers }) => {
      assert.equal(headers.get("bindvo-version"), "2026-12-01");
      assert.doesNotMatch(headers.get("user-agent"), /bindvo/i);
      return Response.json({ error: { message: "Bindvo key", code: "insufficient_scope", requiredScope: "keys:manage" } },
        { status: 403, headers: { "x-request-id": "trace" } });
    } });
  await assert.rejects(api.keys.rotate("private", { overlapSeconds: 2 }), e =>
    e instanceof BindvoError && e.requiredScope === "keys:manage" && !/bindvo/i.test(e.message));
  assert.equal(log.length, 2);
  assert.equal(log[1].requestId, "trace");
  assert.doesNotMatch(JSON.stringify(log), /private|overlap|Authorization/i);
});

test("retries throttling and outages with both Retry-After formats", async t => {
  const now = Date.UTC(2026, 11, 28);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const calls = [];
  const api = new BindvoClient({ maxRetries: 3, fetch: async () => {
    calls.push(Date.now() - now);
    return Response.json({}, { status: [429,503,504,200][calls.length - 1],
      headers: { "Retry-After": calls.length === 2 ? new Date(now + 4000).toUTCString() : "2" } });
  } });
  const done = api.health.get();
  for (let i = 1; i <= 3; i++) {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, i);
    t.mock.timers.tick(2000);
  }
  await done;
  assert.deepEqual(calls, [0,2000,4000,6000]);
  let attempts = 0;
  const stop = new BindvoClient({ retryable: () => false, fetch: async () => { attempts++; throw new TypeError(); } });
  await assert.rejects(stop.health.get(), NetworkError);
  assert.equal(attempts, 1);
});

test("per-request and client signals stop fetch and retry delays", async () => {
  const controller = new AbortController();
  const api = new BindvoClient({ signal: controller.signal, fetch: async (_, { signal }) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))) });
  const local = new AbortController();
  const first = api.health.get({ signal: local.signal });
  await new Promise(resolve => setImmediate(resolve));
  local.abort();
  await assert.rejects(first, { name: "AbortError" });
  controller.abort();
  await assert.rejects(api.health.get(), { name: "AbortError" });
  const retry = new AbortController();
  const busy = new BindvoClient({ fetch: async () => Response.json({}, { status: 429, headers: { "Retry-After": "60" } }) });
  const pending = busy.health.get({ signal: retry.signal });
  await new Promise(resolve => setImmediate(resolve));
  retry.abort();
  await assert.rejects(pending, { name: "AbortError" });
});

test("Web Crypto authenticates exact bytes, both rotation signatures and timestamp bounds", async () => {
  const payload = '{"id":"é"}';
  const now = Math.floor(Date.now() / 1000);
  const mac = (key, time = now) => createHmac("sha256", key).update(time + "." + payload).digest("hex");
  const input = { payload, secret: "current", signatureHeader: "t=" + now + ",v1=" + mac("current") };
  assert.ok(await verifyWebhookSignature(input));
  assert.ok(await verifyWebhookSignature({ ...input, payload: new TextEncoder().encode(payload) }));
  assert.equal(await verifyWebhookSignature({ ...input, payload: payload + " " }), false);
  const old = "t=" + now + ",v1=" + mac("old");
  assert.ok(await verifyWebhookSignature({ ...input, signatureHeader: old, previousSecret: "old" }));
  assert.ok(await verifyWebhookSignature({ ...input, signatureHeader: old + ",v1=" + mac("current") }));
  for (const signatureHeader of [null, "t=1,v1=bad", old, "t=" + (now-301) + ",v1=" + mac("current",now-301)]) {
    assert.equal(await verifyWebhookSignature({ ...input, signatureHeader }), false);
  }
});

test("catalog codes override generic status and preserve metadata", async () => {
  for (const [code, Type] of [["insufficient_scope", PermissionError], ["invalid_api_key", AuthenticationError],
    ["idempotency_key_in_use", ConflictError], ["invalid_api_version", ValidationError],
    ["resource_not_found", NotFoundError], ["rate_limited", RateLimitError], ["timeout", ServiceUnavailableError]]) {
    const api = new BindvoClient({ maxRetries: 0, fetch: async () =>
      Response.json({ error: { code, requestId: "trace" } }, { status: 500 }) });
    await assert.rejects(api.credentials.get(), e => e instanceof Type && e.status === 500 && e.requestId === "trace");
  }
});

test("nested collections iterate through cursor pages with the default version", async () => {
  const api = new BindvoClient({ fetch: async (url, init) => {
    assert.equal(init.headers.get("Bindvo-Version"), "2026-12-28");
    const more = !url.searchParams.has("cursor");
    return Response.json({ [url.pathname.split("/").pop()]: [more], pagination: { next_cursor: "next", has_more: more } });
  } });
  for (const pages of [api.leads.iterateOrders(), api.leads.iterateDisputes(), api.webhooks.iterateDeliveries("x")])
    assert.deepEqual(await Array.fromAsync(pages), [true, false]);
});

test("public insurance directory exposes only listing fields", async () => {
  const { partners } = await import("./dist/index.js");
  assert.ok(partners.length);
  for (const entry of partners) assert.deepEqual(Object.keys(entry), ["slug", "name", "category"]);
});
