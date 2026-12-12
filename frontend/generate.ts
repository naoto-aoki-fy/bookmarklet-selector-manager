import { minify } from "terser";
import type { BookmarkletInput } from "../src/bookmarklets.ts";
import { selectorRuntime } from "./selector-runtime.ts";

export async function generateBookmarkletUrl(items: readonly BookmarkletInput[]): Promise<string> {
  const entries = items.map(({ title, match_js, code_js }) => `{
    title: ${JSON.stringify(title)},
    match: (\n${match_js}\n),
    code: (\n${code_js}\n)
  }`);

  const source = `void function () {
    "use strict";
    (${selectorRuntime.toString()})([${entries.join(",\n")}]);
  }();`;

  const { code } = await minify(source, {
    compress: { passes: 2, unsafe: false },
    mangle: false,
    ecma: 2022,
    format: { comments: false, ascii_only: true },
  });
  if (!code) throw new Error("Terser produced no JavaScript.");
  return `javascript:${code.replaceAll("%", "%25").replaceAll("\"", "%22")}`;
}
