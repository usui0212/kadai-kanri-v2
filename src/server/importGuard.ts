/**
 * CSV で取り込んだ行 (「CSV取込」列にチェックの付いた行) を手で変更できないようにする。
 *
 * 次の 2 段構えにしている。
 *   1. 取り込み行の範囲を「編集不可」で保護する
 *      (編集できるのはオーナー・取り込みを実行した人・設定シートの「取込担当者」だけ)
 *   2. それでも変更された場合 (オーナーなど保護の対象外の人が変えた場合) は、
 *      onEdit (シンプルトリガー) で取り込んだときの値に戻す
 * 取り込んだときの値は非表示シート「_取込データ」に保存しておく。
 * 手入力の行の「CSV取込」「取込ID」を手で入れた場合も onEdit で消す (フラグは CSV 取り込みでだけ立つ)。
 *
 * 制限: 行の削除・並べ替えは onEdit で検知できないため元に戻せない (再取り込みで元に戻る)。
 */
import { fromNullable, fromString, type Maybe } from "../shared/maybe";
import { IMPORT_META_LABELS, INPUT_SHEETS, isInputSheetName } from "../shared/sheets";
import type { InputSheetName } from "../shared/types";
import type { CellValue } from "../shared/importPlan";
import { IMPORT_META_COLUMN_COUNT, NAMED, SHEET, importFlagCol, importIdCol } from "./layout";
import { getSheet, ss, str, withoutValidation, type Sheet } from "./sheet";

/** 取り込み行に掛ける保護の説明 (自分で掛けた保護を見分けるのに使う) */
const PROTECT_IMPORTED = "CSV取込行";
/** 「_取込データ」シートの見出し */
const SNAPSHOT_HEADER = ["取込ID", "シート", "行", "取込日時", "値"];

/** 取り込んだときの 1 行分の値 (「_取込データ」シートの 1 行) */
export type SnapshotEntry = {
  /** 取込ID */
  id: string;
  /** 取り込んだときの行番号 */
  row: number;
  /** 取込日時 */
  importedAt: Date;
  /** 入力列の値 */
  values: CellValue[];
};

/**
 * 「_取込データ」シートを取得する (無ければ非表示・警告付き保護で作る)。
 * @returns 「_取込データ」シート
 */
const snapshotSheet = (): Sheet =>
  getSheet(SHEET.SNAPSHOT).getOrElseGet(() => {
    const sheet = ss().insertSheet(SHEET.SNAPSHOT, ss().getNumSheets());
    sheet.getRange(1, 1, 1, SNAPSHOT_HEADER.length).setValues([SNAPSHOT_HEADER]).setFontWeight("bold");
    sheet.getRange("A:A").setNumberFormat("@");
    sheet.protect().setDescription("CSV 取り込み時の値 (編集しないでください)").setWarningOnly(true);
    sheet.hideSheet();
    return sheet;
  });

/**
 * 「_取込データ」シートの全データ行を読み込む。
 * @param sheet 「_取込データ」シート
 * @returns 2 行目以降の値 (データが無ければ空配列)
 */
const readSnapshotRows = (sheet: Sheet): unknown[][] =>
  sheet.getLastRow() < 2 ? [] : sheet.getRange(2, 1, sheet.getLastRow() - 1, SNAPSHOT_HEADER.length).getValues();

/**
 * 取り込んだときの値を保存する (そのシートの以前の分は置き換える)。
 * @param name 取り込み先のシート
 * @param entries 取り込んだ行
 */
export const saveSnapshot = (name: InputSheetName, entries: SnapshotEntry[]): void => {
  const sheet = snapshotSheet();
  /** ほかのシートの分 (そのまま残す) */
  const others = readSnapshotRows(sheet).filter(([, sheetName]) => str(sheetName) !== name);
  /** 書き込む全行 (ほかのシートの分 + 今回の分) */
  const rows = [
    ...others,
    ...entries.map(({ id, row, importedAt, values }) => [id, name, row, importedAt, JSON.stringify(values)]),
  ];
  if (sheet.getLastRow() >= 2) sheet.getRange(2, 1, sheet.getLastRow() - 1, SNAPSHOT_HEADER.length).clearContent();
  if (rows.length > 0) sheet.getRange(2, 1, rows.length, SNAPSHOT_HEADER.length).setValues(rows);
};

/**
 * 取り込み行を並べ替えたあと、「_取込データ」シートの行番号を付け直す。
 * @param name 入力シートの名前
 * @param rowOf 取込ID → 新しい行番号
 */
