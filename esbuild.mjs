// ビルド：拡張機能本体を dist/extension.js に1ファイルでまとめる
//   node esbuild.mjs          … 本体をビルド
//   node esbuild.mjs --watch  … 変更を監視してビルドし直す
//   node esbuild.mjs --test   … test/*.test.ts を out-test/ にビルド（vscode に依存しない部分だけ）
import * as esbuild from "esbuild";
import { readdirSync } from "node:fs";

const watch = process.argv.includes("--watch");
const test = process.argv.includes("--test");

if (test) {
  const entries = readdirSync("test")
    .filter((f) => f.endsWith(".test.ts"))
    .map((f) => `test/${f}`);
  await esbuild.build({
    entryPoints: entries,
    outdir: "out-test",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    sourcemap: true,
  });
} else {
  const ctx = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.js",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    external: ["vscode"],
    sourcemap: true,
    logLevel: "info",
  });
  if (watch) {
    await ctx.watch();
  } else {
    await ctx.rebuild();
    await ctx.dispose();
  }
}
