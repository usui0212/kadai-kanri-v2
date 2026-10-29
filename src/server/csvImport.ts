/**
 * CSV 取り込み。
 * - 取り込んだ行には取込ID・取込日時と「CSV取込」のチェック (フラグ) を付け、シートの先頭 (2 行目から) にまとめて置く
 * - 前回取り込んだ行は、今回の CSV の内容ですべて置き換える (今回の CSV に無い行は消える)
 * - 手入力の行は残す。ただし CSV に同じキーの行があれば、CSV の行で置き換える
 * - フラグの立った行は importGuard.ts の仕組みで手で変更できなくなる
 */
import { fillAssignDates, readPjDates } from "./assignDates";
import { parseCsv } from "../shared/csv";
import { planImport, type CellValue, type ExistingRow, type ImportPlan } from "../shared/importPlan";
import { sortedOrder } from "../shared/sortRows";
import { IMPORT_META_LABELS, getInputSheet } from "../shared/sheets";
import type { ImportPreview, InputSheetDef, InputSheetName } from "../shared/types";
import { assertCanReprotect, protectImportedRows, saveSnapshot } from "./importGuard";
import { IMPORT_META_COLUMN_COUNT, NUMBER_FORMATS, SHEET, importIdCol } from "./layout";
import { readPeriods } from "./periods";
import { syncEffortRowsUnlocked, syncMessage } from "./effortSync";
import { buildScheduleSheet } from "./schedule";
import { getDataRows, getSheetOrThrow, refreshFilter, str, withoutValidation, zip, type Row } from "./sheet";

/** 確認画面に表示する先頭の行数 */
const SAMPLE_ROWS = 5;

/**
 * シートにある行 (入力列と取込ID) を読み込む。
 * @param def 入力シートの定義
 * @returns 既存の行
 */
const readExisting = (def: InputSheetDef): ExistingRow[] => {
  /** 取込ID の列番号 (1 始まり) */
  const idCol = importIdCol(def.name);
  return getDataRows(def.name, idCol).map((row) => ({
    values: row.slice(0, def.inputs.length),
    importId: str(row.slice(idCol - 1, idCol).pop()),
  }));
};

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
 * 取込ID・取込日時・CSV取込 の列が無ければ (初期設定の前なら) 止める。
 * @param def 入力シートの定義
 * @throws 列が無い場合
 */
const assertImportColumns = (def: InputSheetDef): void => {
  const sheet = getSheetOrThrow(def.name);
  const idCol = importIdCol(def.name);
  /** シートの取込ID〜CSV取込 の列にある見出し (列が無ければ空文字) */
  const headers = IMPORT_META_LABELS.map((_, i) =>
    idCol + i <= sheet.getMaxColumns() ? str(sheet.getRange(1, idCol + i).getValue()) : "",
  );
  /** シートに無い列の見出し */
  const missing = zip(IMPORT_META_LABELS, headers)
    .filter(([label, header]) => header.getOrElse("") !== label)
    .map(([label]) => label);
  if (missing.length > 0) {
    throw new Error(
      `「${def.name}」シートに「${missing.join("」「")}」列がありません。メニュー「課題管理表V2 > 初期設定」を実行してください。`,
    );
  }
};

/**
 * シートとマスタを読み込み、CSV 取り込みの計画を立てる。
 * @param csvText CSV ファイルの内容
 * @param target 取り込み先のシート
 * @returns 入力シートの定義・取り込みの計画・既存の行
 */
const makePlan = (csvText: string, target: InputSheetName): { def: InputSheetDef; plan: ImportPlan; existing: ExistingRow[] } => {
  const def = getInputSheet(target);
  assertImportColumns(def);
  const existing = readExisting(def);
  const plan = planImport(def, parseCsv(csvText), existing, {
    members: keySet(SHEET.MEMBER),
    pjs: keySet(SHEET.PJ),
    periods: readPeriods(),
    // PJメンバ割当の参加時期が空欄なら、PJマスタの PJ開始時期・PJ終了時期を入れる
    pjDates: readPjDates(),
  });
  return { def, plan, existing };
};

/**
 * CSV を取り込んだ場合の結果を確認する (シートは変更しない)。
 * @param csvText CSV ファイルの内容
 * @param target 取り込み先のシート
 * @returns 確認結果 (件数・エラー・警告・先頭数行)
 */
export const previewImport = (csvText: string, target: InputSheetName): ImportPreview => {
  const { plan } = makePlan(csvText, target);
  return {
    target,
    total: plan.rows.length,
    replacedManual: plan.replacedManual,
    removedImported: plan.removedImported,
    keptManual: plan.keptManual.length,
    errors: plan.errors,
    warnings: plan.warnings,
    sample: plan.rows.slice(0, SAMPLE_ROWS).map((row) => row.map(String)),
  };
};

/**
 * 取込ID の接頭辞 (取り込み日時)。
 * @param now 取り込み日時
 * @returns yyyyMMdd-HHmmss 形式の文字列
 */
const batchId = (now: Date) => Utilities.formatDate(now, "Asia/Tokyo", "yyyyMMdd-HHmmss");

/**
 * CSV を取り込む (エラーがあれば何も書き込まない)。
 * @param csvText CSV ファイルの内容
 * @param target 取り込み先のシート
 * @returns 処理結果のメッセージ
 * @throws CSV にエラーがある場合
 */