export const updateSnapshotRows = (name: InputSheetName, rowOf: ReadonlyMap<string, number>): void => {
  getSheet(SHEET.SNAPSHOT).ifSome((sheet) => {
    const rows = readSnapshotRows(sheet);
    if (rows.length === 0) return;
    /** 「行」列 (C 列) の新しい値 */
    const updated = rows.map(([id, sheetName, row]) => [str(sheetName) === name ? (rowOf.get(str(id)) ?? row) : row]);
    sheet.getRange(2, 3, updated.length, 1).setValues(updated);
  });
};

/**
 * 「値」列の JSON を入力列の値の配列に戻す。
 * @param json 「値」列のセルの値
 * @returns 値の配列 (JSON として読めなければ空配列)
 */
const parseValues = (json: unknown): CellValue[] => {
  try {
    const parsed: unknown = JSON.parse(str(json));
    return Array.isArray(parsed) ? parsed.map((v) => (typeof v === "number" ? v : str(v))) : [];
  } catch {
    return [];
  }
};

/**
 * 指定したシートの、取り込んだときの値を読み込む。
 * @param name 入力シートの名前
 * @returns そのシートの取り込み行 (「_取込データ」シートが無ければ空配列)
 */
const readSnapshot = (name: InputSheetName): SnapshotEntry[] =>
  getSheet(SHEET.SNAPSHOT)
    .map(readSnapshotRows)
    .getOrElse([])
    .filter(([, sheetName]) => str(sheetName) === name)
    .map(([id, , row, importedAt, values]) => ({
      id: str(id),
      row: Number(row),
      importedAt: importedAt instanceof Date ? importedAt : new Date(str(importedAt)),
      values: parseValues(values),
    }));

/** セル範囲 */
type Range = GoogleAppsScript.Spreadsheet.Range;

/**
 * セルの値がフラグとして立っているか (チェックボックスの TRUE)。
 * @param v セルの値
 * @returns TRUE なら true
 */
export const isFlagOn = (v: unknown): boolean => v === true || str(v).toUpperCase() === "TRUE";

/**
 * 設定シートの「取込担当者」のメールアドレス (カンマ・空白・改行区切り)。
 * @returns メールアドレス (未設定なら空配列)
 */
const importEditors = (): string[] =>
  fromNullable(ss().getRangeByName(NAMED.IMPORT_EDITORS))
    .map((range) => str(range.getValue()).split(/[\s,、;；]+/))
    .getOrElse([])
    .map((email) => email.trim())
    .filter((email) => email !== "");

/**
 * 範囲を「編集不可」で保護する (編集できるのはオーナー・実行した人・取込担当者)。
 * @param range 保護する範囲
 * @returns 保護の編集者に追加できなかったメールアドレス
 */
const protectStrictly = (range: Range): string[] => {
  const protection = range.protect().setDescription(PROTECT_IMPORTED);
  /** 実行した人 (保護を外せなくならないよう、先に編集者に入れておく) */
  const me = Session.getEffectiveUser();
  protection.addEditor(me);
  protection.removeEditors(protection.getEditors());
  if (protection.canDomainEdit()) protection.setDomainEdit(false);
  return importEditors().flatMap((email) => {
    try {
      protection.addEditor(email);
      return [];
    } catch {
      return [email];
    }
  });
};

/**
 * 取り込み行の保護を、実行した人が外せるか確かめる (外せなければ止める)。
 * 取り込みは前回の保護を外してから書き込むため、保護の編集者でない人は取り込めない。
 * @param name 入力シートの名前
 * @throws 外せない保護がある場合
 */
export const assertCanReprotect = (name: InputSheetName): void => {
  getSheet(name).ifSome((sheet) => {
    /** 実行した人が編集できない、取り込み行の保護 */
    const locked = sheet
      .getProtections(SpreadsheetApp.ProtectionType.RANGE)
      .filter((p) => p.getDescription() === PROTECT_IMPORTED && !p.canEdit());
    if (locked.length > 0) {
      throw new Error(
        `「${name}」の CSV 取込行は保護されていて、あなたは変更できません。` +
          "オーナーか、設定シートの「取込担当者」に登録された人が取り込んでください。",
      );
    }
  });
};

/**
 * 取込ID のある行に「CSV取込」のチェックを付け、それ以外の行は外す。
 * (「CSV取込」列を追加する前に取り込んだ行にもフラグを立てるため、初期設定で使う)
 * @param name 入力シートの名前
 */
