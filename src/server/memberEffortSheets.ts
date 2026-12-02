/**
 * メンバ別の工数入力専用スプレッドシートの作成・共有・毎日夜間の自動取り込み (GAS)。
 *
 * 権限・セキュリティ設計:
 * - 「課題管理表V2スプレッドシート」は管理者のみに共有を限定する。
 * - メンバ別の専用スプレッドシートを作成し、メンバマスタの「Gmailアドレス」へ編集権限を付与する。
 * - 本体の課題管理表V2側で毎日夜間の時間主導型トリガー (syncMemberEffortSheets) を実行し、
 *   各専用スプレッドシートに入力された工数を課題管理表V2の「メンバ工数入力」へ取り込む。
 */
import {
  applyMemberEffortEdits,
  buildMemberEffortRows,
  hasMemberEffortSheetChanges,
  MEMBER_EFFORT_HEADERS,
} from "../shared/memberEffortSheet";
import { INPUT_SHEETS } from "../shared/sheets";
import { COLOR, NUMBER_FORMATS, SHEET, colLetter } from "./layout";
import { readSheetRows, rewriteRows } from "./rows";
import { cellAt, getDataRows, getSheetOrThrow, ss, str, withoutValidation, type Sheet } from "./sheet";

const PROP_MAIN_SS_ID = "KADAI_V2_MAIN_SS_ID";
const PROP_MEMBER_SHEETS = "KADAI_V2_MEMBER_SHEETS";
const LEGACY_EDIT_TRIGGER_HANDLER = "onMemberEffortEdit";
const NIGHTLY_TRIGGER_HANDLER = "syncMemberEffortSheets";
const NIGHTLY_TRIGGER_HOUR = 2;
const FOLDER_NAME = "工数入力専用シート";

export type SyncMemberEffortResult = {
  syncedMembers: number;
  updatedCount: number;
  addedCount: number;
  warnings: string[];
};

type MemberTarget = {
  memberId: string;
  name: string;
  gmail: string;
};

const readJsonMap = (props: GoogleAppsScript.Properties.Properties, key: string): Record<string, string> => {
  const raw = props.getProperty(key);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
};

/** 課題管理表V2と同じ親フォルダ配下に「工数入力専用シート」フォルダを用意する */
const getOrCreateOutputFolder = (mainSsId: string): GoogleAppsScript.Drive.Folder | null => {
  try {
    const parents = DriveApp.getFileById(mainSsId).getParents();
    if (!parents.hasNext()) return null;
    const parent = parents.next();
    const existing = parent.getFoldersByName(FOLDER_NAME);
    return existing.hasNext() ? existing.next() : parent.createFolder(FOLDER_NAME);
  } catch {
    return null;
  }
};

/** 既存の専用スプレッドシートが開けるか (ゴミ箱に入っていないか) を確認する */
const openExistingSpreadsheet = (ssId: string | undefined): GoogleAppsScript.Spreadsheet.Spreadsheet | null => {
  if (!ssId) return null;
  try {
    const file = DriveApp.getFileById(ssId);
    if (file.isTrashed()) return null;
    return SpreadsheetApp.openById(ssId);
  } catch {
    return null;
  }
};

/** 専用スプレッドシート内の「メンバ工数入力」シートを取得または作成する */
const ensureEffortSheetInBook = (book: GoogleAppsScript.Spreadsheet.Spreadsheet): Sheet => {
  const existing = book.getSheetByName(SHEET.EFFORT);
  if (existing) return existing;
  const first = book.getSheets()[0];
  if (first && first.getLastRow() === 0 && book.getSheets().length === 1) {
    first.setName(SHEET.EFFORT);
    return first;
  }
  return book.insertSheet(SHEET.EFFORT);
};

