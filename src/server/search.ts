/**
 * 検索サイドバーのサーバー処理: シートを検索し、当たった行へ移動する。
 * 検索の判定は shared/search.ts の searchRows。
 */
import { searchRows, type SearchResult, type SearchSource } from "../shared/search";
import { SHEET } from "./layout";
import { getSheet, getSheetOrThrow, ss } from "./sheet";

/** 検索対象のシート (見出しの行・データの最初の行) */
export const SEARCH_TARGETS = [
  { sheet: SHEET.MEMBER, headerRow: 1, firstRow: 2 },
  { sheet: SHEET.PJ, headerRow: 1, firstRow: 2 },
  { sheet: SHEET.ASSIGN, headerRow: 1, firstRow: 2 },
  { sheet: SHEET.EFFORT, headerRow: 1, firstRow: 2 },
  { sheet: SHEET.VACATION, headerRow: 1, firstRow: 2 },
  { sheet: SHEET.PJ_SUMMARY, headerRow: 1, firstRow: 2 },
  { sheet: SHEET.MEMBER_LOAD, headerRow: 1, firstRow: 3 },
  { sheet: SHEET.SCHEDULE, headerRow: 5, firstRow: 6 },
] as const;

/**
 * シートの見出しとデータ行の表示値を読み込む。
 * @param target 検索対象のシート
 * @returns 検索用のデータ (シートが無い・データが無ければ空)
 */
const readSource = ({ sheet: name, headerRow, firstRow }: (typeof SEARCH_TARGETS)[number]): SearchSource[] =>
  getSheet(name)
    .map((sheet): SearchSource[] => {
      const lastRow = sheet.getLastRow();
      const lastCol = sheet.getLastColumn();
      if (lastRow < firstRow || lastCol < 1) return [];
      const [headers = []] = sheet.getRange(headerRow, 1, 1, lastCol).getDisplayValues();
      const rows = sheet.getRange(firstRow, 1, lastRow - firstRow + 1, lastCol).getDisplayValues();
      return [{ sheet: name, headers, firstRow, rows }];
    })
    .getOrElse([]);

/**
 * シートを検索する。
 * @param query 検索文字列 (空白区切りで AND)
 * @param target 検索するシート名 (空文字ならすべて)
 * @returns 当たった行と総数
 */
export const search = (query: string, target: string): SearchResult =>
  searchRows(
    SEARCH_TARGETS.filter(({ sheet }) => target === "" || sheet === target).flatMap(readSource),
    query,
  );

/**
 * シートの行へ移動する (その行を選択する)。
 * @param sheetName シート名
 * @param row 行番号
 */
export const jumpTo = (sheetName: string, row: number): void => {
  const sheet = getSheetOrThrow(sheetName);
  sheet.activate();
  /** 選択する範囲 (その行の、値のある列まで) */
  const range = sheet.getRange(row, 1, 1, Math.max(sheet.getLastColumn(), 1));
  ss().setActiveRange(range);
};