export const importCsv = (csvText: string, target: InputSheetName): string => {
  /** 同時に取り込みが走らないようにするロック */
  const lock = LockService.getDocumentLock();
  lock.waitLock(30 * 1000);
  try {
    const { def, plan, existing } = makePlan(csvText, target);
    if (plan.errors.length > 0) throw new Error(`取り込めません。\n${plan.errors.join("\n")}`);
    assertCanReprotect(def.name);

    const sheet = getSheetOrThrow(def.name);
    /** 入力列の数 */
    const width = def.inputs.length;
    const idCol = importIdCol(def.name);
    /** 取込日時 */
    const now = new Date();
    /** 取込ID の接頭辞 */
    const batch = batchId(now);

    /** 期間のラベル (並べ替えの順番に使う) */
    const periodLabels = readPeriods().map(({ label }) => label);
    /** CSV から取り込む行 (キーの順に並べ替える。shared/sortRows.ts) */
    const imported: CellValue[][] = sortedOrder(def, periodLabels, plan.rows).map((i) => plan.rows[i] ?? []);
    /** 残す手入力の行 (キーの順に並べ替える) */
    const keptValues = plan.keptManual.map(({ values }) => [...values]);
    const kept: Row[] = sortedOrder(def, periodLabels, keptValues).map((i) => keptValues[i] ?? []);
    /** 書き込む入力列の値 (取り込み行 → 手入力の行の順) */
    const inputValues = [...imported, ...kept];
    /** 取り込み行の取込ID (yyyyMMdd-HHmmss-0001 形式) */
    const ids = imported.map((_, i) => `${batch}-${String(i + 1).padStart(4, "0")}`);
    /** 書き込む取込ID・取込日時・CSV取込 の値 (手入力の行は空欄。チェックなしを FALSE でなく空欄にするのは最終行が伸びないようにするため) */
    const metaValues: Row[] = [...ids.map((id) => [id, now, true]), ...kept.map(() => ["", "", ""])];

    // 2 行目以降の入力列と取込列を空にしてから書き込む (自動計算列は見出しの配列数式なので触らない)
    /** 空にする行数 */
    const oldRows = Math.max(sheet.getLastRow() - 1, existing.length, 0);
    if (oldRows > 0) {
      sheet.getRange(2, 1, oldRows, width).clearContent();
      sheet.getRange(2, idCol, oldRows, IMPORT_META_COLUMN_COUNT).clearContent();
    }
    /** 必要な行数 (見出し行を含む) */
    const needRows = inputValues.length + 1;
    if (sheet.getMaxRows() < needRows) {
      sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());
      refreshFilter(sheet);
    }

    if (inputValues.length > 0) {
      /** 入力列の表示形式 (文字列の列は先頭の 0 が消えないよう @ にする。値より先に設定する) */
      const formats = inputValues.map(() => def.inputs.map(({ type }) => NUMBER_FORMATS[type]));
      /** 入力列の書き込み先 */
      const target = sheet.getRange(2, 1, inputValues.length, width);
      // 値は planImport でチェック済み。入力規則 (無効なデータを拒否) に引っかかる空欄や未登録 ID でも書き込めるよう、一時的に規則を外す
      withoutValidation(target, () => target.setNumberFormats(formats).setValues(inputValues));
      sheet.getRange(2, idCol, metaValues.length, IMPORT_META_COLUMN_COUNT).setValues(metaValues);
    }

    saveSnapshot(
      def.name,
      imported.map((values, i) => ({ id: str(ids.slice(i, i + 1).pop()), row: i + 2, importedAt: now, values })),
    );
    /** 取込担当者のうち、保護の編集者に追加できなかったメールアドレス */
    const invalidEditors = protectImportedRows(def.name);

    // PJマスタを取り込んだら、PJメンバ割当の空欄の参加時期に PJ開始時期・PJ終了時期を入れる
    const filledDates = def.name === SHEET.PJ ? fillAssignDates() : 0;
    /** スケジュール表・メンバ工数入力に関係するシートか (PJ の時期で参加時期が変わった場合を含む) */
    const affectsEffort = def.name === SHEET.ASSIGN || def.name === SHEET.EFFORT || filledDates > 0;
    // PJメンバ割当に合わせてメンバ工数入力の行を作り直す (取り込み行には触らない。ロックは取得済み)
    const synced = affectsEffort ? syncMessage(syncEffortRowsUnlocked()) : "";
    // スケジュール表に関係するシートなら作り直す
    if (affectsEffort) buildScheduleSheet({ silent: true });

    /** 処理結果のメッセージ (該当しない行は空文字) */
    const lines = [
      `「${def.name}」に ${imported.length} 件を取り込みました。`,
      plan.replacedManual > 0 ? `手入力の行のうち ${plan.replacedManual} 件を CSV の内容で置き換えました。` : "",
      plan.removedImported > 0 ? `前回取り込んだ行のうち ${plan.removedImported} 件は今回の CSV に無いため削除しました。` : "",
      filledDates > 0 ? `PJメンバ割当の ${filledDates} 行に、空欄だった参加時期 (PJ開始時期・PJ終了時期) を入れました。` : "",
      synced,
      invalidEditors.length > 0
        ? `設定シートの「取込担当者」のうち ${invalidEditors.join(", ")} は保護の編集者に追加できませんでした。メールアドレスを確認してください。`
        : "",
      plan.warnings.length > 0 ? `確認してください:\n${plan.warnings.join("\n")}` : "",
    ];
    return lines.filter((line) => line !== "").join("\n");
  } finally {
    lock.releaseLock();
  }
};
