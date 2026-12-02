/**
 * Apps Script エントリポイント。
 * ここで export した関数ごとに、ビルド時 (vite.server.config.ts) に同名のグローバル関数が
 * dist/Code.js へ自動生成され、メニュー・トリガー・google.script.run から呼べるようになる。
 */
import type { ServerApi } from "../shared/api";
import { getInputSheet } from "../shared/sheets";
import type { ImportMode, InputSheetName } from "../shared/types";
import { JOIN_START_COL, PJ_END_COL, fillAssignDates } from "./assignDates";
import { importCsv, previewImport } from "./csvImport";
import { fromNullable } from "../shared/maybe";
import { openApp, openSidebar } from "./dialogs";
import { syncEffortRows, syncMessage } from "./effortSync";
import { SHEET } from "./layout";
import { addMonths, writeHolidays } from "./periods";
import { buildScheduleSheet } from "./schedule";
import { SEARCH_TARGETS, jumpTo, search } from "./search";
import { sortAllSheets } from "./sortSheets";
import { afterPeriodsChanged, setupAll } from "./setup";
import { getSheetOrThrow, ss } from "./sheet";
import {
  createMemberEffortSheets as runCreateMemberEffortSheets,
  importMemberEffortSheets as runImportMemberEffortSheets,
  onMemberEffortEdit as runOnMemberEffortEdit,
  syncMemberEffortSheets as runSyncMemberEffortSheets,
} from "./memberEffortSheets";

// ---------- メニュー ----------
/** スプレッドシートを開いたとき (シンプルトリガー): 「課題管理表V2」メニューを追加する */
export const onOpen = () => {
  SpreadsheetApp.getUi()
    .createMenu("課題管理表V2")
    .addItem("検索", "showSearchSidebar")
    .addItem("CSVインポート", "showDialogForImport")
    .addItem("スケジュール表を更新", "generateScheduleSheet")
    .addItem("工数入力の行を作成 (PJメンバ割当から)", "createEffortRows")
    .addItem("工数入力専用シート作成", "createMemberEffortSheets")
    .addItem("工数入力専用シートから工数を取り込む", "importMemberEffortSheets")
    .addItem("並べ替え (PJコード・メンバID・期間の順)", "sortSheets")
    .addSeparator()
    .addItem("初期設定 (シート作成・書式の掛け直し)", "setupV2")
    .addItem("期間を 6 か月分追加", "addSixMonths")
    .addItem("祝日を取り直す", "refreshHolidays")
    .addToUi();
};

// ---------- シンプルトリガー ----------
/**
 * セルを編集したとき (シンプルトリガー): PJメンバ割当の参加時期の既定値を入れ、メンバ工数入力の行を作り直す。
 * @param e 編集イベント
 */
export const onEdit = (e: GoogleAppsScript.Events.SheetsOnEdit) => {
  fillDatesAfterEdit(e);
  syncAfterAssignEdit(e);
};

/**
 * 編集した範囲が、シートの指定の列にかかっているか。
 * @param e 編集イベント
 * @param sheetName シート名
 * @param fromCol 最初の列 (1 始まり)
 * @param toCol 最後の列 (1 始まり)
 * @returns データ行 (2 行目以降) のその列を編集したなら true
 */
const touches = (e: GoogleAppsScript.Events.SheetsOnEdit, sheetName: string, fromCol: number, toCol: number): boolean => {
  const { range } = e;
  return (
    range.getSheet().getName() === sheetName &&
    range.getLastRow() >= 2 &&
    range.getColumn() <= toCol &&
    range.getLastColumn() >= fromCol
  );
};

/**
 * PJメンバ割当・PJマスタを編集したら、PJメンバ割当の空欄の参加時期に PJ開始時期・PJ終了時期を入れる。
 * PJコードを別の PJ に変えた行は、参加時期が前の PJ の時期のままなら新しい PJ の時期に入れ替える。
 * @param e 編集イベント
 */
const fillDatesAfterEdit = (e: GoogleAppsScript.Events.SheetsOnEdit) => {
  const onAssign = touches(e, SHEET.ASSIGN, 1, JOIN_START_COL + 1);
  const onPj = touches(e, SHEET.PJ, 1, PJ_END_COL);
  if (!onAssign && !onPj) return;
  try {
    const { range } = e;
    /** PJコードのセルを 1 つだけ変えたときの、変える前の PJコード */
    const replaced = new Map<number, string>(
      onAssign && range.getNumRows() === 1 && range.getNumColumns() === 1 && range.getColumn() === 1
        ? [[range.getRow(), String(fromNullable(e.oldValue).getOrElse("")).trim()]]
        : [],
    );
    const filled = fillAssignDates(replaced);
    if (onPj && filled > 0) {
      ss().toast(`PJメンバ割当の ${filled} 行に、PJ開始時期・PJ終了時期を入れました。`, "課題管理表V2", 5);
      const message = syncMessage(syncEffortRows());
      if (message !== "") ss().toast(message, "課題管理表V2", 5);
    }
  } catch (err) {
    ss().toast(`参加時期を入れられませんでした: ${String(err)}`, "課題管理表V2", 10);
  }
};

/**
 * PJメンバ割当の PJコード・メンバID・参加時期を編集したら、メンバ工数入力の行を作り直す。
 * (行の削除は onEdit で検知できないため、メニュー / ボタンの「工数入力の行を作成」を使う)
 * @param e 編集イベント
 */
