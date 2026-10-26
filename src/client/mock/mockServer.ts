/**
 * 開発用モックサーバー (npm run dev 時のみ使用。本番ビルドには含まれない)。
 * スプレッドシートの代わりにメモリ上のデータで ServerApi を再現する。
 */
import type { ServerApi } from "../../shared/api";
import { parseCsv } from "../../shared/csv";
import { planImport, type ExistingRow } from "../../shared/importPlan";
import { searchRows } from "../../shared/search";
import { INPUT_SHEETS, getInputSheet } from "../../shared/sheets";
import { INPUT_SHEET_NAMES, type InputSheetName, type PeriodDef } from "../../shared/types";

/** 期間 (2026年10月から 12 か月分) */
const periods: PeriodDef[] = Array.from({ length: 12 }).flatMap((_, i) => {
  /** 年 */
  const y = 2026 + Math.floor((9 + i) / 12);
  /** 月 */
  const m = ((9 + i) % 12) + 1;
  /** 月 (2 桁) */
  const mm = String(m).padStart(2, "0");
  /** 月末の日 */
  const last = new Date(y, m, 0).getDate();
  return [
    { label: `${y}年${m}月前半`, start: `${y}-${mm}-01`, end: `${y}-${mm}-15` },
    { label: `${y}年${m}月後半`, start: `${y}-${mm}-16`, end: `${y}-${mm}-${last}` },
  ];
});

/** 入力シートの内容 (メモリ上のデータ) */
const sheets: Record<InputSheetName, ExistingRow[]> = {
  メンバマスタ: [
    { values: ["12345", "テスト社員", "DX", "", "社員", 6875], importId: "" },
    { values: ["54321", "テストBP", "", "", "BP", 6875], importId: "" },
  ],
  PJマスタ: [
    { values: ["TEST", "test", 100000], importId: "" },
    { values: ["TEST2", "test2", 55000], importId: "20261001-090000-0001" },
  ],
  PJメンバ割当: [{ values: ["TEST", "12345"], importId: "" }],
  メンバ工数入力: [{ values: ["12345", "TEST", "2026年10月前半", 10, 10], importId: "" }],
};

/**
 * マスタの主キー (A 列) の集合。
 * @param name 入力シートの名前
 * @returns 主キーの集合
 */
const keys = (name: InputSheetName) => new Set(sheets[name].map(({ values: [key] }) => String(key)));

/**
 * CSV 取り込みの計画を立てる。
 * @param csvText CSV ファイルの内容
 * @param target 取り込み先のシート
 * @returns 取り込みの計画
 */
const plan = (csvText: string, target: InputSheetName) =>
  planImport(getInputSheet(target), parseCsv(csvText), sheets[target], {
    members: keys("メンバマスタ"),
    pjs: keys("PJマスタ"),
    periods,
  });

/** ServerApi のモック実装 */
export const mockServer: ServerApi = {
  /** CSV を取り込んだ場合の結果を確認する */
  previewCsvImport: (csvText, target) => {
    const result = plan(csvText, target);
    return {
      target,
      total: result.rows.length,
      replacedManual: result.replacedManual,
      removedImported: result.removedImported,
      keptManual: result.keptManual.length,
      errors: result.errors,
      warnings: result.warnings,
      sample: result.rows.slice(0, 5).map((row) => row.map(String)),
    };
  },
  /** CSV を取り込む (メモリ上のデータを置き換える) */
  processCsvImport: (csvText, target) => {
    const result = plan(csvText, target);
    if (result.errors.length > 0) throw new Error(`取り込めません。\n${result.errors.join("\n")}`);
    sheets[target] = [
      ...result.rows.map((values, i) => ({ values, importId: `mock-${String(i + 1).padStart(4, "0")}` })),
      ...result.keptManual,
    ];
    return `「${target}」に ${result.rows.length} 件を取り込みました。(モック)`;
  },
  /** 検索できるシートの名前 */
  getSearchSheets: () => [...INPUT_SHEET_NAMES],
  /** メモリ上の入力シートを検索する */
  searchSheets: (query, target) =>
    searchRows(
      INPUT_SHEET_NAMES.filter((name) => target === "" || name === target).map((name) => ({
        sheet: name,
        headers: INPUT_SHEETS[name].inputs.map(({ label }) => label),
        firstRow: 2,
        rows: sheets[name].map(({ values }) => values.map(String)),
      })),
      query,
    ),
  /** 行へ移動する (開発時は何もしない) */
  jumpToRow: (sheet, row) => {
    console.info(`(モック) ${sheet} の ${row} 行目へ移動`);
  },
};
