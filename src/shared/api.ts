import type { SearchResult } from "./search";
import type { ImportMode, ImportPreview, InputSheetName } from "./types";

/**
 * google.script.run から呼び出せるサーバー関数の型定義。
 * サーバー側 (src/server/main.ts) はこの型を満たすことをコンパイル時に検査し、
 * クライアント側 (src/client/lib/gas.ts) はこの型で呼び出しを型付けする。
 */
export type ServerApi = {
  /** CSV を取り込んだ場合の結果を確認する (シートは変更しない) */
  previewCsvImport: (csvText: string, target: InputSheetName, mode: ImportMode) => ImportPreview;
  /** CSV を取り込む */
  processCsvImport: (csvText: string, target: InputSheetName, mode: ImportMode) => string;
  /** 検索できるシートの名前 (検索画面のプルダウン用) */
  getSearchSheets: () => string[];
  /** シートを検索する (target が空文字ならすべてのシート) */
  searchSheets: (query: string, target: string) => SearchResult;
  /** シートの行へ移動する */
  jumpToRow: (sheet: string, row: number) => void;
};
