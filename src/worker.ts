import { Hono } from "hono";
import script from "../.build/client/admin.js.txt";
import styles from "../.build/client/admin.css.txt";
import index from "../frontend/index.html";
import type { Bookmarklet, BookmarkletInput } from "./bookmarklets.ts";

const app = new Hono<{ Bindings: { DB: D1Database } }>();
const fields = "id, title, match_js, code_js, position";

app.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  if (!c.executionCtx.access) {
    return c.json({ error: "Cloudflare Access authentication required." }, 403);
  }
  await next();
});

app.use("/api/*", async (c, next) => {
  const origin = c.req.header("Origin");
  if (origin && c.req.method !== "GET" && c.req.method !== "HEAD" &&
      origin !== new URL(c.req.url).origin) {
    return c.json({ error: "Cross-origin writes are forbidden." }, 403);
  }
  await next();
});

app.get("/", (c) => c.html(index));
app.get("/admin.js", (c) => c.body(script, 200, { "Content-Type": "text/javascript; charset=utf-8" }));
app.get("/admin.css", (c) => c.body(styles, 200, { "Content-Type": "text/css; charset=utf-8" }));

function bookmarkletId(parameter: string): number | null {
  const id = Number(parameter);
  return /^-?\d+$/.test(parameter) && Number.isSafeInteger(id) ? id : null;
}

async function readInput(request: Request): Promise<BookmarkletInput | null> {
  const contentType = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") return null;

  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null) return null;

  const { title, match_js, code_js } = body as Record<string, unknown>;
  if (typeof title !== "string" || typeof match_js !== "string" || typeof code_js !== "string") {
    return null;
  }

  const input = { title: title.trim(), match_js: match_js.trim(), code_js: code_js.trim() };
  return input.title && input.match_js && input.code_js ? input : null;
}

const invalidInput = { error: "Send a JSON object with a title, match function, and code function." };
const missing = { error: "Bookmarklet not found." };

app.get("/api/bookmarklets", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT ${fields} FROM bookmarklets ORDER BY position, id`,
  ).all<Bookmarklet>();
  return c.json({ items: results });
});

app.get("/api/bookmarklets/:id", async (c) => {
  const id = bookmarkletId(c.req.param("id"));
  if (id === null) return c.json(missing, 404);
  const item = await c.env.DB.prepare(`SELECT ${fields} FROM bookmarklets WHERE id = ?`)
    .bind(id).first<Bookmarklet>();
  return item ? c.json({ item }) : c.json(missing, 404);
});

app.post("/api/bookmarklets", async (c) => {
  const input = await readInput(c.req.raw);
  if (!input) return c.json(invalidInput, 400);

  const result = await c.env.DB.prepare(`
    INSERT INTO bookmarklets (title, match_js, code_js, position)
    VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM bookmarklets))
    RETURNING id
  `).bind(input.title, input.match_js, input.code_js).first<{ id: number }>();
  if (!result) throw new Error("D1 did not return a bookmarklet ID.");

  c.header("Location", `/api/bookmarklets/${result.id}`);
  return c.json(result, 201);
});

app.put("/api/bookmarklets/:id", async (c) => {
  const id = bookmarkletId(c.req.param("id"));
  if (id === null) return c.json(missing, 404);
  const input = await readInput(c.req.raw);
  if (!input) return c.json(invalidInput, 400);

  const { meta } = await c.env.DB.prepare(`
    UPDATE bookmarklets SET title = ?, match_js = ?, code_js = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).bind(input.title, input.match_js, input.code_js, id).run();
  return meta.changes ? c.json({ ok: true }) : c.json(missing, 404);
});

app.delete("/api/bookmarklets/:id", async (c) => {
  const id = bookmarkletId(c.req.param("id"));
  if (id === null) return c.json(missing, 404);
  const { meta } = await c.env.DB.prepare("DELETE FROM bookmarklets WHERE id = ?").bind(id).run();
  return meta.changes ? c.json({ ok: true }) : c.json(missing, 404);
});

app.notFound((c) => c.json({ error: "Not found." }, 404));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: "The request could not be completed." }, 500);
});

export default app;
