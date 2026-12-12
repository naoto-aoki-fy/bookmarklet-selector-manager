import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { startWorker, waitFor } from "./local-worker.mjs";

async function launchChrome(t, profile) {
  const chrome = spawn(process.env.CHROME_BIN ?? "google-chrome", [
    "--headless",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const exit = once(chrome, "exit");
  let socket;
  t.after(async () => {
    socket?.close();
    if (chrome.pid && chrome.exitCode === null && chrome.signalCode === null) chrome.kill("SIGTERM");
    await exit.catch(() => {});
  });

  let output = "";
  chrome.stderr.on("data", (data) => { output += data; });
  const port = await Promise.race([
    waitFor(() => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(output)?.[1], "Chrome"),
    exit.then(() => { throw new Error(`Chrome exited.\n${output}`); }),
  ]);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find(({ type }) => type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  let id = 0;
  const pending = new Map();
  const events = [];
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id === undefined) {
      events.push(message);
      return;
    }
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  });

  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  await send("Runtime.enable");
  await send("Network.enable");
  return { send, evaluate, events };
}

test("admin CRUD, clipboard, and standalone selector in Chrome", { timeout: 60000 }, async (t) => {
  const worker = await startWorker(t, { authenticated: true });
  const chrome = await launchChrome(t, join(worker.directory, "chrome"));
  const { send, evaluate } = chrome;
  const waitForPage = (expression, description) => waitFor(() => evaluate(expression), description);
  const status = (text) => waitForPage(`document.querySelector("#status")?.textContent.startsWith(${JSON.stringify(text)})`, text);
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const type = (text) => send("Input.insertText", { text });

  async function checkColorSchemes(element, light, dark) {
    for (const [value, expected] of [["light", light], ["dark", dark]]) {
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
      assert.equal(await evaluate(`getComputedStyle(${element}).backgroundColor`), expected);
    }
  }

  async function key(value, code, keyCode, modifiers = 0) {
    const params = { key: value, code, windowsVirtualKeyCode: keyCode, modifiers };
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...params });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
  }

  async function fill(selector, text) {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await key("a", "KeyA", 65, 2);
    await type(text);
  }

  async function create({ title, match, code }) {
    await click("#new");
    await fill("#title", title);
    await fill("#match-editor", match);
    await fill("#code-editor", code);
    await click("#save");
    await status("Created entry");
    assert.equal(await evaluate('document.querySelector("#status").hasAttribute("data-error")'), false);
  }

  async function edit(title) {
    await evaluate(`[...document.querySelectorAll("#entries button")]
      .find((button) => button.getAttribute("aria-label") === ${JSON.stringify(`Edit ${title}`)}).click()`);
    assert.equal(await evaluate('document.querySelector("#title").value'), title);
  }

  await send("Browser.grantPermissions", {
    origin: worker.origin,
    permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
  });
  await send("Page.navigate", { url: worker.origin });
  await status("Loaded.");
  await checkColorSchemes("document.documentElement", "rgb(250, 250, 250)", "rgb(20, 24, 28)");
  assert.equal(await evaluate('document.querySelector("textarea#match-editor").value'), "function (url) {\n  return true;\n}");
  assert.equal(await evaluate('document.querySelector("textarea#code-editor").value'), "function () {\n  alert('hello');\n}");
  assert.equal(await evaluate('document.querySelector("#delete").disabled'), true);

  const specialty = "Chrome <em>日本語 # %23</em>";
  await create({ title: "Global", match: "() => true", code: 'function () { window.name = "global"; }' });
  await create({
    title: specialty,
    match: "function (url) {\n  return url.hostname === '127.0.0.1' && url.hash === '#ready';\n}",
    code: 'function () { window.name = "old"; }',
  });
  await create({ title: "Unmatched", match: "() => false", code: "() => {}" });
  await create({ title: "Delete me", match: "() => true", code: "() => {}" });
  assert.equal(await evaluate('document.querySelector("#entries em")'), null);

  await edit(specialty);
  assert.equal(await evaluate('document.querySelector("#code-editor").value'), 'function () { window.name = "old"; }');
  const result = "updated # %23 日本語";
  await fill("#code-editor", `function () { this.name = ${JSON.stringify(result)}; }`);
  await click("#save");
  await status("Updated entry.");

  await edit("Delete me");
  await evaluate("window.confirm = () => true");
  await click("#delete");
  await status("Deleted entry.");
  assert.equal(await evaluate('document.querySelectorAll("#entries .entry").length'), 3);

  await click("#regenerate");
  await status("Regenerated bookmarklet URL.");
  await click("#copy");
  await status("Copied URL to clipboard.");
  const copied = await evaluate("navigator.clipboard.readText()");
  assert.ok(copied.startsWith("javascript:"));
  assert.equal(copied, await evaluate('document.querySelector("#bookmarklet-url").value'));

  const fixture = createServer((_request, response) => {
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "connect-src 'none'",
    });
    response.end('<!doctype html><title>Standalone fixture</title><link rel="icon" href="data:,"><h1>Fixture page</h1>');
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  t.after(() => new Promise((resolve) => fixture.close(resolve)));
  await send("Page.navigate", { url: `http://127.0.0.1:${fixture.address().port}/test#ready` });
  await waitForPage('document.title === "Standalone fixture"', "the separate fixture page");

  const eventStart = chrome.events.length;
  const overlay = 'document.querySelector("#bookmarklet-selector")';
  const shadow = `${overlay}.shadowRoot`;
  const labels = () => evaluate(`[...${shadow}.querySelectorAll('[role="option"]')].map(node => node.textContent)`);
  const invoke = () => evaluate(`void (location.href = ${JSON.stringify(copied)})`);

  await invoke();
  await waitForPage(overlay + " !== null", "the bookmarklet dialog");
  await checkColorSchemes(`${shadow}.querySelector("dialog")`, "rgb(255, 255, 255)", "rgb(32, 40, 45)");
  assert.deepEqual(await labels(), ["Global", specialty]);
  await invoke();
  await waitForPage(`${overlay}?.shadowRoot.querySelector("dialog").open`, "the reopened bookmarklet dialog");
  assert.equal(await evaluate(`document.querySelectorAll("#bookmarklet-selector").length`), 1);
  await key("ArrowDown", "ArrowDown", 40);
  assert.equal(await evaluate(`${shadow}.querySelector('[aria-selected="true"]').textContent`), specialty);
  await key("ArrowUp", "ArrowUp", 38);
  await type("CHROME");
  assert.deepEqual(await labels(), [specialty]);
  await key("Enter", "Enter", 13);
  await waitForPage(`window.name === ${JSON.stringify(result)}`, "the selected script's effect");
  assert.equal(await evaluate(overlay), null);
  assert.equal(await evaluate("document.documentElement.style.overflow"), "");

  await invoke();
  await waitForPage(overlay + " !== null", "the bookmarklet dialog");
  await evaluate(`${shadow}.querySelector('[role="option"]').click()`);
  assert.equal(await evaluate("window.name"), "global");

  await invoke();
  await waitForPage(overlay + " !== null", "the bookmarklet dialog");
  await type("no results");
  assert.equal(await evaluate(`${shadow}.querySelector('[role="status"]').textContent`), "No matching items");
  await key("Escape", "Escape", 27);
  await waitForPage(overlay + " === null", "Escape to dismiss");
  assert.equal(await evaluate("document.documentElement.style.overflow"), "");

  await evaluate('void (location.hash = "#different")');
  await invoke();
  await waitForPage(overlay + " !== null", "the dialog for the changed URL");
  assert.deepEqual(await labels(), ["Global"]);
  await evaluate(`[...${shadow}.querySelectorAll("button")].find(button => button.textContent === "Cancel").click()`);
  assert.equal(await evaluate(overlay), null);
  assert.equal(await evaluate("document.querySelector('h1').textContent"), "Fixture page");

  const runtimeEvents = chrome.events.slice(eventStart);
  const requests = runtimeEvents.filter(({ method }) => method === "Network.requestWillBeSent")
    .map(({ params }) => params.request.url).filter((url) => /^https?:/.test(url));
  assert.deepEqual(requests, []);
  assert.deepEqual(chrome.events.filter(({ method }) => method === "Runtime.exceptionThrown"), []);
});
