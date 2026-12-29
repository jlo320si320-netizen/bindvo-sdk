import assert from "node:assert/strict";
import { BindvoClient } from "./dist/index.js";

const api = new BindvoClient({ baseUrl: "https://bindvo.com", maxRetries: 0 });
const health = await api.health.get();
assert.ok(["ok", "degraded"].includes(health.status));
const { carriers } = await api.carriers.list({ limit: 1 });
assert.ok(Array.isArray(carriers));
console.log("Public health and directory checks passed.");
