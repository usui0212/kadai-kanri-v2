/**
 * .clasp.json を生成する。
 *   npm run setup -- <スクリプトID または Apps Script エディタの URL>
 */
import { writeFileSync } from "node:fs";

const [, , arg] = process.argv;
if (!arg) {
  console.error("使い方: npm run setup -- <スクリプトID または https://script.google.com/.../projects/<ID>/edit>");
  process.exit(1);
}
const [, idFromUrl] = arg.match(/projects\/([\w-]+)/) ?? [];
const scriptId = idFromUrl ?? arg.trim();
if (!/^[\w-]{20,}$/.test(scriptId)) {
  console.error(`スクリプトIDの形式が正しくありません: ${scriptId}`);
  process.exit(1);
}
writeFileSync(".clasp.json", JSON.stringify({ scriptId, rootDir: "dist" }, null, 2) + "\n");
console.log(`.clasp.json を作成しました (scriptId: ${scriptId})`);
