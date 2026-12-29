import assert from "node:assert/strict";
import { test } from "node:test";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { download, fetchDirectory, sync } from "./sync.mjs";
import { bumpVersion } from "./bump-version.mjs";

const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
const snapshots = ["openapi.json", "carriers.json", "packages/sdk/src/generated/types.ts",
  "packages/sdk/src/generated/endpoints.ts", "packages/python/src/bindvo/generated.py"];

function sandbox(t) {
  const root = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), "bindvo-"));
  t.after(() => {
    process.chdir(root);
    rmSync(temp, { recursive: true, force: true });
  });
  for (const file of ["scripts", "packages", "openapi.json", "carriers.json", "package-lock.json", "README.md"]) {
    cpSync(file, join(temp, file), { recursive: true, filter: path => !/(^|\/)(node_modules|dist|\.venv)$/.test(path) });
  }
  process.chdir(temp);
}

const page = carriers => ({ carriers, pagination: { has_more: false } });

test("reordered keys, reordered listings and private fields make no changes", async t => {
  sandbox(t);
  const before = snapshots.map(read);
  const spec = json("openapi.json");
  spec.paths = Object.fromEntries(Object.entries(spec.paths).reverse());
  const carriers = json("carriers.json").reverse().map(entry => ({ ...entry, feeModel: "omit" }));
  await sync(url => url.pathname === "/openapi.json" ? spec : page(carriers));
  assert.deepEqual(snapshots.map(read), before);
});

test("changed operations, directory and OpenAPI metadata regenerate both packages deterministically", async t => {
  sandbox(t);
  const spec = json("openapi.json");
  spec.paths["/api/v1/test"] = { get: { operationId: "testOperation", responses: { 200: { description: "OK" } } } };
  const carriers = json("carriers.json");
  carriers[0].name = "Updated product line";
  spec["x-partners"] = [{ ...carriers[0], slug: "fixture", internal: "omit" }];
  const get = url => url.pathname === "/openapi.json" ? spec : page(carriers);
  await sync(get);
  assert.doesNotMatch(read("openapi.json"), /"omit"/);
  for (const file of snapshots.slice(-2)) {
    assert.match(read(file), /testOperation/);
    assert.match(read(file), /Updated product line/);
    assert.match(read(file), /"fixture"/);
    assert.doesNotMatch(read(file), /"omit"/);
  }
  const before = snapshots.map(read);
  await sync(get);
  assert.deepEqual(snapshots.map(read), before);
});

test("carrier pagination follows encoded cursors and rejects loops and bad entries", async () => {
  const entries = json("carriers.json");
  const first = { carriers: entries.slice(0, 1), pagination: { has_more: true, next_cursor: "a&b" } };
  assert.deepEqual(await fetchDirectory(url => url.searchParams.get("cursor") === "a&b" ? page(entries.slice(1)) : first), entries);
  await assert.rejects(fetchDirectory(() => first), /cursor/);
  await assert.rejects(fetchDirectory(() => page([{}])), /Invalid/);
  await assert.rejects(fetchDirectory(() => page([])), /Empty/);
});

test("HTTP, JSON, schema and directory errors stop the sync", async t => {
  sandbox(t);
  const before = snapshots.map(read);
  const mock = t.mock.method(globalThis, "fetch", () => new Response("", { status: 503 }));
  await assert.rejects(sync(download), /HTTP 503/);
  mock.mock.mockImplementation(() => new Response("{"));
  await assert.rejects(sync(download), SyntaxError);
  const spec = json("openapi.json");
  await assert.rejects(sync(() => ({ ...spec, info: {} })));
  await assert.rejects(sync(url => url.pathname === "/openapi.json" ? spec : {}), /Invalid carrier page/);
  assert.deepEqual(snapshots.map(read), before);
});

test("patch bumps track both workspaces, lockfile, CLI, SDK and Python", t => {
  sandbox(t);
  const before = ["openapi.json", "packages/cli/CHANGELOG.md", "packages/sdk/CHANGELOG.md"].map(read);
  const old = json("packages/sdk/package.json").version;
  const expected = old.replace(/\d+$/, patch => String(Number(patch) + 1));
  assert.equal(bumpVersion(), expected);
  for (const path of ["packages/sdk", "packages/cli"]) {
    for (const pkg of [json(path + "/package.json"), json("package-lock.json").packages[path]]) {
      assert.equal(pkg.version, expected);
      if (path.endsWith("cli")) assert.equal(pkg.devDependencies["@bindvo/sdk"], expected);
    }
  }
  for (const file of ["packages/python/pyproject.toml", "packages/python/src/bindvo/__init__.py",
    "packages/sdk/src/index.ts", "packages/cli/cli.mjs", "README.md"]) assert.ok(read(file).includes(expected));
  assert.deepEqual(["openapi.json", "packages/cli/CHANGELOG.md", "packages/sdk/CHANGELOG.md"].map(read), before);
});