export const syncImportFlags = (name: InputSheetName): void => {
  getSheet(name).ifSome((sheet) => {
    const rows = sheet.getMaxRows() - 1;
    if (rows < 1) return;
    /** 行ごとのフラグ (チェックなしは空欄にする。FALSE を書くと最終行が伸びてしまうため) */
    const flags = sheet
      .getRange(2, importIdCol(name), rows, 1)
      .getValues()
      .map(([id]) => [str(id) !== "" ? true : ""]);
    sheet.getRange(2, importFlagCol(name), rows, 1).setValues(flags);
  });
};

/**
 * 取り込み行のまとまり (連続した行) ごとに、編集不可の保護をかけ直す。
 * @param name 入力シートの名前
 * @returns 保護の編集者に追加できなかった取込担当者のメールアドレス
 */
export const protectImportedRows = (name: InputSheetName): string[] =>
  getSheet(name)
    .map((sheet) => {
      sheet
        .getProtections(SpreadsheetApp.ProtectionType.RANGE)
        .filter((p) => p.getDescription() === PROTECT_IMPORTED)
        .forEach((p) => p.remove());
      const lastRow = sheet.getLastRow();
      if (lastRow < 2) return [];
      /** CSV取込 (フラグ) の列番号。保護する列数 (A 列からこの列まで) にもなる */
      const flagCol = importFlagCol(name);
      /** 2 行目から順に、取り込み行 (フラグが立っている) かどうか */
      const flags = sheet.getRange(2, flagCol, lastRow - 1, 1).getValues().map(([v]) => isFlagOn(v));

      /** 連続した取り込み行を [開始行, 行数] にまとめたもの */
      const blocks = flags.reduce<Array<[number, number]>>((acc, imported, i) => {
        if (!imported) return acc;
        const row = i + 2;
        const [last] = acc.slice(-1);
        return fromNullable(last)
          .filter(([start, count]) => start + count === row)
          .match({
            some: ([start, count]) => [...acc.slice(0, -1), [start, count + 1] as [number, number]],
            none: () => [...acc, [row, 1] as [number, number]],
          });
      }, []);

      /** 保護の編集者に追加できなかったメールアドレス (重複を除く) */
      const invalid = blocks.flatMap(([start, count]) => protectStrictly(sheet.getRange(start, 1, count, flagCol)));
      return [...new Set(invalid)];
    })
    .getOrElse([]);

/** onEdit のイベント */
type EditEvent = GoogleAppsScript.Events.SheetsOnEdit;

/**
 * 変更された行のうち、取り込み行だったものの取込ID (取り込み行でなければ None)。
 * @param event onEdit のイベント
 * @param sheet 変更されたシート
 * @param name 変更されたシートの名前
 * @param firstRow 変更された最初の行 (2 以上)
 * @param lastRow 変更された最後の行
 * @returns 行ごとの { 行番号, 取込ID の Maybe }
 */
const importIdsOfEditedRows = (event: EditEvent, sheet: Sheet, name: InputSheetName, firstRow: number, lastRow: number) => {
  const { range } = event;
  const idCol = importIdCol(name);
  /** 変更後の取込ID (行ごと) */
  const current = sheet.getRange(firstRow, idCol, lastRow - firstRow + 1, 1).getValues().map(([v]) => str(v));
  /** 取込ID のセル 1 つだけを変更したか */
  const isSingleIdCell = range.getNumRows() === 1 && range.getNumColumns() === 1 && range.getColumn() === idCol;
  /** 変更範囲が取込ID の列を含むか */
  const coversIdCol = range.getColumn() <= idCol && idCol <= range.getLastColumn();

  // 取込ID のセルだけを書き換えた・消した場合は、変更前の値で判定する
  if (isSingleIdCell) {
    return [{ row: firstRow, id: fromString(fromNullable(event.oldValue).map(String).getOrElse("")) }];
  }

  // 取込ID の列ごと消された行は、取り込んだときの行番号から探す
  /** 取り込んだときの値 */
  const snapshot = readSnapshot(name);
  /** シートに残っている取込ID */
  const present = new Set(current.filter((id) => id !== ""));
  /**
   * 取り込んだときにその行にあり、今はシートに無い取込ID を探す。
   * @param row 行番号
   * @returns 取込ID の Some、無ければ None
   */
  const byRow = (row: number): Maybe<string> =>
    fromNullable(snapshot.find((entry) => entry.row === row && !present.has(entry.id))).map(({ id }) => id);

  return current.map((id, i) => {
    const row = firstRow + i;
    return { row, id: fromString(id).orElse(() => (coversIdCol ? byRow(row) : fromString(""))) };
  });
};

