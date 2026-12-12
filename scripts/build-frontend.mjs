import { mkdir, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const output = await build({
  entryPoints: ["frontend/admin.ts"],
  outdir: ".build/client",
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  legalComments: "inline",
  write: false,
});

await mkdir(".build/client", { recursive: true });
await Promise.all(output.outputFiles.map(({ path, contents }) => writeFile(path + ".txt", contents)));