/** 専用シートの書式・入力規則・保護 (A〜C, F〜G 列は警告のみ保護) を設定し、データを書き込む */
const writeMemberEffortSheet = (sheet: Sheet, rows: unknown[][]): void => {
  const colWidths = [100, 100, 130, 80, 80, 180, 120];
  const needCols = MEMBER_EFFORT_HEADERS.length;
  if (sheet.getMaxColumns() < needCols) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), needCols - sheet.getMaxColumns());
  } else if (sheet.getMaxColumns() > needCols) {
    sheet.deleteColumns(needCols + 1, sheet.getMaxColumns() - needCols);
  }

  const needRows = Math.max(rows.length + 1, 20);
  if (sheet.getMaxRows() < needRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());
  }

  MEMBER_EFFORT_HEADERS.forEach((label, i) => {
    const col = i + 1;
    const isInput = i < 5;
    sheet
      .getRange(1, col)
      .setValue(label)
      .setFontWeight("bold")
      .setFontColor(COLOR.WHITE)
      .setBackground(isInput ? COLOR.HEADER_INPUT : COLOR.HEADER_AUTO)
      .setHorizontalAlignment("center");
    sheet.setColumnWidth(col, colWidths[i] ?? 100);
  });
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(3);

  const bodyRows = sheet.getMaxRows() - 1;
  // A〜C, F〜G は文字列、D〜E (予定工数・実績工数) は数値
  [1, 2, 3, 6, 7].forEach((col) => {
    sheet.getRange(2, col, bodyRows, 1).setNumberFormat(NUMBER_FORMATS.text);
  });
  [4, 5].forEach((col) => {
    const c = colLetter(col);
    const body = sheet.getRange(2, col, bodyRows, 1);
    body.setNumberFormat(NUMBER_FORMATS.days);
    body.setDataValidation(
      SpreadsheetApp.newDataValidation()
        .requireFormulaSatisfied(`=OR(${c}2="",AND(ISNUMBER(${c}2),${c}2>=0))`)
        .setAllowInvalid(false)
        .setHelpText("0 以上の数値 (人日) を入力してください")
        .build(),
    );
  });

  // キー列 (A〜C) と参照列 (F〜G) は誤編集防止のため警告のみ保護
  sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach((p) => p.remove());
  [
    [1, 3],
    [6, 2],
  ].forEach(([startCol, numCols]) => {
    sheet
      .getRange(1, startCol, sheet.getMaxRows(), numCols)
      .protect()
      .setDescription("編集対象外の列")
      .setWarningOnly(true);
  });
  sheet.getRange(2, 6, bodyRows, 2).setBackground(COLOR.AUTO_CELL);

  // データ書き込み
  const clearRows = sheet.getMaxRows() - 1;
  if (clearRows > 0) {
    sheet.getRange(2, 1, clearRows, needCols).clearContent();
  }
  if (rows.length > 0) {
    const target = sheet.getRange(2, 1, rows.length, needCols);
    withoutValidation(target, () => target.setValues(rows as unknown[][]));
  }
};

/** メンバマスタから Gmailアドレスが登録されているメンバ一覧を取得する */
const readMemberTargets = (): MemberTarget[] => {
  const gmailCol = INPUT_SHEETS.メンバマスタ.inputs.findIndex((c) => c.key === "gmail") + 1;
  if (gmailCol < 1) return [];
  return getDataRows(SHEET.MEMBER, gmailCol)
    .map((row) => ({
      memberId: str(cellAt(row, 1)).trim(),
      name: str(cellAt(row, 2)).trim(),
      gmail: str(cellAt(row, gmailCol)).trim(),
    }))
    .filter((m) => m.memberId !== "" && m.gmail !== "");
};

/**
 * 旧方式の onEdit トリガーを削除し、本体の課題管理表側で毎日夜間に取り込む時間主導型トリガーを 1 件登録する。
 */
const ensureNightlySyncTrigger = (): void => {
  const triggers = ScriptApp.getProjectTriggers();
  let hasNightly = false;
  triggers.forEach((t) => {
    const fn = t.getHandlerFunction();
    if (fn === LEGACY_EDIT_TRIGGER_HANDLER) {
      ScriptApp.deleteTrigger(t);
    } else if (fn === NIGHTLY_TRIGGER_HANDLER && t.getEventType() === ScriptApp.EventType.CLOCK) {
      if (hasNightly) {
        ScriptApp.deleteTrigger(t);
      } else {
        hasNightly = true;
      }
    }
  });
  if (!hasNightly) {
    ScriptApp.newTrigger(NIGHTLY_TRIGGER_HANDLER).timeBased().everyDays(1).atHour(NIGHTLY_TRIGGER_HOUR).create();
  }
};

/**
 * 全メンバの工数入力専用スプレッドシートから工数を読み込み、本体の「メンバ工数入力」へ取り込む (ロック取得済み前提)。
 */
