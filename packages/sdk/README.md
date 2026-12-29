# @bindvo/sdk

Typed Bindvo REST client for Node 18+ and Web Crypto runtimes. ESM and CommonJS builds include TypeScript declarations. No runtime dependencies.

## Local installation

Install with `npm i @bindvo/sdk`. To build locally from the public repository root with Node 24, run `npm install` and `npm pack --workspace @bindvo/sdk`. Install the resulting archive in your application with `npm install /path/to/bindvo-sdk-1.0.0.tgz`. The workspace also resolves the package after `npm run build --workspace @bindvo/sdk`.

## First request

```ts
import { BindvoClient, BindvoError } from "@bindvo/sdk";

const client = new BindvoClient({
  apiKey: process.env.BINDVO_API_KEY,
  apiVersion: "2026-12-28",
  timeoutMs: 15000,
  maxRetries: 2,
  onResponse: ({ status, requestId }) => console.log(status, requestId),
});

try {
  for await (const carrier of client.carriers.iterate({ category: "Life", limit: 25 })) {
    console.log(carrier.slug);
  }
} catch (error) {
  if (!(error instanceof BindvoError)) throw error;
  console.error(error.code, error.requestId, error.requiredScope);
}
```

CommonJS consumers can use `const { BindvoClient } = require("@bindvo/sdk")`. Keep bearer credentials on a trusted server. Supply `workspaceId` to select an authorized workspace, `baseUrl` for a trusted alternate origin or `fetch` for an injected transport. The default origin is https://bindvo.com. The default Bindvo-Version is 2026-12-28.

## Resources

| Resource | Methods |
| --- | --- |
| health | get, head |
| keys | list, iterate, create, rotate, revoke |
| webhooks | list, iterate, create, get, update, delete, rotateSecret, test, deliveries, iterateDeliveries, redeliver |
| auditLogs, ledger | list, iterate |
| workspace | get, update |
| credentials | get, verify |
| profile, whiteLabel | get |
| network | list, iterate, create, update, delete |
| carriers | list, iterate, quote, contract |
| contracts, transactions | list, iterate, create |
| team | list, iterate, add, update, remove |
| leads | list, iterate, verify, intake, orders, iterateOrders, createOrder, disputes, iterateDisputes, createDispute, quotePacket, purchasePacket |

Use `list({ limit, cursor })` for one page. The next token is `pagination.next_cursor`. Iterators preserve filters and fetch pages as needed. The exported `paginate(load, query)` accepts a loader returning `{ items, pagination }`. See [OpenAPI](https://bindvo.com/openapi.json) for parameters, scopes and schema names. Generated `Operations`, `Scope`, `ErrorCode`, `WebhookEventType` and `endpoints` describe the API. For additional operations use `client.request("getPartnerSession")` or pass `{ path, query, body }` as the second argument.

```ts
const { secret } = await client.keys.create({ name: "Reporting", scopes: ["audit:read"] });
// Persist the one-time secret in a secret manager.
const { entries } = await client.auditLogs.list({ limit: 10 });
const { retailTotalCents } = await client.leads.quotePacket({ leadIds });
// Only after confirming the total and receiving explicit authorization:
await client.leads.purchasePacket(
  { leadIds, paymentMethod: "ach", customerAuthorized: true },
  { idempotencyKey: savedOrderKey },
);
```

Packet previews use the portal assembly operation and require marketplace access and `leads:purchase`. Purchases create orders for checkout. A carrier quote can fail with a non-retryable 503 while direct integration is unavailable. Contracting is a separate action.

## Reliability and telemetry

The default two retries use exponential backoff with jitter and honor Retry-After seconds or dates. Network failures, timeouts, 429, 502, 503 and 504 are retryable unless the API says otherwise. Set `maxRetries: 0` to disable retries or supply `retryable: error => error.status !== 504` to narrow them. The 15-second timeout applies per attempt. Pass a client-wide `signal` or a final options object, for example `client.keys.list({}, { signal })`. Cancellation interrupts backoff too.

Each write receives one random Idempotency-Key across attempts. Save your own durable order key (8–128 letters, digits, underscores or hyphens) before purchase and reuse only for identical input. Reconcile uncertain writes before repeating them. A replay can omit one-time secrets.

`onRequest` and `onResponse` receive the method, route template and zero-based attempt. Responses include status and request ID. Hooks receive no bodies, credentials, path values or query strings. API failures extend `BindvoError` with status, type, code, retryable, requestId, agentHint, requiredScope, fieldErrors and retryAfterSeconds where available. A caller abort propagates its signal reason.

## Signed webhooks

```ts
import { verifyWebhookSignature } from "@bindvo/sdk";

const payload = await request.text();
const valid = await verifyWebhookSignature({
  payload, signatureHeader: request.headers.get("Bindvo-Signature"),
  secret, previousSecret, toleranceSeconds: 300,
});
if (!valid) return new Response(null, { status: 400 });
const event = JSON.parse(payload);
```

Use original bytes or text. Web Crypto verifies every HMAC-SHA256 signature against both secrets during overlap. Remove the previous secret after rotation. Deduplicate event IDs and acknowledge accepted events with 2xx. Use `client.webhooks.rotateSecret(id, { overlapSeconds: 300 })` to start rotation.

## White label

```ts
const partner = new BindvoClient({
  apiKey,
  whiteLabel: { baseUrl: "https://api.partner.example", brandName: "Northstar", hideBindvoBranding: true },
});
await partner.whiteLabel.get();
```

Use a trusted HTTPS proxy that forwards Authorization, Bindvo-Version, Idempotency-Key and X-Bindvo-White-Label. The SDK sends the white-label header on every request. Entitlement and the white_label scope are required. Displayed errors and the SDK User-Agent use the partner brand by default. Protocol names and successful API data remain unchanged.

## Development

Run `npm test` here for mocked tests. Run `npm run smoke` explicitly to contact public health and directory endpoints without credentials. From the repository root use `npm run sdk:generate` and `npm run sdk:check` when the OpenAPI contract changes.
