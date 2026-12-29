import { readFileSync, writeFileSync } from "node:fs";

export function bumpVersion() {
  const read = path => readFileSync(path, "utf8");
  const sdk = JSON.parse(read("packages/sdk/package.json"));
  const cli = JSON.parse(read("packages/cli/package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  const old = sdk.version;
  if (!/^\d+\.\d+\.\d+$/.test(old)) throw new Error("Expected a stable SDK version");
  const next = old.replace(/\d+$/, patch => String(Number(patch) + 1));
  for (const pkg of [sdk, cli, lock.packages["packages/sdk"], lock.packages["packages/cli"]]) {
    if (pkg.version !== old) throw new Error("Package version mismatch");
    pkg.version = next;
    if (pkg.name === "bindvo") {
      if (pkg.devDependencies["@bindvo/sdk"] !== old) throw new Error("CLI dependency mismatch");
      pkg.devDependencies["@bindvo/sdk"] = next;
    }
  }

  const files = new Map();
  for (const [path, pkg] of [["packages/sdk/package.json", sdk], ["packages/cli/package.json", cli], ["package-lock.json", lock]]) {
    files.set(path, JSON.stringify(pkg, null, 2) + "\n");
  }
  for (const [path, marker] of [
    ["packages/python/pyproject.toml", `version = "${old}"`],
    ["packages/python/src/bindvo/__init__.py", `__version__ = "${old}"`],
    ["packages/sdk/src/index.ts", `SDK/${old}`],
    ["packages/cli/cli.mjs", `const version = "${old}"`],
    ["packages/cli/README.md", `bindvo-${old}.tgz`],
    ["packages/sdk/README.md", `bindvo-sdk-${old}.tgz`],
  ]) {
    const content = read(path);
    if (!content.includes(marker)) throw new Error("Version mismatch in " + path);
    files.set(path, content.replaceAll(marker, marker.replace(old, next)));
  }
  const readme = read("README.md").split("\n").map(line => {
    if (!line.includes("/releases/download/")) return line;
    return line.replace("/download/v", "/download/py-v").replaceAll(old, next);
  });
  files.set("README.md", readme.join("\n"));
  for (const [path, content] of files) writeFileSync(path, content);
  return next;
}

if (import.meta.main) console.log(bumpVersion());
