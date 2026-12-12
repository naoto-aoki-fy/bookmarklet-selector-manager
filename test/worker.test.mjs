import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { startWorker } from "./local-worker.mjs";

const collection = "/api/bookmarklets";
const input = {
  title: "An entry",
  match_js: "url => url.pathname === '/docs'",
  code_js: "function () { window.name = 'ran'; }",
};
const json = (method, value, headers) => ({
  method,
  body: JSON.stringify(value),
  headers: { "Content-Type": "application/json", ...headers },
});

test("Access gates the page, assets, API and unknown routes", async (t) => {
  const worker = await startWorker(t);
  const headers = {
    "Cf-Access-Authenticated-User-Email": "test@example.test",
    "Cf-Access-Jwt-Assertion": "invalid",
  };
  for (const path of ["/", "/admin.js", "/admin.css", collection, "/selector", "/unknown"]) {
    const response = await worker.fetch(path, { headers });
    assert.equal(response.status, 403, path);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal((await worker.fetch("/", { method: "HEAD" })).status, 403);
  assert.equal((await worker.fetch(collection, json("POST", input))).status, 403);
  assert.deepEqual(await worker.query("SELECT id FROM bookmarklets"), []);
});

test("Access-authenticated CRUD preserves imported data and appends entries atomically", async (t) => {
  const schema = await readFile(new URL("../migrations/0001_bookmarklets.sql", import.meta.url), "utf8");
  const exportQuery = await readFile(new URL("../scripts/export-bookmarklets.sql", import.meta.url), "utf8");
  const old = new DatabaseSync(":memory:");
  old.exec(schema);
  const created = "2000-01-01 00:00:00";
  const updated = "2001-02-03 04:05:06";
  const legacy = { id: 40, position: 7, title: "Old 'title'\n日本語", match_js: "url => true", code_js: "function () {\n  /* a\0b */\n}" };
  const insert = old.prepare("INSERT INTO bookmarklets VALUES (?, ?, ?, ?, ?, ?, ?)");
  insert.run(legacy.id, legacy.title, legacy.match_js, legacy.code_js, legacy.position, created, updated);
  insert.run(17, "First at position 7", input.match_js, input.code_js, 7, created, updated);
  const importSql = old.prepare(exportQuery).all().map((row) => Object.values(row)[0]).join("\n");
  old.close();

  const worker = await startWorker(t, { authenticated: true, importSql });
  for (const [path, type] of [["/", "text/html"], ["/admin.js", "text/javascript"], ["/admin.css", "text/css"]]) {
    const response = await worker.fetch(path);
    assert.equal(response.status, 200, path);
    assert.ok(response.headers.get("content-type").startsWith(type));
  }
  assert.equal((await worker.fetch("/selector")).status, 404);
  assert.equal((await worker.fetch("/api/selector")).status, 404);
  assert.deepEqual(await (await worker.fetch(`${collection}/40`)).json(), { item: legacy });
  assert.deepEqual(await worker.query("SELECT created_at, updated_at FROM bookmarklets WHERE id = 40"),
    [{ created_at: created, updated_at: updated }]);

  for (const value of [null, {}, { ...input, code_js: 42 }, { ...input, title: " " }]) {
    assert.equal((await worker.fetch(collection, json("POST", value))).status, 400);
  }
  const invalidJson = { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" };
  assert.equal((await worker.fetch(collection, invalidJson)).status, 400);
  assert.equal((await worker.fetch(collection, json("POST", input, { Origin: "https://other.example" }))).status, 403);
  assert.equal((await worker.fetch(`${collection}/40`, { method: "DELETE", headers: { Origin: "https://other.example" } })).status, 403);
  assert.equal((await worker.fetch(`${collection}/not-a-number`)).status, 404);

  const posts = await Promise.all([" First ", "Second", "Third"].map((title) =>
    worker.fetch(collection, json("POST", { ...input, title }, { Origin: worker.origin }))));
  const newIds = await Promise.all(posts.map(async (response) => {
    assert.equal(response.status, 201);
    const { id } = await response.json();
    assert.equal(response.headers.get("location"), `${collection}/${id}`);
    return id;
  }));
  const list = await (await worker.fetch(collection)).json();
  assert.deepEqual(list.items.map(({ id }) => id), [17, 40, ...newIds.toSorted((a, b) => a - b)]);
  assert.deepEqual(list.items.map(({ position }) => position), [7, 7, 8, 9, 10]);
  assert.ok(list.items.some(({ title }) => title === "First"));

  const itemPath = `${collection}/40`;
  assert.equal((await worker.fetch(itemPath, json("PUT", input))).status, 200);
  assert.deepEqual(await (await worker.fetch(itemPath)).json(), { item: { ...input, id: 40, position: 7 } });
  const [timestamps] = await worker.query("SELECT created_at, updated_at FROM bookmarklets WHERE id = 40");
  assert.equal(timestamps.created_at, created);
  assert.ok(timestamps.updated_at > updated);
  assert.equal((await worker.fetch(itemPath, { method: "DELETE" })).status, 200);
  assert.equal((await worker.fetch(itemPath)).status, 404);
  assert.equal((await worker.fetch(itemPath, json("PUT", input))).status, 404);
  assert.equal((await worker.fetch(itemPath, { method: "DELETE" })).status, 404);
});
