/**
 * サーバー (Apps Script) ビルド設定
 * - src/server/main.ts を IIFE 形式で 1 ファイル dist/Code.js にバンドルする
 *   (モジュールの中身はグローバル変数 __kadai にまとまる)。
 * - Apps Script のボタン割り当て・メニュー・トリガー・google.script.run は
 *   「トップレベルの function 宣言」しか呼び出せないため、main.ts の export ごとに
 *   __kadai へ処理を委譲する function 宣言をビルド時に自動生成して末尾に追記する。
 *   (ソースコード側では function を使わず、すべてアロー関数で書く)
 * - appsscript.json を dist にコピーする。
 */
import { defineConfig, type Plugin } from "vite";
import { readFileSync } from "node:fs";

const GLOBAL_NAME = "__kadaiV2";

/** export 名から GAS 用のグローバル関数 (function 宣言) のコードを作る */
const toGasStub = (name: string) =>
  `function ${name}() {\n  return ${GLOBAL_NAME}.${name}.apply(this, arguments);\n}`;

const gasCompat = (): Plugin => ({
  name: "gas-compat",
  generateBundle(_, bundle) {
    Object.values(bundle).forEach((chunk) => {
      if (chunk.type !== "chunk" || !chunk.isEntry) return;
      const stubs = chunk.exports.map(toGasStub).join("\n\n");
      chunk.code += `\n// ---- Apps Script から呼び出すグローバル関数 (ビルド時に自動生成) ----\n${stubs}\n`;
    });
    this.emitFile({
      type: "asset",
      fileName: "appsscript.json",
      source: readFileSync("appsscript.json", "utf-8"),
    });
  },
});

export default defineConfig({
  publicDir: false,
  plugins: [gasCompat()],
  build: {
    outDir: "dist",
    emptyOutDir: false,
    minify: false,
    target: "es2019",
    lib: {
      entry: "src/server/main.ts",
      name: GLOBAL_NAME,
      formats: ["iife"],
      fileName: () => "Code.js",
    },
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