/**
 * 手入力の行の取込列 (取込ID・取込日時・CSV取込) に手で入れた値を消す。
 * @param sheet 変更されたシート
 * @param name 変更されたシートの名前
 * @param firstRow 変更された最初の行
 * @param lastRow 変更された最後の行
 * @param skip 対象外の行番号 (取り込み行として元に戻した行)
 * @returns 値を消した行の数
 */
const clearManualMeta = (sheet: Sheet, name: InputSheetName, firstRow: number, lastRow: number, skip: ReadonlySet<number>): number => {
  const idCol = importIdCol(name);
  /** 値を消す行番号 (FALSE はチェックなしなので空欄と同じに扱う) */
  const rows = sheet
    .getRange(firstRow, idCol, lastRow - firstRow + 1, IMPORT_META_COLUMN_COUNT)
    .getValues()
    .flatMap((values, i) => (values.some((v) => v !== "" && v !== false) ? [firstRow + i] : []))
    .filter((row) => !skip.has(row));
  rows.forEach((row) => sheet.getRange(row, idCol, 1, IMPORT_META_COLUMN_COUNT).clearContent());
  return rows.length;
};

/**
 * onEdit: 取り込み行が変更されたら、取り込んだときの値に戻す。
 * 手入力の行に「CSV取込」のチェックや取込ID を手で入れた場合は消す。
 * @param event onEdit のイベント
 */
export const guardImportedRows = (event: EditEvent): void => {
  const { range } = event;
  const sheet = range.getSheet();
  const name = sheet.getName();
  if (!isInputSheetName(name)) return;
  /** 変更された最初のデータ行 (見出し行は除く) */
  const firstRow = Math.max(range.getRow(), 2);
  /** 変更された最後の行 */
  const lastRow = range.getLastRow();
  if (lastRow < firstRow) return;

  /** 入力列の数 */
  const width = INPUT_SHEETS[name].inputs.length;
  const idCol = importIdCol(name);
  // 列構成が変わったあと「初期設定」をまだ実行していない (取込ID の列の位置が違う) ときは何もしない
  if (idCol > sheet.getMaxColumns() || str(sheet.getRange(1, idCol).getValue()) !== IMPORT_META_LABELS[0]) return;
  /** 入力列を変更したか */
  const touchesInput = range.getColumn() <= width;
  /** 取込ID・取込日時・CSV取込 の列を変更したか */
  const touchesMeta = range.getColumn() <= importFlagCol(name) && range.getLastColumn() >= idCol;
  if (!touchesInput && !touchesMeta) return;

  /** 取込ID → 取り込んだときの値 */
  const snapshot = new Map(readSnapshot(name).map((entry) => [entry.id, entry]));
  /** 元に戻した行番号 */
  const restored = importIdsOfEditedRows(event, sheet, name, firstRow, lastRow).flatMap(({ row, id }) =>
    id
      .flatMap((value) => fromNullable(snapshot.get(value)))
      .map(({ id: value, values, importedAt }) => {
        /** 入力列の数に合わせた値 (足りない分は空欄) */
        const padded = Array.from({ length: width }, (_, i) => fromNullable(values.slice(i, i + 1).pop()).getOrElse(""));
        /** 入力列の書き戻し先 */
        const target = sheet.getRange(row, 1, 1, width);
        withoutValidation(target, () => target.setValues([padded]));
        sheet.getRange(row, idCol, 1, IMPORT_META_COLUMN_COUNT).setValues([[value, importedAt, true]]);
        return [row];
      })
      .getOrElse([]),
  );

  /** 取込列の値を消した手入力の行の数 */
  const cleared = touchesMeta ? clearManualMeta(sheet, name, firstRow, lastRow, new Set(restored)) : 0;

  /** 知らせるメッセージ */
  const messages = [
    restored.length > 0
      ? `CSV で取り込んだ行 (${restored.length} 行) は手で変更できないため、元に戻しました。変更する場合は CSV を取り込み直してください。`
      : "",
    cleared > 0 ? `「CSV取込」のチェックと取込ID は CSV 取り込みでだけ付きます。手入力の行 (${cleared} 行) から外しました。` : "",
  ].filter((m) => m !== "");
  if (messages.length > 0) ss().toast(messages.join("\n"), "課題管理表V2", 8);
};
