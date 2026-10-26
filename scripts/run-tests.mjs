/**
 * tests/*.test.ts を esbuild でまとめて node:test で実行する。
 *   npm test
 * (Apps Script に依存しない純粋な処理だけをテストする)
 */
import { build } from "esbuild";
import { readdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const files = readdirSync("tests").filter((f) => f.endsWith(".test.ts"));
const outdir = mkdtempSync(join(tmpdir(), "kadai-test-"));
await build({
  entryPoints: files.map((f) => join("tests", f)),
  outdir,
  bundle: true,
  platform: "node",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  logLevel: "error",
});
const result = spawnSync(process.execPath, ["--test", ...files.map((f) => join(outdir, f.replace(/\.ts$/, ".mjs")))], {
  stdio: "inherit",
});
rmSync(outdir, { recursive: true, force: true });
process.exit(result.status ?? 1);