const syncAfterAssignEdit = (e: GoogleAppsScript.Events.SheetsOnEdit) => {
  if (!touches(e, SHEET.ASSIGN, 1, JOIN_START_COL + 1)) return;
  try {
    const message = syncMessage(syncEffortRows());
    if (message !== "") ss().toast(message, "課題管理表V2", 5);
  } catch (err) {
    ss().toast(`メンバ工数入力の行を作れませんでした: ${String(err)}`, "課題管理表V2", 10);
  }
};

// ---------- メニューから呼ぶ処理 ----------
/** メニュー「CSVインポート」: CSV インポート画面をダイアログで開く */
export const showDialogForImport = () => {
  openApp({ view: "import" }, "CSVインポート", 760, 760);
};

/** メニュー「検索」: 検索画面をサイドバーで開く */
export const showSearchSidebar = () => {
  openSidebar({ view: "search" }, "検索");
};

/** メニュー「並べ替え」: 入力シートをキー (PJコード・メンバID・期間) の順に並べ替える */
export const sortSheets = () => {
  ss().toast(sortAllSheets(), "課題管理表V2", 8);
};

/** メニュー「初期設定」: シートの作成と書式の掛け直し (データは消さない) */
export const setupV2 = () => {
  setupAll();
  ss().toast("初期設定が終わりました。", "課題管理表V2", 5);
};

/** メニュー「期間を 6 か月分追加」: 設定シートに期間を追加し、期間に依存するシートを作り直す */
export const addSixMonths = () => {
  addMonths(getSheetOrThrow(SHEET.SETTINGS), 6);
  afterPeriodsChanged();
  /** 追加した期間に合わせてメンバ工数入力の行を足した結果 */
  const message = syncMessage(syncEffortRows());
  ss().toast(["期間を 6 か月分追加しました。", message].filter((m) => m !== "").join("\n"), "課題管理表V2", 5);
};

/** メニュー「工数入力の行を作成」: PJメンバ割当に合わせて、メンバ工数入力の行を作る・消す */
export const createEffortRows = () => {
  /** 同期の結果のメッセージ */
  const message = syncMessage(syncEffortRows());
  ss().toast(message !== "" ? message : "メンバ工数入力は PJメンバ割当と一致しています (変更なし)。", "課題管理表V2", 5);
};

/** メニュー「祝日を取り直す」: Google カレンダーから祝日を読み直す */
export const refreshHolidays = () => {
  writeHolidays(getSheetOrThrow(SHEET.SETTINGS));
  ss().toast("祝日を取り直しました。", "課題管理表V2", 5);
};

/** メニュー「スケジュール表を更新」: スケジュール表シートを作り直す */
export const generateScheduleSheet = () => {
  buildScheduleSheet();
};

/** メニュー / ボタン「工数入力専用シート作成」: メンバ別の工数入力専用スプレッドシートを作成する */
export const createMemberEffortSheets = () => {
  runCreateMemberEffortSheets();
};

/** メニュー「工数入力専用シートから工数を取り込む」: 専用シートの入力内容を本体へ取り込む */
export const importMemberEffortSheets = () => {
  runImportMemberEffortSheets();
};

/** 毎日夜間の時間主導型トリガー: 各メンバの専用スプレッドシートから課題管理表V2へ工数を取り込む */
export const syncMemberEffortSheets = () => {
  runSyncMemberEffortSheets();
};

/** 旧インストール型トリガー互換: 専用スプレッドシートの編集を課題管理表V2の「メンバ工数入力」へ自動反映する */
export const onMemberEffortEdit = (e: GoogleAppsScript.Events.SheetsOnEdit) => {
  runOnMemberEffortEdit(e);
};

// ---------- google.script.run から呼ばれる API ----------
/**
 * クライアントから受け取った取り込み方を確かめる (知らない値は追加・更新にする)。
 * @param mode 取り込み方
 * @returns 取り込み方
 */
const toMode = (mode: unknown): ImportMode => (mode === "replace" ? "replace" : "merge");

/**
 * CSV を取り込んだ場合の結果を確認する (シートは変更しない)。
 * @param csvText CSV ファイルの内容
 * @param target 取り込み先のシート
 * @param mode 取り込み方 (merge: 追加・更新 / replace: 全件置き換え)
 * @returns 確認結果
 */
export const previewCsvImport = (csvText: string, target: InputSheetName, mode: ImportMode) => {
  return previewImport(csvText, getInputSheet(target).name, toMode(mode));
};

/**
 * CSV を取り込む。
 * @param csvText CSV ファイルの内容
 * @param target 取り込み先のシート
 * @param mode 取り込み方 (merge: 追加・更新 / replace: 全件置き換え)
 * @returns 処理結果のメッセージ
 */
export const processCsvImport = (csvText: string, target: InputSheetName, mode: ImportMode) => {
  return importCsv(csvText, getInputSheet(target).name, toMode(mode));
};

/**
 * 検索できるシートの名前。
 * @returns シート名の配列
 */
export const getSearchSheets = () => SEARCH_TARGETS.map(({ sheet }) => sheet);

/**
 * シートを検索する。
 * @param query 検索文字列 (空白区切りで AND)
 * @param target 検索するシート名 (空文字ならすべて)
 * @returns 当たった行と総数
 */
export const searchSheets = (query: string, target: string) => search(query, target);

/**
 * シートの行へ移動する。
 * @param sheet シート名
 * @param row 行番号
 */
export const jumpToRow = (sheet: string, row: number) => {
  jumpTo(sheet, row);
};

/** クライアントが呼ぶ API がすべて実装されていることをコンパイル時に検査するためのダミー */
const _api: ServerApi = { previewCsvImport, processCsvImport, getSearchSheets, searchSheets, jumpToRow };
void _api;
