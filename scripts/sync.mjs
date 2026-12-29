import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import SwaggerParser from "@apidevtools/swagger-parser";
import { canonical, directory } from "./directory.mjs";

export async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: "error" });
  if (!response.ok) throw new Error(`${url.pathname}: HTTP ${response.status}`);
  return response.json();
}

export async function fetchDirectory(get = download) {
  const entries = [];
  const seen = new Set();
  const url = new URL("https://bindvo.com/api/v1/carriers");
  while (true) {
    const { carriers, pagination } = await get(url);
    if (!Array.isArray(carriers) || typeof pagination?.has_more !== "boolean") {
      throw new Error("Invalid carrier page");
    }
    entries.push(...carriers);
    if (!pagination.has_more) return directory(entries);
    const cursor = pagination.next_cursor;
    if (typeof cursor !== "string" || !cursor.trim() || seen.has(cursor)) {
      throw new Error("Missing or repeated carrier cursor");
    }
    seen.add(cursor);
    url.searchParams.set("cursor", cursor);
  }
}

export async function sync(get = download) {
  const spec = canonical(await get(new URL("https://bindvo.com/openapi.json")));
  if (!spec?.openapi || !spec.components?.schemas || !Object.keys(spec.paths ?? {}).length) {
    throw new Error("Incomplete OpenAPI spec");
  }
  await SwaggerParser.validate(structuredClone(spec), { resolve: { external: false } });
  // Apply the same public field whitelist to directory extensions in the snapshot.
  for (const key of ["x-partners", "x-carriers"]) {
    if (Array.isArray(spec[key]) && spec[key].length) spec[key] = directory(spec[key]);
  }
  const carriers = await fetchDirectory(get);
  directory(carriers, spec["x-partners"] ?? [], spec["x-carriers"] ?? []);
  for (const [path, value] of [["openapi.json", spec], ["carriers.json", carriers]]) {
    const before = canonical(JSON.parse(readFileSync(path, "utf8")));
    if (JSON.stringify(before) !== JSON.stringify(canonical(value))) {
      writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
    }
  }
  execFileSync(process.execPath, ["scripts/generate-sdk.mjs"], { stdio: "inherit" });
}

if (import.meta.main) await sync();
