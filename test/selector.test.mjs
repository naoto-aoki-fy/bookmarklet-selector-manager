import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";
import { generateBookmarkletUrl } from "../frontend/generate.ts";

test("generates a syntactically valid standalone URL for an empty collection", async () => {
  const url = await generateBookmarkletUrl([]);
  assert.ok(url.startsWith("javascript:"));
  const code = decodeURIComponent(url.slice("javascript:".length));
  assert.doesNotThrow(() => new Script(code));
});

test("compiles legacy function expressions without evaluating them during generation", async () => {
  const url = await generateBookmarkletUrl([{
    title: "日本語 <em> & # %23",
    match_js: "function (url) { return url.hash === '#ready'; } // comment",
    code_js: "async function () { window.name = '100% # 日本語'; }",
  }, {
    title: "Other",
    match_js: "url => url.protocol === 'https:'",
    code_js: "(() => { throw new Error('Generation must never execute this'); })()",
  }]);
  assert.doesNotThrow(() => new Script(decodeURIComponent(url.slice("javascript:".length))));
  assert.ok(url.includes("# %2523"));
  assert.ok(url.includes("%22"));
  assert.ok(!url.includes('"'));
  assert.ok(!url.includes("\n"));
});

test("reports invalid stored JavaScript", async () => {
  await assert.rejects(generateBookmarkletUrl([{
    title: "Broken",
    match_js: "() => true",
    code_js: "function () {",
  }]), /Unexpected token/);
});
