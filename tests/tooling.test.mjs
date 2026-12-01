import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import test from "node:test";
import { connectorPreview } from "../build/connector-preview-plugin.mjs";
import { safeAuthReturn } from "../lib/auth-return.ts";
import { connectorResponse } from "../lib/connector-errors.mts";

test("return navigation keeps destinations relative after URL normalization", () => {
  assert.equal(safeAuthReturn("/play?id=7#turn"), "/play?id=7#turn");
  assert.equal(safeAuthReturn("/foo/../callback/"), "/");
  assert.equal(safeAuthReturn("/foo/..//"), "/");
});

test("connector JSON responses preserve the public envelope on repeated calls", async () => {
  const result = { status: "success", result: { content: [], structuredContent: null } };
  for (let i = 0; i < 2; i++) {
    const response = connectorResponse({ ...result, unused: 1 });
    assert.deepEqual(await response.json(), result);
  }
  assert.equal(connectorResponse({ status: "success" }).status, 502);
});

test("connector preview handles RPC, quotas, oversized input and shutdown", { timeout: 15000 }, async (t) => {
  const project = await mkdtemp(path.join(tmpdir(), "ord-preview-test-"));
  const grants = path.join(project, "grants.json");
  await writeFile(grants, JSON.stringify([{ connectorId: "test", actionName: "read", readOnly: true }]));
  const session = spawn(process.execPath, [
    "scripts/connector-preview/connector-preview-session.mjs", project, grants,
    "--max-calls", "1", "--timeout-ms", "1200",
  ], { stdio: ["pipe", "pipe", "inherit"] });
  const exited = once(session, "exit");
  const stop = () => {
    if (session.stdin.writable) session.stdin.end('{"jsonrpc":"2.0","method":"stop"}\n');
  };
  t.after(async () => {
    stop();
    await exited;
    await rm(project, { recursive: true, force: true });
  });
  const driver = createInterface({ input: session.stdout });
  const ready = once(driver, "line");
  driver.on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method === "invoke") {
      session.stdin.write(JSON.stringify({
        jsonrpc: "2.0", id: message.id, result: { content: [], structuredContent: message.params.arguments },
      }) + "\n");
    }
  });
  assert.equal(JSON.parse((await ready)[0]).method, "ready");

  const routes = new Map();
  const server = createServer((req, res) => routes.get(req.url)(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const plugin = connectorPreview();
  const port = server.address().port;
  plugin.configResolved({ root: project });
  plugin.configureServer({
    config: { server: { port, host: "127.0.0.1" } },
    middlewares: { use: (route, handler) => routes.set(route, handler) },
  });
  const code = plugin.load.call({ environment: { name: "ssr" } }, plugin.resolveId("virtual:sites-connector-preview"));
  const { default: binding } = await import("data:text/javascript," + encodeURIComponent(code));
  assert.equal((await binding.getContext()).status, "success");
  assert.equal((await binding.invoke("test", "read", { value: "x".repeat(66000) })).status, "invalid_request");
  const call = await binding.invoke("test", "read", { value: "å" });
  assert.deepEqual(call.result.structuredContent, { value: "å" });
  assert.equal((await binding.invoke("test", "read", {})).status, "rate_limited");
  assert.equal((await binding.invoke("test", "missing", {})).status, "tool_not_allowed");
  stop();
  const [codeOnExit] = await exited;
  assert.equal(codeOnExit, 0);
  assert.equal((await binding.getContext()).status, "binding_unavailable");
  assert.deepEqual(await readdir(path.join(project, ".sites-runtime", "connector-preview")), []);
});
