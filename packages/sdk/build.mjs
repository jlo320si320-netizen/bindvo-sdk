import { readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";

// Keep relative references within the same module format, including declarations.
for (const file of readdirSync("dist/cjs", { recursive: true })) {
  if (!/\.(js|d\.ts)$/.test(file)) continue;
  const target = file.replace(/\.js$/, ".cjs").replace(/\.d\.ts$/, ".d.cts");
  writeFileSync("dist/" + target, readFileSync("dist/cjs/" + file, "utf8").replaceAll('.js"', '.cjs"'));
}
rmSync("dist/cjs", { recursive: true });
