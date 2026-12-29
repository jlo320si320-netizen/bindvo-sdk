import { endpoints } from "./generated/endpoints.js";
import { defaultVersion, type Operations, type Pagination, type Scope, type ErrorCode } from "./generated/types.js";
import { webCrypto } from "./webhooks.js";
export { endpoints };
export { partners } from "./generated/endpoints.js";
export * from "./generated/types.js";
export { verifyWebhookSignature, type SignatureOptions } from "./webhooks.js";

type Operation = keyof Operations;
type Body<K extends Operation> = Operations[K]["body"];
type Query<K extends Operation> = Operations[K]["query"];
type Result<K extends Operation> = Operations[K]["response"] & { requestId?: string };
export interface RequestOptions {
  signal?: AbortSignal;
  idempotencyKey?: string;
}
export type WriteOptions = RequestOptions;
export interface RequestInfo {
  method: string;
  path: string;
  attempt: number;
}
export interface ResponseInfo extends RequestInfo {
  status: number;
  requestId?: string;
}
export interface BindvoOptions {
  apiKey?: string;
  apiVersion?: string;
  baseUrl?: string;
  workspaceId?: string;
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  retryable?: (error: BindvoError) => boolean;
  onRequest?: (info: RequestInfo) => void;
  onResponse?: (info: ResponseInfo) => void;
  whiteLabel?: {
    baseUrl?: string;
    brandName?: string;
    hideBindvoBranding?: boolean;
    userAgentSuffix?: string;
  };
}

export interface Failure {
  code: ErrorCode | (string & {});
  type: string;
  message: string;
  requestId?: string;
  retryable: boolean;
  retryAfterSeconds?: number;
  agentHint: string;
  fieldErrors?: Record<string, string>;
  param?: string;
  requiredScope?: Scope;
  docUrl?: string;
}

export class BindvoError extends Error implements Failure {
  readonly status: number;
  readonly code: ErrorCode | (string & {});
  readonly type: string;
  readonly requestId?: string;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;
  readonly agentHint: string;
  readonly fieldErrors?: Record<string, string>;
  readonly param?: string;
  readonly requiredScope?: Scope;
  readonly docUrl?: string;

  constructor(status: number, failure: Failure) {
    super(failure.message);
    this.name = new.target.name;
    this.status = status;
    this.code = failure.code;
    this.type = failure.type;
    this.requestId = failure.requestId;
    this.retryable = failure.retryable;
    this.retryAfterSeconds = failure.retryAfterSeconds;
    this.agentHint = failure.agentHint;
    this.fieldErrors = failure.fieldErrors;
    this.param = failure.param;
    this.requiredScope = failure.requiredScope;
    this.docUrl = failure.docUrl;
  }

  toJSON() { return { ...this, message: this.message }; }
}
export class AuthenticationError extends BindvoError {}
export class PermissionError extends BindvoError {}
export class RateLimitError extends BindvoError {}
export class ValidationError extends BindvoError {}
export class NotFoundError extends BindvoError {}
export class ConflictError extends BindvoError {}
export class ServiceUnavailableError extends BindvoError {}
export class NetworkError extends BindvoError {}

const errorTypes: Record<number, typeof BindvoError> = {
  400: ValidationError, 401: AuthenticationError, 403: PermissionError, 404: NotFoundError,
  405: ValidationError, 409: ConflictError, 413: ValidationError, 415: ValidationError,
  422: ValidationError, 429: RateLimitError, 502: ServiceUnavailableError,
  503: ServiceUnavailableError, 504: ServiceUnavailableError,
};


const codeTypes: Record<ErrorCode, typeof BindvoError> = {
  invalid_request: ValidationError, invalid_api_version: ValidationError, validation_failed: ValidationError,
  authentication_required: AuthenticationError, invalid_api_key: AuthenticationError,
  permission_denied: PermissionError, insufficient_scope: PermissionError, not_enabled_for_plan: PermissionError,
  resource_not_found: NotFoundError, method_not_allowed: ValidationError, conflict: ConflictError,
  idempotency_key_reused: ConflictError, idempotency_key_in_use: ConflictError,
  payload_too_large: ValidationError, unsupported_media_type: ValidationError, rate_limited: RateLimitError,
  upstream_unavailable: ServiceUnavailableError, service_unavailable: ServiceUnavailableError,
  timeout: ServiceUnavailableError, internal_error: BindvoError,
};

function retryAfter(header: string | null) {
  if (!header) return;
  const seconds = /^\d+$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
}