const syncMemberEffortSheetsUnlocked = (
  mainSs: GoogleAppsScript.Spreadsheet.Spreadsheet,
  props: GoogleAppsScript.Properties.Properties,
): SyncMemberEffortResult => {
  const mainEffortSheet = mainSs.getSheetByName(SHEET.EFFORT);
  if (!mainEffortSheet) {
    return { syncedMembers: 0, updatedCount: 0, addedCount: 0, warnings: [`シート「${SHEET.EFFORT}」が見つかりません。`] };
  }

  const memberToSs = readJsonMap(props, PROP_MEMBER_SHEETS);
  const entries = Object.entries(memberToSs);
  if (entries.length === 0) {
    return { syncedMembers: 0, updatedCount: 0, addedCount: 0, warnings: [] };
  }

  const { rows, lastUsed } = readSheetRows(mainEffortSheet, SHEET.EFFORT);
  let currentRows: unknown[][] = rows.map((r) => r.values as unknown[]);
  let anyChanged = false;
  let syncedMembers = 0;
  let updatedCount = 0;
  let addedCount = 0;
  const warnings: string[] = [];

  entries.forEach(([memberId, ssId]) => {
    const book = openExistingSpreadsheet(ssId);
    if (!book) {
      warnings.push(`${memberId}: 専用スプレッドシートを開けませんでした (ID: ${ssId})`);
      return;
    }
    const sheet = book.getSheetByName(SHEET.EFFORT);
    if (!sheet) {
      warnings.push(`${memberId}: シート「${SHEET.EFFORT}」が見つかりません`);
      return;
    }
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return;

    const editedRows = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    const plan = applyMemberEffortEdits({
      mainRows: currentRows,
      editedRows,
      targetMemberId: memberId,
    });
    if (!plan.changed) return;

    currentRows = plan.updatedRows;
    anyChanged = true;
    syncedMembers += 1;
    updatedCount += plan.updatedCount;
    addedCount += plan.addedCount;
  });

  if (anyChanged) {
    rewriteRows(mainEffortSheet, SHEET.EFFORT, lastUsed, currentRows);
  }

  return { syncedMembers, updatedCount, addedCount, warnings };
};

/**
 * 毎日夜間の時間主導型トリガーから呼ばれる取り込み処理。
 * 各メンバの工数入力専用スプレッドシートに入力された予定工数・実績工数を、
 * 本体の課題管理表V2「メンバ工数入力」シートへ取り込む。
 */
export const syncMemberEffortSheets = (): SyncMemberEffortResult => {
  const props = PropertiesService.getScriptProperties();
  const mainSsId = props.getProperty(PROP_MAIN_SS_ID) || SpreadsheetApp.getActiveSpreadsheet()?.getId() || "";
  if (!mainSsId) {
    return { syncedMembers: 0, updatedCount: 0, addedCount: 0, warnings: ["本体スプレッドシートIDが未設定です。"] };
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30 * 1000)) {
    return { syncedMembers: 0, updatedCount: 0, addedCount: 0, warnings: ["ロック取得に失敗しました。"] };
  }
  try {
    const mainSs = SpreadsheetApp.openById(mainSsId);
    return syncMemberEffortSheetsUnlocked(mainSs, props);
  } finally {
    lock.releaseLock();
  }
};

/**
 * メニューから手動で工数入力専用シートの取り込みを実行し、結果をトースト表示する。
 */
export const importMemberEffortSheets = (): void => {
  const res = syncMemberEffortSheets();
  const detail =
    res.updatedCount > 0 || res.addedCount > 0
      ? `${res.syncedMembers} 名分を取り込みました (更新 ${res.updatedCount} 件・追加 ${res.addedCount} 件)。`
      : "取り込む変更はありませんでした。";
  const message = [detail, res.warnings.length > 0 ? `注意:\n${res.warnings.join("\n")}` : ""]
    .filter((s) => s !== "")
    .join("\n");
  ss().toast(message, "課題管理表V2", 10);
};

/** 対象メンバの Gmail へ工数入力専用シートの作成・更新通知メールを送信する */
const notifyMemberEffortSheet = (params: {
  memberId: string;
  name: string;
  gmail: string;
  bookUrl: string;
  isNew: boolean;
}): void => {
  const { memberId, name, gmail, bookUrl, isNew } = params;
  const action = isNew ? "作成" : "更新";
  const displayName = name || memberId;
  const subject = `【課題管理表V2】工数入力専用シートが${action}されました`;
  const body = [
    `${displayName} さん`,
    "",
    `工数入力専用スプレッドシートが${action}されました。`,
    "以下のURLからスプレッドシートを開き、「実績工数」を入力してください。",
    "",
    "スプレッドシートURL:",
    bookUrl,
    "",
    `※ 入力された工数は毎日夜間（${NIGHTLY_TRIGGER_HOUR}:00 頃）に課題管理表V2へ自動で取り込まれます。`,
  ].join("\n");
  MailApp.sendEmail({ to: gmail, subject, body });
};

/**
 * 「工数入力専用シート作成」ボタンから呼ばれる処理。
 * メンバマスタの「Gmailアドレス」が登録されたメンバごとに専用スプレッドシートを作成・更新し、
 * 該当メンバへ編集権限を付与して通知メールを送信し、毎日夜間の取り込みトリガーを登録する。
 */
