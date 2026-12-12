import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const project = fileURLToPath(new URL("../", import.meta.url));
const cli = join(project, "node_modules/wrangler/bin/wrangler.js");
const env = { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" };
const exec = promisify(execFile);

export async function waitFor(check, description, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

export async function startWorker(t, { authenticated = false, importSql } = {}) {
  const scratch = join(project, ".wrangler");
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, "test-"));
  const config = JSON.parse(await readFile(join(project, "wrangler.jsonc"), "utf8"));
  config.main = join(project, config.main);
  config.d1_databases[0].migrations_dir = join(project, "migrations");
  delete config.build;
  if (authenticated) config.access = { dev: { aud: "bookmarklet-selector-test" } };

  const configPath = join(directory, "wrangler.json");
  const persist = join(directory, "d1");
  const localFlags = ["--config", configPath, "--local", "--persist-to", persist];
  const d1 = (...args) => exec(process.execPath, [cli, "d1", ...args, ...localFlags], { cwd: project, env });
  let worker;
  let exit;
  t.after(async () => {
    if (worker?.pid && worker.exitCode === null && worker.signalCode === null) worker.kill("SIGTERM");
    if (exit) await exit.catch(() => {});
    await rm(directory, { recursive: true, force: true });
  });

  await writeFile(configPath, JSON.stringify(config));
  await d1("migrations", "apply", "DB");
  if (importSql) {
    const importPath = join(directory, "import.sql");
    await writeFile(importPath, importSql);
    await d1("execute", "DB", "--file", importPath);
  }

  worker = spawn(process.execPath, [cli, "dev", ...localFlags, "--ip", "127.0.0.1", "--port", "0", "--inspector-port", "0"], {
    cwd: project, env, stdio: ["ignore", "pipe", "pipe"],
  });
  exit = once(worker, "exit");
  let output = "";
  worker.stdout.on("data", (data) => { output += data; });
  worker.stderr.on("data", (data) => { output += data; });

  const origin = await Promise.race([
    waitFor(() => /Ready on (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1], "local Wrangler"),
    exit.then(([code]) => { throw new Error(`Wrangler exited with ${code}.\n${output}`); }),
  ]);
  return {
    directory,
    origin,
    fetch: (path, init) => fetch(origin + path, init),
    async query(sql) {
      const { stdout } = await d1("execute", "DB", "--command", sql, "--json");
      return JSON.parse(stdout)[0].results;
    },
  };
}
