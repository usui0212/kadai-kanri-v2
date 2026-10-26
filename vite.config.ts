/**
 * クライアント (React) ビルド設定
 * - 全ダイアログを 1 つの SPA としてビルドし、JS/CSS をインライン化した
 *   単一ファイル dist/app.html を出力する (GAS HtmlService 用)。
 */
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

/** index.html を GAS 用のファイル名 app.html にリネームする */
const renameHtml = (to: string): Plugin => ({
  name: "rename-html",
  enforce: "post",
  generateBundle(_, { "index.html": html }) {
    if (html) html.fileName = to;
  },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile(), renameHtml("app.html")],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2020",
  },
});
