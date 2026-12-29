import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

// Include the ESM runtime so the CLI archive installs independently of npm publication.
execFileSync(process.execPath, [process.env.npm_execpath, "run", "build", "--workspace", "@bindvo/sdk"], { stdio: "inherit" });
mkdirSync("dist/sdk/generated", { recursive: true });
for (const file of ["index.js", "webhooks.js", "generated/endpoints.js", "generated/types.js"]) {
  copyFileSync("../sdk/dist/" + file, "dist/sdk/" + file);
}
writeFileSync("dist/cli.mjs", readFileSync("cli.mjs", "utf8").replace('"@bindvo/sdk"', '"./sdk/index.js"'), { mode: 0o755 });
