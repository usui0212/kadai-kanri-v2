/**
 * CSV 取り込み。
 * - CSV の行とシートの行を主キーで突き合わせる
 *   - 追加・更新 (merge): 同じキーの行は CSV の内容で置き換え、無いキーの行は足す。CSV に無い行は残す
 *   - 全件置き換え (replace): シートを CSV の内容にする (CSV に無い行は消す)
 * - CSV に無い列は、同じキーのシートの行の値を残す (shared/importPlan.ts)
 * - 書き込んだあと、シートの行をキーの順に並べ替える
 */
import { fillAssignDates, readPjDates } from "./assignDates";
import { parseCsv } from "../shared/csv";
import { planImport, type CellValue, type ExistingRow, type ImportPlan } from "../shared/importPlan";
import { sortedOrder } from "../shared/sortRows";
import { getInputSheet } from "../shared/sheets";
import type { ImportMode, ImportPreview, InputSheetDef, InputSheetName } from "../shared/types";
import { SHEET, inputSheetColumns } from "./layout";
import { readPeriods } from "./periods";
import { syncEffortRowsUnlocked, syncMessage } from "./effortSync";
import { readSheetRows, rewriteRows } from "./rows";
import { buildScheduleSheet } from "./schedule";
import { getDataRows, getSheetOrThrow, str } from "./sheet";

/** 確認画面に表示する先頭の行数 */
const SAMPLE_ROWS = 5;

/**
 * マスタシートの A 列 (主キー) の値の集合。
 * @param sheetName マスタのシート名
 * @returns 空欄を除いた主キーの集合
 */
const keySet = (sheetName: string) =>
  new Set(
    getDataRows(sheetName, 1)
      .map(([key]) => str(key).trim())
      .filter((key) => key !== ""),
  );

/**
 * シートの列が今の列定義と違えば (列を増やしたあと初期設定の前なら) 止める。
 * @param def 入力シートの定義
 * @throws 見出しが列定義と違う場合
 */
const assertColumns = (def: InputSheetDef): void => {
  const sheet = getSheetOrThrow(def.name);
  /** 列定義の見出し */
  const labels = inputSheetColumns(def.name).map(({ label }) => label);
  /** シートの見出し (列が足りなければ空文字) */
  const headers = labels.map((_, i) => (i + 1 <= sheet.getMaxColumns() ? str(sheet.getRange(1, i + 1).getValue()) : ""));
  /** シートに無い (位置が違う) 列の見出し */
  const missing = labels.filter((label, i) => headers[i] !== label);
  if (missing.length > 0) {
    throw new Error(
      `「${def.name}」シートの列が古いままです (「${missing.join("」「")}」)。メニュー「課題管理表V2 > 初期設定」を実行してください。`,
    );
  }
};

/**
 * シートとマスタを読み込み、CSV 取り込みの計画を立てる。
 * @param csvText CSV ファイルの内容
 * @param target 取り込み先のシート
 * @param mode 取り込み方
 * @returns 入力シートの定義・取り込みの計画・シートの最後のデータ行
 */
const makePlan = (
  csvText: string,
  target: InputSheetName,
  mode: ImportMode,
): { def: InputSheetDef; plan: ImportPlan; lastUsed: number } => {
  const def = getInputSheet(target);
  assertColumns(def);
  const { rows, lastUsed } = readSheetRows(getSheetOrThrow(def.name), def.name);
  /** シートにある行 */
  const existing: ExistingRow[] = rows.map(({ values }) => ({ values }));
  const plan = planImport(
    def,
    parseCsv(csvText),
    existing,
    {
      members: keySet(SHEET.MEMBER),
      pjs: keySet(SHEET.PJ),
      periods: readPeriods(),
      // PJメンバ割当の参加時期が空欄なら、PJマスタの PJ開始時期・PJ終了時期を入れる
      pjDates: readPjDates(),
    },
    mode,
  );
  return { def, plan, lastUsed };
};

/**
 * CSV を取り込んだ場合の結果を確認する (シートは変更しない)。
 * @param csvText CSV ファイルの内容
 * @param target 取り込み先のシート
 * @param mode 取り込み方
 * @returns 確認結果 (件数・エラー・警告・先頭数行)
 */
export const previewImport = (csvText: string, target: InputSheetName, mode: ImportMode): ImportPreview => {
  const { plan } = makePlan(csvText, target, mode);
  return {
    target,
    mode,
    total: plan.rows.length,
    updated: plan.updated,
    added: plan.added,
    removed: plan.removed,
    kept: plan.kept.length,
    errors: plan.errors,
    warnings: plan.warnings,
    sample: plan.rows.slice(0, SAMPLE_ROWS).map((row) => row.map(String)),
  };
};

/**
 * CSV を取り込む (エラーがあれば何も書き込まない)。
 * @param csvText CSV ファイルの内容
 * @param target 取り込み先のシート
 * @param mode 取り込み方
 * @returns 処理結果のメッセージ
 * @throws CSV にエラーがある場合
 */
export const importCsv = (csvText: string, target: InputSheetName, mode: ImportMode): string => {
  /** 同時に取り込みが走らないようにするロック */
  const lock = LockService.getDocumentLock();
  lock.waitLock(30 * 1000);
  try {
    const { def, plan, lastUsed } = makePlan(csvText, target, mode);
    if (plan.errors.length > 0) throw new Error(`取り込めません。\n${plan.errors.join("\n")}`);

    const sheet = getSheetOrThrow(def.name);
    /** 期間のラベル (並べ替えの順番に使う) */
    const periodLabels = readPeriods().map(({ label }) => label);
    /** 書き込む行 (CSV の行 + 残すシートの行。キーの順に並べ替える。shared/sortRows.ts) */
    const all: ReadonlyArray<readonly unknown[]> = [...plan.rows, ...plan.kept.map(({ values }) => values)];
    const sorted = sortedOrder(def, periodLabels, all).map((i) => all[i] ?? []);
    rewriteRows(sheet, def.name, lastUsed, sorted as CellValue[][]);

    // PJマスタを取り込んだら、PJメンバ割当の空欄の参加時期に PJ開始時期・PJ終了時期を入れる
    const filledDates = def.name === SHEET.PJ ? fillAssignDates() : 0;
    /** スケジュール表・メンバ工数入力に関係するシートか (PJ の時期で参加時期が変わった場合を含む) */
    const affectsEffort = def.name === SHEET.ASSIGN || def.name === SHEET.EFFORT || filledDates > 0;
    // PJメンバ割当に合わせてメンバ工数入力の行を作り直す (ロックは取得済み)
    const synced = affectsEffort ? syncMessage(syncEffortRowsUnlocked()) : "";
    // スケジュール表に関係するシートなら作り直す (休暇予定は営業日数から引くので関係する)
    if (affectsEffort || def.name === SHEET.VACATION) buildScheduleSheet({ silent: true });

    /** 処理結果のメッセージ (該当しない行は空文字) */
    const lines = [
      `「${def.name}」に CSV の ${plan.rows.length} 件を取り込みました (更新 ${plan.updated} 件・追加 ${plan.added} 件)。`,
      plan.removed > 0 ? `CSV に無い ${plan.removed} 行を削除しました (全件置き換え)。` : "",
      filledDates > 0 ? `PJメンバ割当の ${filledDates} 行に、空欄だった参加時期 (PJ開始時期・PJ終了時期) を入れました。` : "",
      synced,
      plan.warnings.length > 0 ? `確認してください:\n${plan.warnings.join("\n")}` : "",
    ];
    return lines.filter((line) => line !== "").join("\n");
  } finally {
    lock.releaseLock();
  }
};
