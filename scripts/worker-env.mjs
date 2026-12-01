import { existsSync } from "node:fs";
import path from "node:path";
import { projectRoot } from "./sites-env.mjs";

// Wrangler normally looks beside dist/server/wrangler.json. Keep the project's
// optional secrets at the source root, outside the distributable build.
const args = process.argv.slice(2);
if (!args.some(arg => arg === "--env-file" || arg.startsWith("--env-file="))) {
  const index = args.findIndex(arg => arg === "--env" || arg === "-e");
  const environment = index < 0
    ? args.find(arg => arg.startsWith("--env="))?.slice(6)
    : args[index + 1];
  const base = path.join(projectRoot, ".dev.vars");
  const named = environment && /^[\w.-]+$/.test(environment) && base + "." + environment;
  const file = named && existsSync(named) ? named : base;
  if (existsSync(file)) process.argv.push("--env-file", file);
}