export const createMemberEffortSheets = (): void => {
  const mainSs = ss();
  const mainSsId = mainSs.getId();
  const props = PropertiesService.getScriptProperties();
  props.setProperty(PROP_MAIN_SS_ID, mainSsId);

  const targets = readMemberTargets();
  if (targets.length === 0) {
    mainSs.toast(
      "メンバマスタの「Gmailアドレス」列にメールアドレスが登録されているメンバがいません。",
      "課題管理表V2",
      8,
    );
    return;
  }

  // 専用シートを再生成する前に、既存の専用シートへ入力済みの工数を本体へ取り込んでおく
  const preSync = syncMemberEffortSheets();
  const warnings: string[] = [...preSync.warnings];

  const pjNames = new Map<string, string>(
    getDataRows(SHEET.PJ, 2)
      .map((r) => [str(cellAt(r, 1)).trim(), str(cellAt(r, 2)).trim()] as const)
      .filter(([cd]) => cd !== ""),
  );
  const effortSheet = getSheetOrThrow(SHEET.EFFORT);
  const { rows: effortSheetRows } = readSheetRows(effortSheet, SHEET.EFFORT);
  const effortRows = effortSheetRows.map((r) => r.values);

  const folder = getOrCreateOutputFolder(mainSsId);
  const memberToSs = readJsonMap(props, PROP_MEMBER_SHEETS);

  let createdCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let emailedCount = 0;

  targets.forEach(({ memberId, name, gmail }) => {
    let book = openExistingSpreadsheet(memberToSs[memberId]);
    const isNew = !book;
    if (!book) {
      const title = `工数入力_${memberId}_${name || memberId}`;
      book = SpreadsheetApp.create(title);
      if (folder) {
        try {
          DriveApp.getFileById(book.getId()).moveTo(folder);
        } catch {
          // フォルダ移動に失敗してもシート作成自体は継続する
        }
      }
      createdCount += 1;
    }

    const bookId = book.getId();
    memberToSs[memberId] = bookId;

    const targetSheet = ensureEffortSheetInBook(book);
    const memberRows = buildMemberEffortRows({
      memberId,
      memberName: name,
      effortRows,
      pjNames,
    });

    let hasCellChanges = true;
    if (!isNew) {
      const lastRow = targetSheet.getLastRow();
      const existingRows =
        lastRow >= 2 ? targetSheet.getRange(2, 1, lastRow - 1, MEMBER_EFFORT_HEADERS.length).getValues() : [];
      hasCellChanges = hasMemberEffortSheetChanges(existingRows, memberRows);
      if (hasCellChanges) {
        updatedCount += 1;
      } else {
        unchangedCount += 1;
      }
    }

    if (hasCellChanges) {
      writeMemberEffortSheet(targetSheet, memberRows);
    }

    // 該当メンバの Gmail アドレスに編集権限を付与する
    try {
      const hasAccess = book.getEditors().some((u) => u.getEmail().toLowerCase() === gmail.toLowerCase());
      if (!hasAccess) {
        book.addEditor(gmail);
      }
    } catch (err) {
      warnings.push(`${memberId} (${gmail}): 共有設定エラー (${String(err)})`);
    }

    // 新規作成または更新されたセルがある場合のみ、対象メンバの Gmail へ通知メールを送信する
    if (isNew || hasCellChanges) {
      try {
        notifyMemberEffortSheet({
          memberId,
          name,
          gmail,
          bookUrl: book.getUrl(),
          isNew,
        });
        emailedCount += 1;
      } catch (err) {
        warnings.push(`${memberId} (${gmail}): メール送信エラー (${String(err)})`);
      }
    }
  });

  props.setProperty(PROP_MEMBER_SHEETS, JSON.stringify(memberToSs));

  try {
    ensureNightlySyncTrigger();
  } catch (err) {
    warnings.push(`夜間取り込みトリガー登録エラー (${String(err)})`);
  }

  const unchangedNote = unchangedCount > 0 ? `・変更なし ${unchangedCount} 件` : "";
  const summary = [
    `工数入力専用シート: 新規 ${createdCount} 件・更新 ${updatedCount} 件${unchangedNote}を処理し、${emailedCount} 件のメールを送信しました (毎日 ${NIGHTLY_TRIGGER_HOUR}:00 頃に自動取り込み)。`,
    warnings.length > 0 ? `注意:\n${warnings.join("\n")}` : "",
  ]
    .filter((s) => s !== "")
    .join("\n");
  mainSs.toast(summary, "課題管理表V2", 10);
};