type PageQuery = { cursor?: string; starting_after?: string };
export async function* paginate<T, Q extends PageQuery>(
  load: (query: Q) => Promise<{ items: readonly T[]; pagination?: Pagination }>,
  query: Q,
): AsyncGenerator<T> {
  const seen = new Set([query.cursor, query.starting_after]);
  for (;;) {
    const { items, pagination } = await load(query);
    yield* items;
    const cursor = pagination?.next_cursor;
    if (!cursor || pagination?.has_more === false) return;
    if (seen.has(cursor)) throw new Error("Repeated pagination cursor.");
    seen.add(cursor);
    query = { ...query, starting_after: undefined, cursor };
  }
}

function pause(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export class BindvoClient {
  private options: BindvoOptions;
  private base: string;

  constructor(options: BindvoOptions = {}) {
    if (!Number.isFinite(options.timeoutMs ?? 15000) || (options.timeoutMs ?? 15000) <= 0 || (options.timeoutMs ?? 15000) > 2147483647)
      throw new RangeError("Invalid timeout.");
    this.options = options;
    this.base = (options.whiteLabel?.baseUrl ?? options.baseUrl ?? "https://bindvo.com").replace(/\/+$/, "");
    if (!/^https?:$/.test(new URL(this.base).protocol)) throw new TypeError("Expected an HTTP(S) API base URL.");
    if (!Number.isSafeInteger(options.maxRetries ?? 2) || (options.maxRetries ?? 2) < 0) throw new RangeError("Invalid retry count.");
  }

  private failure(response: Response, data: Partial<Failure>) {
    const { status, headers } = response;
    const label = this.options.whiteLabel;
    const brand = (value: string) => label && label.hideBindvoBranding !== false
      ? value.replace(/hello@bindvo\.com/gi, "support").replace(/bindvo/gi, () => label.brandName ?? "Partner") : value;
    const ErrorType = data.code && Object.hasOwn(codeTypes, data.code)
      ? codeTypes[data.code as ErrorCode] : errorTypes[status] ?? BindvoError;
    return new ErrorType(status, {
      ...data,
      code: data.code ?? (status === 429 ? "rate_limited" : "http_error"),
      type: data.type ?? "api_error",
      message: brand(data.message ?? "API request failed."),
      agentHint: brand(data.agentHint ?? "Check the HTTP status and request ID."),
      requestId: data.requestId ?? headers.get("x-request-id") ?? undefined,
      retryable: data.retryable ?? (ErrorType === RateLimitError || ErrorType === ServiceUnavailableError ||
        data.code === "idempotency_key_in_use"),
      retryAfterSeconds: retryAfter(headers.get("retry-after")) ?? data.retryAfterSeconds,
      fieldErrors: data.fieldErrors && Object.fromEntries(Object.entries(data.fieldErrors).map(([k,v]) => [k,brand(v)])),
      docUrl: label ? undefined : data.docUrl,
    });
  }

  private async attempt<K extends Operation>(url: URL, init: RequestInit, signal: AbortSignal, info: RequestInfo): Promise<Result<K>> {
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    signal.throwIfAborted();
    signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 15000);
    let response, raw;
    try {
      const send = this.options.fetch ?? globalThis.fetch;
      response = await send(url, { ...init, signal: controller.signal, redirect: "error" });
      raw = await response.text();
    } catch {
      signal.throwIfAborted();
      const timeout = controller.signal.aborted;
      const ErrorType = timeout ? ServiceUnavailableError : NetworkError;
      throw new ErrorType(timeout ? 504 : 0, {
        code: timeout ? "timeout" : "network_error", type: "api_error", retryable: true,
        message: timeout ? "Request timed out." : "Unable to reach the API.",
        agentHint: "Check connectivity and retry with the same Idempotency-Key.",
      });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    signal.throwIfAborted();
    let body;
    try { body = raw ? JSON.parse(raw) : response.status === 204 || init.method === "HEAD" ? {} : null; }
    catch { body = null; }
    const requestId = response.headers.get("x-request-id") ?? body?.requestId ?? body?.error?.requestId;
    await this.options.onResponse?.({ ...info, status: response.status, requestId });
    if (!response.ok || !body) throw this.failure(response, {
      requestId, code: body?.errorCode, requiredScope: body?.requiredScope, fieldErrors: body?.fieldErrors, ...body?.error,
    });
    return { ...body, requestId };
  }

  async request<K extends Operation>(operation: K, input: {
    path?: Operations[K]["path"]; query?: Query<K>; body?: Body<K>;
  } = {}, options: RequestOptions = {}): Promise<Result<K>> {
    const { method, path } = endpoints[operation];
    const route = path.replace(/\{(\w+)\}/g, (_, key: string) => {
      const value = (input.path as Record<string, string>)?.[key];
      if (!value || value === "." || value === "..") throw new TypeError("Invalid path parameter " + key);
      return encodeURIComponent(value);
    });
    const url = new URL(this.base + route);
    for (const [key, value] of Object.entries(input.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const { apiKey, whiteLabel, workspaceId, maxRetries = 2, apiVersion = defaultVersion } = this.options;
    const headers = new Headers({ Accept: "application/json", "Bindvo-Version": apiVersion });
    const brand = whiteLabel && whiteLabel.hideBindvoBranding !== false ? whiteLabel.brandName ?? "Partner" : "Bindvo";
    headers.set("User-Agent", [brand, "SDK/1.0.0", whiteLabel?.userAgentSuffix].filter(Boolean).join(" "));
    if (apiKey) headers.set("Authorization", "Bearer " + apiKey);
    if (whiteLabel) headers.set("X-Bindvo-White-Label", "1");
    if (workspaceId) headers.set("X-Bindvo-Workspace-Id", workspaceId);
    if (input.body !== undefined) headers.set("Content-Type", "application/json");
    if (method !== "GET" && method !== "HEAD")
      headers.set("Idempotency-Key", options.idempotencyKey ?? (await webCrypto()).randomUUID());
    const init = { method, headers, body: JSON.stringify(input.body) };
    const controller = new AbortController();
    const signals = [this.options.signal, options.signal].filter((s): s is AbortSignal => !!s);
    const cancel = () => controller.abort(signals.find(s => s.aborted)?.reason);
    for (const signal of signals) signal.throwIfAborted();
    for (const signal of signals) signal.addEventListener("abort", cancel, { once: true });
    try {
      for (let attempt = 0; ; attempt++) {
        const info = { method, path, attempt };
        await this.options.onRequest?.({ ...info });
        try {
          return await this.attempt<K>(url, init, controller.signal, info);
        } catch (error) {
          if (!(error instanceof BindvoError) || !error.retryable || attempt >= maxRetries ||
              this.options.retryable?.(error) === false) throw error;
          const jitter = Math.random() * Math.min(10000, 250 * 2 ** attempt);
          const delay = Math.max(jitter, (error.retryAfterSeconds ?? 0) * 1000);
          if (delay > 2147483647) throw error;
          await pause(delay, controller.signal);
        }
      }
    } finally {
      for (const signal of signals) signal.removeEventListener("abort", cancel);
    }
  }

  private collection<K extends Operation, F extends keyof Result<K>>(operation: K, field: F) {
    type Item = NonNullable<Result<K>[F]> extends Array<infer T> ? T : never;
    const list = (query: Query<K> & PageQuery = {}, options?: RequestOptions) => this.request(operation, { query }, options);
    const iterate = (query: Query<K> & PageQuery = {}, options?: RequestOptions) =>
      paginate<Item, Query<K> & PageQuery>(async page => {
        const result = await list(page, options);
        return { items: result[field] as Item[], pagination: (result as { pagination?: Pagination }).pagination };
      }, query);
    return { list, iterate };
  }

  protected get<K extends Operation>(op: K) {
    return (options?: RequestOptions) => this.request(op, {}, options);
  }
  protected write<K extends Operation>(op: K) {
    return (body: Body<K>, options?: RequestOptions) => this.request(op, { body }, options);
  }

  readonly credentials = { get: this.get("getCredentialVerificationStatus"), verify: this.write("submitCredentials") };
  readonly health = { get: this.get("health"), head: this.get("healthHead") };
  readonly keys = {
    ...this.collection("listKeys", "keys"),
    create: this.write("createKey"),
    rotate: (id: string, body: Body<"rotateKey"> = {}, options?: RequestOptions) =>
      this.request("rotateKey", { path: { id }, body }, options),
    revoke: (id: string, options?: RequestOptions) => this.request("revokeKey", { path: { id } }, options),
  };
  readonly webhooks = {
    ...this.collection("listWebhooks", "webhooks"),
    create: this.write("createWebhook"),
    get: (id: string, options?: RequestOptions) => this.request("getWebhook", { path: { id } }, options),
    update: (id: string, body: Body<"updateWebhook">, options?: RequestOptions) =>
      this.request("updateWebhook", { path: { id }, body }, options),
    delete: (id: string, options?: RequestOptions) => this.request("deleteWebhook", { path: { id } }, options),
    rotateSecret: (id: string, body: Body<"rotateWebhookSecret"> = {}, options?: RequestOptions) =>
      this.request("rotateWebhookSecret", { path: { id }, body }, options),
    test: (id: string, options?: RequestOptions) => this.request("testWebhook", { path: { id } }, options),
    deliveries: (id: string, query: Query<"listDeliveries"> = {}, options?: RequestOptions) =>
      this.request("listDeliveries", { path: { id }, query }, options),
    iterateDeliveries: (id: string, query: Query<"listDeliveries"> = {}, options?: RequestOptions) =>
      paginate(async page => {
        const { deliveries, pagination } = await this.webhooks.deliveries(id, page, options);
        return { items: deliveries ?? [], pagination };
      }, query),
    redeliver: (id: string, deliveryId: string, options?: RequestOptions) =>
      this.request("redeliver", { path: { id, deliveryId } }, options),
  };
  readonly auditLogs = this.collection("listAuditLogs", "entries");
  readonly workspace = { get: this.get("getWorkspace"), update: this.write("updateWorkspace") };
  readonly network = {
    ...this.collection("listConnections", "connections"),
    create: this.write("createConnection"),
    update: this.write("updateConnection"),
    delete: (id: string, options?: RequestOptions) => this.request("deleteConnection", { path: { id } }, options),
  };
  readonly carriers = {
    ...this.collection("listCarriers", "carriers"),
    quote: (slug: string, body: Body<"requestCarrierQuote"> = {}, options?: RequestOptions) =>
      this.request("requestCarrierQuote", { path: { slug }, body }, options),
    contract: (slug: string, body: Body<"requestContractBySlug">, options?: RequestOptions) =>
      this.request("requestContractBySlug", { path: { slug }, body }, options),
  };
  readonly contracts = { ...this.collection("listContractRequests", "contractRequests"), create: this.write("createContractRequest") };
  readonly leads = {
    ...this.collection("listVerifiedLeads", "leads"),
    verify: this.write("verifyLeadCandidate"),
    intake: this.write("submitCoverageRequest"),
    orders: this.collection("listLeadOrders", "orders").list,
    iterateOrders: this.collection("listLeadOrders", "orders").iterate,
    createOrder: this.write("createLeadOrder"),
    disputes: this.collection("listLeadDisputes", "disputes").list,
    iterateDisputes: this.collection("listLeadDisputes", "disputes").iterate,
    createDispute: this.write("createLeadDispute"),
    quotePacket: ({ leadIds }: { leadIds: string[] }, options?: RequestOptions) =>
      this.request("managePackets", { body: { action: "assemble", packetSize: leadIds.length, leadIds } }, options),
    purchasePacket: this.write("createLeadOrder"),
  };
  readonly transactions = { ...this.collection("listTransactions", "transactions"), create: this.write("recordTransaction") };
  readonly ledger = this.collection("getFeeLedger", "ledgerEntries");
  readonly team = {
    ...this.collection("listMembers", "members"),
    add: this.write("addMember"), update: this.write("updateMember"),
    remove: (id: string, options?: RequestOptions) => this.request("removeMember", { query: { id } }, options),
  };
  readonly profile = { get: this.get("getProfile") };
  readonly whiteLabel = { get: this.get("whiteLabelStatus") };
}

// Compatibility entry point for existing integrations.
export class Bindvo extends BindvoClient {
  override readonly health = Object.assign(this.get("health"), { get: this.get("health"), head: this.get("healthHead") });
  whiteLabelStatus = this.whiteLabel.get;
  listCarriers = this.carriers.list;
  requestQuote = this.carriers.quote;
  verifyCredentials = this.write("submitCredentials");
  getCredentials = this.get("getCredentialVerificationStatus");
  getProfile = this.profile.get;
  createContract = this.contracts.create;
  createCarrierContract = this.carriers.contract;
  listContracts = this.contracts.list;
  getLedger = this.ledger.list;
  listLeads = this.leads.list;
  createLeadOrder = this.leads.createOrder;
  listLeadOrders = this.leads.orders;
  createLeadDispute = this.leads.createDispute;
  submitLeadIntake = this.leads.intake;
  verifyLead = this.leads.verify;
  getWorkspace = this.workspace.get;
  updateWorkspace = this.workspace.update;
  listNetwork = this.network.list;
  createConnection = this.network.create;
  updateConnection = this.network.update;
  deleteConnection = this.network.delete;
  listTeam = this.team.list;
  addMember = this.team.add;
  updateMember = this.team.update;
  removeMember = this.team.remove;
  listTransactions = this.transactions.list;
  createTransaction = this.transactions.create;
  listLeadPackets = (tier?: Query<"listPackets">["tier"]) => this.request("listPackets", { query: { tier } });
  createLeadPacket = this.write("managePackets");
  deleteLeadPacket = (id: string) => this.request("removeRule", { query: { id } });
  recover = (body: Body<"recoverPartnerAccount"> = {}, options?: RequestOptions) =>
    this.request("recoverPartnerAccount", { body }, options);
  getSession = this.get("getPartnerSession");
  createSession = this.write("startPartnerSession");
  deleteSession = this.get("endPartnerSession");
}
