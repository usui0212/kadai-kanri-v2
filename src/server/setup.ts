/**
 * 初期設定: シートの作成と、見出し・数式・書式・入力規則・条件付き書式・保護の設定。
 * 何度実行してもデータは消さない (メンバ稼働状況シートだけは毎回作り直す)。
 */
import { fromNullable } from "../shared/maybe";
import { INPUT_SHEETS, VACATION_KINDS } from "../shared/sheets";
import { fillAssignDates } from "./assignDates";
import type { InputSheetName } from "../shared/types";
import { removeImportLocks } from "./importGuard";
import {
  COLOR,
  NAMED,
  PJ_SUMMARY_COLUMNS,
  SHEET,
  colLetter,
  inputSheetColumns,
  ref,
  type SheetColumn,
} from "./layout";
import { setupPanel } from "./panel";
import { INITIAL_MONTHS, addMonths, writeBizDays, writeHolidays } from "./periods";
import { ensureFilter, ensureSheet, getSheet, ss, str, type Sheet } from "./sheet";

/** 条件付き書式のルール */
type Rule = GoogleAppsScript.Spreadsheet.ConditionalFormatRule;
/** セル範囲 */
type Range = GoogleAppsScript.Spreadsheet.Range;

// ---------------------------------------------------------------- 共通部品

/** 自動計算列に掛ける保護の説明 */
const PROTECT_AUTO = "自動計算列";
/** 集計シート全体に掛ける保護の説明 */
const PROTECT_SUMMARY = "集計シート (自動計算)";

/**
 * 列の種類に応じた見出しの背景色。
 * @param column 列の定義
 * @returns 背景色
 */
const headerColor = ({ kind }: SheetColumn) =>
  kind === "input" ? COLOR.HEADER_INPUT : COLOR.HEADER_AUTO;

/**
 * 列定義に従って見出し・表示形式・列幅・自動計算列の数式を設定する。
 * @param sheet 対象のシート
 * @param columns A 列から順の列の定義
 */
const applyColumns = (sheet: Sheet, columns: SheetColumn[]): void => {
  /** 足りない列数 (自動計算列を後から足す場合など。足りなければ追加する) */
  const missing = columns.length - sheet.getMaxColumns();
  if (missing > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), missing);
  /** 見出しを除いた行数 */
  const bodyRows = sheet.getMaxRows() - 1;
  columns.forEach((column, i) => {
    /** 列番号 (1 始まり) */
    const col = i + 1;
    const { label, kind, width, format, note, formula, spill } = column;
    /** 見出しセル */
    const header = sheet.getRange(1, col);
    fromNullable(formula).match({
      some: (f) => header.setFormula(f),
      none: () => (spill === true ? header : header.setValue(label)),
    });
    header
      .setFontWeight("bold")
      .setFontColor(COLOR.WHITE)
      .setBackground(headerColor(column))
      .setHorizontalAlignment("center")
      .setNote(fromNullable(note).getOrElse(""));
    /** 見出しを除いた列全体 */
    const body = sheet.getRange(2, col, bodyRows, 1);
    fromNullable(format).ifSome((f) => body.setNumberFormat(f));
    body.setBackground(kind === "auto" ? COLOR.AUTO_CELL : null);
    sheet.setColumnWidth(col, width);
  });
  sheet.setFrozenRows(1);
  /** 余分な列数 (削除して見やすくする) */
  const extra =sheet.getMaxColumns() - columns.length;
  if (extra > 0) sheet.deleteColumns(columns.length + 1, extra);
};

/**
 * 自動計算列を「警告のみ」で保護する (誤入力の抑止)。
 * @param sheet 対象のシート
 * @param columns A 列から順の列の定義
 */
const protectAutoColumns = (sheet: Sheet, columns: SheetColumn[]): void => {
  sheet
    .getProtections(SpreadsheetApp.ProtectionType.RANGE)
    .filter((p) => p.getDescription() === PROTECT_AUTO)
    .forEach((p) => p.remove());
  columns.forEach(({ kind }, i) => {
    if (kind === "input") return;
    sheet.getRange(1, i + 1, sheet.getMaxRows(), 1).protect().setDescription(PROTECT_AUTO).setWarningOnly(true);
  });
};

/**
 * シート全体を「警告のみ」で保護する。
 * @param sheet 対象のシート
 */
const protectWholeSheet = (sheet: Sheet): void => {
  sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach((p) => p.remove());
  sheet.protect().setDescription(PROTECT_SUMMARY).setWarningOnly(true);
};

/**
 * 見出しを除いた 1 列分の範囲。
 * @param sheet 対象のシート
 * @param col 列番号 (1 始まり)
 * @returns 2 行目から最終行までの範囲
 */
const columnBody = (sheet: Sheet, col: number): Range => sheet.getRange(2, col, sheet.getMaxRows() - 1, 1);

/**
 * 範囲の値から選ぶプルダウンの入力規則。
 * @param range 選択肢の範囲
 * @param helpText 規則に合わないときのヘルプ
 * @returns 入力規則
 */
const dropdown = (range: Range, helpText: string) =>
  SpreadsheetApp.newDataValidation().requireValueInRange(range, true).setAllowInvalid(false).setHelpText(helpText).build();

/**
 * A 列の値の重複を禁止する入力規則。
 * @param label 主キーの名前 (ヘルプに表示)
 * @returns 入力規則
 */
const uniqueKey = (label: string) =>
  SpreadsheetApp.newDataValidation()
    .requireFormulaSatisfied("=COUNTIF($A:$A,$A2)=1")
    .setAllowInvalid(false)
    .setHelpText(`${label}が重複しています`)
    .build();

/**
 * 空欄か 0 以上の数値だけを許す入力規則。
 * (requireNumberGreaterThanOrEqualTo は、スクリプトが空欄を書き込んだセルも違反として例外にするため、数式で判定する)
 * @param col 列番号 (1 始まり。2 行目から下に適用する)
 * @param helpText 規則に合わないときのヘルプ
 * @returns 入力規則
 */
const nonNegative = (col: number, helpText: string) => {
  /** 適用範囲の左上のセル (2 行目) */
  const cell = `${colLetter(col)}2`;
  return SpreadsheetApp.newDataValidation()
    .requireFormulaSatisfied(`=OR(${cell}="",AND(ISNUMBER(${cell}),${cell}>=0))`)
    .setAllowInvalid(false)
    .setHelpText(helpText)
    .build();
};

/**
 * 数式で判定する条件付き書式のルール。
 * @param range 適用範囲
 * @param formula 条件の数式 (適用範囲の左上セルを基準に書く)
 * @param background 条件を満たしたときの背景色
 * @param fontColor 条件を満たしたときの文字色 (省略時は変えない)
 * @returns 条件付き書式のルール
 */
const formulaRule = (range: Range, formula: string, background: string, fontColor?: string): Rule => {
  /** 条件付き書式のビルダー */
  const builder = SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(formula).setBackground(background);
  fromNullable(fontColor).ifSome((c) => builder.setFontColor(c));
  return builder.setRanges([range]).build();
};

/**
 * 名前付き範囲を設定する (同じ名前があれば付け直す)。
 * @param name 名前
 * @param range 範囲
 */
const setNamedRange = (name: string, range: Range): void => {
  ss()
    .getNamedRanges()
    .filter((n) => n.getName() === name)
    .forEach((n) => n.remove());
  ss().setNamedRange(name, range);
};

/**
 * シートを取得する (無ければ作る)。
 * @param name シート名
 * @returns シート
 */
const sheetOf = (name: string): Sheet => ensureSheet(name);

// ---------------------------------------------------------------- 設定

/** 「設定」シート: 見積単価・稼働時間・期間・祝日・会社休日の見出しと名前付き範囲を設定する */
const setupSettings = (): void => {
  const sheet = sheetOf(SHEET.SETTINGS);
  /** 新しく作ったシートか (初期値と期間は新規のときだけ書き込む) */
  const isNew = sheet.getLastRow() === 0;

  sheet.getRange("A1:C1").setValues([["項目", "値", "説明"]]);
  sheet.getRange("E1:H1").setValues([["期間", "開始日", "終了日", "営業日数"]]);
  sheet.getRange("A2:A3").setValues([["見積単価"], ["1日あたり稼働時間"]]);
  sheet
    .getRange("C2:C3")
    .setValues([["見積工数 1 人日あたりの金額 (円)"], ["費用 = 工数(人日) × この時間 × 時間単価"]]);
  if (isNew) sheet.getRange("B2:B3").setValues([[55000], [8]]);
  sheet.getRange("B2").setNumberFormat("#,##0");
  sheet.getRange("B3").setNumberFormat("0.0");
  setNamedRange(NAMED.UNIT_PRICE, sheet.getRange("B2"));
  setNamedRange(NAMED.HOURS_PER_DAY, sheet.getRange("B3"));

  sheet.getRange("E2:E").setNumberFormat("@");
  sheet.getRange("F2:G").setNumberFormat("yyyy/mm/dd");
  sheet.getRange("H2:H").setNumberFormat("0");
  setNamedRange(NAMED.PERIODS, sheet.getRange("E2:E"));

  sheet.getRange("J1:K1").setValues([["祝日", "祝日名"]]);
  sheet.getRange("J2:J").setNumberFormat("yyyy/mm/dd");
  setNamedRange(NAMED.HOLIDAYS, sheet.getRange("J2:J"));

  sheet.getRange("M1:N1").setValues([["会社休日", "メモ"]]);
  sheet.getRange("M2:M").setNumberFormat("yyyy/mm/dd");
  setNamedRange(NAMED.COMPANY_HOLIDAYS, sheet.getRange("M2:M"));
  sheet.getRange("M1").setNote("祝日以外の休み (年末年始・創立記念日など) を入力すると営業日数から除かれます");

  ["A1:C1", "E1:H1", "J1:K1", "M1:N1"].forEach((a1) =>
    sheet
      .getRange(a1)
      .setFontWeight("bold")
      .setFontColor(COLOR.WHITE)
      .setBackground(COLOR.HEADER_INPUT)
      .setHorizontalAlignment("center"),
  );
  sheet.getRange("H1").setBackground(COLOR.HEADER_AUTO);
  sheet.getRange("A2:A3").setFontWeight("bold");
  [140, 90, 300, 24, 130, 95, 95, 80, 24, 95, 160, 24, 95, 160].forEach((width, i) => sheet.setColumnWidth(i + 1, width));
  sheet.setFrozenRows(1);

  if (isNew) addMonths(sheet, INITIAL_MONTHS);
  else writeHolidays(sheet);
  writeBizDays(sheet);
};

// ---------------------------------------------------------------- 入力シート

/**
 * 入力列を後から増やしたとき (PJマスタの PJ開始時期など)、既存のシートの入力列の後ろに空の列を差し込む。
 * 自動計算列を右にずらして、新しい列定義の位置に合わせる。
 * @param sheet 入力シート
 * @param name 入力シートの名前
 */
const migrateInputColumns = (sheet: Sheet, name: InputSheetName): void => {
  if (sheet.getLastRow() === 0) return;
  /** 自動計算列の見出し */
  const shiftable = new Set(inputSheetColumns(name).filter(({ kind }) => kind !== "input").map(({ label }) => label));
  INPUT_SHEETS[name].inputs.forEach(({ label }, i) => {
    /** 1 行目の見出し */
    const [headers = []] = sheet.getRange(1, 1, 1, sheet.getMaxColumns()).getValues();
    const labels = headers.map((h) => str(h));
    /** この列の見出しがすでにあるか */
    if (labels.includes(label)) return;
    /** この位置の見出し (自動計算列があるときだけ差し込む。見出しを書き換えた列などは触らない) */
    const current = fromNullable(labels.slice(i, i + 1).pop()).getOrElse("");
    if (!shiftable.has(current)) return;
    sheet.insertColumnsBefore(i + 1, 1);
  });
};

/**
 * 入力シートの共通設定 (列・保護・条件付き書式) を行う。
 * @param name 入力シートの名前
 * @param configure シート固有の設定 (入力規則など) を行い、条件付き書式のルールを返す関数
 */
const setupInputSheet = (name: InputSheetName, configure: (sheet: Sheet) => Rule[]): void => {
  const sheet = sheetOf(name);
  migrateInputColumns(sheet, name);
  /** 入力シートの全列 */
  const columns = inputSheetColumns(name);
  applyColumns(sheet, columns);
  protectAutoColumns(sheet, columns);
  ensureFilter(sheet);
  if (sheet.getMaxRows() > 1) {
    sheet.getRange(2, 1, sheet.getMaxRows() - 1, columns.length).clearDataValidations();
  }
  // エラー (赤) → 警告 (黄) の順に優先する
  sheet.setConditionalFormatRules(configure(sheet));
};

/**
 * メンバIDの範囲 (プルダウンの選択肢)。
 * @returns メンバマスタ!A2:A
 */
const memberIds = () => sheetOf(SHEET.MEMBER).getRange("A2:A");
/**
 * PJコードの範囲 (プルダウンの選択肢)。
 * @returns PJマスタ!A2:A
 */
const pjCodes = () => sheetOf(SHEET.PJ).getRange("A2:A");
/**
 * 期間の範囲 (プルダウンの選択肢)。
 * @returns 設定!E2:E
 */
const periodLabels = () => sheetOf(SHEET.SETTINGS).getRange("E2:E");

/** 「メンバマスタ」シート: メンバIDの重複禁止・属性のプルダウン・時間単価のチェック */
const setupMember = () =>
  setupInputSheet(SHEET.MEMBER, (sheet) => {
    columnBody(sheet, 1).setDataValidation(uniqueKey("メンバID"));
    columnBody(sheet, 5).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(["社員", "BP"], true).setAllowInvalid(false).build(),
    );
    columnBody(sheet, 6).setDataValidation(nonNegative(6, "0 以上の数値を入力してください"));
    const lastInput = colLetter(INPUT_SHEETS.メンバマスタ.inputs.length);
    return [
      formulaRule(sheet.getRange(`A2:${lastInput}`), '=AND($A2<>"",COUNTIF($A:$A,$A2)>1)', COLOR.ERROR),
      formulaRule(sheet.getRange("F2:F"), '=AND($A2<>"",$F2="")', COLOR.WARN),
    ];
  });

/**
 * 開始日・終了日の 2 列に、日付だけを許す入力規則を付ける (終了日は開始日より前にできない)。
 * (requireDate は、スクリプトが空欄を書き込んだセルも違反として例外にするため、数式で判定する)
 * @param sheet 入力シート
 * @param startCol 開始日の列番号 (1 始まり)
 * @param what 何の時期か (ヘルプに表示)
 */
const setDateRangeValidation = (sheet: Sheet, startCol: number, what: string): void => {
  /** 開始日・終了日の 2 行目のセル */
  const [start, end] = [startCol, startCol + 1].map((col) => `${colLetter(col)}2`);
  columnBody(sheet, startCol).setDataValidation(
    SpreadsheetApp.newDataValidation()
      .requireFormulaSatisfied(`=OR(${start}="",ISNUMBER(${start}))`)
      .setAllowInvalid(false)
      .setHelpText(`${what}の開始日を日付 (例: 2026/10/01) で入力してください`)
      .build(),
  );
  columnBody(sheet, startCol + 1).setDataValidation(
    SpreadsheetApp.newDataValidation()
      .requireFormulaSatisfied(`=OR(${end}="",AND(ISNUMBER(${end}),OR(NOT(ISNUMBER(${start})),${end}>=${start})))`)
      .setAllowInvalid(false)
      .setHelpText(`${what}の終了日を日付で入力してください (開始日より前にはできません)`)
      .build(),
  );
};

/**
 * 入力シートの列番号 (1 始まり) を、列の key で探す。
 * @param name 入力シートの名前
 * @param key 列の key
 * @returns 列番号
 */
const inputCol = (name: InputSheetName, key: string): number =>
  INPUT_SHEETS[name].inputs.findIndex((c) => c.key === key) + 1;

/** 「PJマスタ」シート: PJコードの重複禁止・見積費用のチェック・PJ開始時期 ≦ PJ終了時期 */
const setupPj = () =>
  setupInputSheet(SHEET.PJ, (sheet) => {
    columnBody(sheet, 1).setDataValidation(uniqueKey("PJコード"));
    columnBody(sheet, 3).setDataValidation(nonNegative(3, "0 以上の数値を入力してください"));
    setDateRangeValidation(sheet, inputCol(SHEET.PJ, "pjStart"), "PJ");
    /** 最後の入力列 (PJ終了時期) の列記号 */
    const lastInput = colLetter(INPUT_SHEETS.PJマスタ.inputs.length);
    return [formulaRule(sheet.getRange(`A2:${lastInput}`), '=AND($A2<>"",COUNTIF($A:$A,$A2)>1)', COLOR.ERROR)];
  });

/** 「PJメンバ割当」シート: PJコード・メンバIDのプルダウン、参加時期の日付チェック、重複・期間エラーを赤、PJ期間外を黄 */
const setupAssign = () =>
  setupInputSheet(SHEET.ASSIGN, (sheet) => {
    columnBody(sheet, 1).setDataValidation(dropdown(pjCodes(), "PJマスタにある PJコードを選んでください"));
    columnBody(sheet, 2).setDataValidation(dropdown(memberIds(), "メンバマスタにあるメンバIDを選んでください"));
    setDateRangeValidation(sheet, inputCol(SHEET.ASSIGN, "joinStart"), "PJ参加");
    /** チェック列 (最後の列) の列記号 */
    const check = colLetter(inputSheetColumns(SHEET.ASSIGN).length);
    /** 条件付き書式の適用範囲 (A 列〜チェック列) */
    const body = sheet.getRange(`A2:${check}`);
    return [
      formulaRule(body, `=OR($${check}2="重複",$${check}2="期間エラー")`, COLOR.ERROR),
      formulaRule(body, `=$${check}2="PJ期間外"`, COLOR.WARN),
    ];
  });

/** 「メンバ工数入力」シート: メンバID・PJコード・期間のプルダウン、工数のチェック、重複を赤・未割当を黄 */
const setupEffort = () =>
  setupInputSheet(SHEET.EFFORT, (sheet) => {
    columnBody(sheet, 1).setDataValidation(dropdown(memberIds(), "メンバマスタにあるメンバIDを選んでください"));
    columnBody(sheet, 2).setDataValidation(dropdown(pjCodes(), "PJマスタにある PJコードを選んでください"));
    columnBody(sheet, 3).setDataValidation(dropdown(periodLabels(), "設定シートの期間から選んでください"));
    /** 工数 (予定・実績) の入力規則のヘルプ */
    const daysHelp = "0 以上の数値 (人日) を入力してください";
    columnBody(sheet, 4).setDataValidation(nonNegative(4, daysHelp));
    columnBody(sheet, 5).setDataValidation(nonNegative(5, daysHelp));
    sheet.setFrozenColumns(3);
    /** 条件付き書式の適用範囲 */
    const body = sheet.getRange("A2:K");
    /** 稼働余裕の列 (マイナスは赤、0 は黄。行全体の色より優先する) */
    const slack = sheet.getRange("F2:F");
    return [
      formulaRule(slack, "=AND(ISNUMBER(F2),F2<0)", COLOR.ERROR, "#cc0000"),
      formulaRule(slack, "=AND(ISNUMBER(F2),F2=0)", COLOR.WARN),
      formulaRule(body, '=$K2="重複"', COLOR.ERROR),
      formulaRule(body, '=$K2="未割当"', COLOR.WARN),
    ];
  });

// ---------------------------------------------------------------- PJ集計

/** 「PJ集計」シート: 集計列の数式と、消化率に応じた条件付き書式を設定する */
const setupPjSummary = (): void => {
  const sheet = sheetOf(SHEET.PJ_SUMMARY);
  applyColumns(sheet, PJ_SUMMARY_COLUMNS);
  ensureFilter(sheet);
  protectWholeSheet(sheet);
  /** 条件付き書式の適用範囲 */
  const body = sheet.getRange("A2:L");
  sheet.setConditionalFormatRules([
    formulaRule(body, '=AND($J2<>"",$J2>1)', COLOR.ERROR),
    formulaRule(body, '=AND($K2<>"",$K2>1)', COLOR.ERROR),
    formulaRule(body, '=AND($K2<>"",$K2>=0.8)', COLOR.WARN),
  ]);
  sheet.getRange(1, 1).setNote("見積費用に対して、予定/実績費用が 80% 以上で黄色、100% 超で赤になります。");
};

// ---------------------------------------------------------------- メンバ稼働状況

/**
 * メンバ × 期間 の表のシートを作り直す (メンバ稼働状況・休暇日数)。
 * A〜B 列はメンバ (メンバID の順)、1 行目は期間、2 行目は営業日数、C3 から右下は cellFormula の値。
 * 2 つのシートは同じ並び (メンバ・期間) なので、条件付き書式で同じ位置のセルを参照できる。
 * @param sheetName シート名
 * @param corner A2 に置く説明 (値の意味)
 * @param cellFormula C3 に置く数式の MAKEARRAY の部分 (m: メンバID の列、p: 期間のラベルの列 を使って書く)
 * @param note A1 に付けるメモ
 * @param rules 値の範囲 (C3 から右下) に付ける条件付き書式を作る関数
 */
const setupMemberMatrix = (
  sheetName: string,
  corner: string,
  cellFormula: string,
  note: string,
  rules: (grid: Range) => Rule[],
): void => {
  const sheet = sheetOf(sheetName);
  sheet.clear();
  /** 期間の数 */
  const periodCount = periodLabels()
    .getValues()
    .filter(([v]) => str(v) !== "").length;
  /** 必要な列数 (期間の数だけ列を確保する。配列数式は足りない列へは展開されないため) */
  const needCols = periodCount + 2;
  if (sheet.getMaxColumns() < needCols) sheet.insertColumnsAfter(sheet.getMaxColumns(), needCols - sheet.getMaxColumns());

  /**
   * メンバマスタの範囲の参照。
   * @param a1 A1 形式の範囲
   * @returns 'メンバマスタ'!a1
   */
  const member = (a1: string) => ref(SHEET.MEMBER, a1);
  /** 設定シートの期間の範囲の参照 */
  const periods = ref(SHEET.SETTINGS, "E2:E");
  sheet.getRange("A1:B2").setValues([
    ["メンバID", "名前"],
    [corner, "営業日数 →"],
  ]);
  sheet.getRange("C1").setFormula(`=TRANSPOSE(FILTER(${periods},${periods}<>""))`);
  sheet.getRange("C2").setFormula(`=TRANSPOSE(FILTER(${ref(SHEET.SETTINGS, "H2:H")},${periods}<>""))`);
  // メンバID の順に並べる (C3 の m と同じ順にすること)
  sheet.getRange("A3").setFormula(`=IFERROR(SORT(FILTER({${member("A2:A")},${member("B2:B")}},${member("A2:A")}<>""),1,TRUE),"")`);
  sheet
    .getRange("C3")
    .setFormula(
      `=IFERROR(LET(m,SORT(FILTER(${member("A2:A")},${member("A2:A")}<>"")),p,FILTER(${periods},${periods}<>""),${cellFormula}),"")`,
    );
  SpreadsheetApp.flush();

  /** 数式の展開後の最終列 */
  const lastCol = Math.max(sheet.getLastColumn(), 3);
  sheet
    .getRange(1, 1, 2, lastCol)
    .setFontWeight("bold")
    .setBackground(COLOR.HEADER_AUTO)
    .setFontColor(COLOR.WHITE)
    .setHorizontalAlignment("center");
  /** メンバ × 期間の値の範囲 (C3 から右下) */
  const grid = sheet.getRange(3, 3, sheet.getMaxRows() - 2, sheet.getMaxColumns() - 2);
  grid.setNumberFormat('0.0;-0.0;"-"').setHorizontalAlignment("right");
  sheet.setColumnWidth(1, 110).setColumnWidth(2, 130);
  sheet.setColumnWidths(3, lastCol - 2, 105);
  sheet.setFrozenRows(2);
  sheet.setFrozenColumns(2);
  sheet.setConditionalFormatRules(rules(grid));
  protectWholeSheet(sheet);
  sheet.getRange("A1").setNote(note);
};

/** 「メンバ稼働状況」シート: メンバ × 期間 の予定工数の合計。稼働できる日数 (営業日数 − 休暇日数) を超えると赤 */
const setupMemberLoad = (): void => {
  /** 同じ位置の「休暇日数」シートのセル (メンバ・期間の並びが同じ) */
  const vacation = `N(INDIRECT("'${SHEET.VACATION_DAYS}'!"&ADDRESS(ROW(),COLUMN())))`;
  setupMemberMatrix(
    SHEET.MEMBER_LOAD,
    "予定工数(人日)",
    `MAKEARRAY(ROWS(m),ROWS(p),LAMBDA(r,c,SUMIFS(${ref(SHEET.EFFORT, "D2:D")},${ref(SHEET.EFFORT, "A2:A")},INDEX(m,r),${ref(SHEET.EFFORT, "C2:C")},INDEX(p,c))))`,
    "期間ごとの予定工数の合計です。稼働できる日数 (営業日数 − 休暇予定の休暇日数) を超えると赤、ちょうど同じなら黄色になります。",
    (grid) => [
      formulaRule(grid, `=AND(ISNUMBER(C3),C$2<>"",C3>C$2-${vacation})`, COLOR.ERROR),
      formulaRule(grid, `=AND(ISNUMBER(C3),C$2<>"",C3>0,C3=C$2-${vacation})`, COLOR.WARN),
    ],
  );
};

/** 「休暇日数」シート: 休暇予定から数えた メンバ × 期間 の休暇日数 (営業日。半休は 0.5) */
const setupVacationDays = (): void => {
  /**
   * 休暇予定の範囲の参照。
   * @param a1 A1 形式の範囲
   * @returns '休暇予定'!a1
   */
  const vac = (a1: string) => ref(SHEET.VACATION, a1);
  /**
   * 設定シートの期間の列 (期間のある行だけ)。
   * @param col 列記号
   * @returns FILTER の式
   */
  const periodCol = (col: string) => `FILTER(${ref(SHEET.SETTINGS, `${col}2:${col}`)},${ref(SHEET.SETTINGS, "E2:E")}<>"")`;
  setupMemberMatrix(
    SHEET.VACATION_DAYS,
    "休暇日数",
    // v: 休暇予定 (メンバID・開始日・終了日・区分)。無ければ どのメンバにも当たらない 1 行
    `LET(ps,${periodCol("F")},pe,${periodCol("G")},` +
      `v,IFERROR(FILTER(${vac("A2:D")},${vac("A2:A")}<>"",ISNUMBER(${vac("B2:B")})),{"",0,0,""}),` +
      `MAKEARRAY(ROWS(m),ROWS(p),LAMBDA(r,c,LET(mem,INDEX(m,r),pfrom,INDEX(ps,c),pto,INDEX(pe,c),` +
      `SUM(MAP(CHOOSECOLS(v,1),CHOOSECOLS(v,2),CHOOSECOLS(v,3),CHOOSECOLS(v,4),LAMBDA(a,s,e,k,` +
      `IF(a<>mem,0,LET(lo,MAX(s,pfrom),hi,MIN(IF(ISNUMBER(e),IF(e<s,s,e),s),pto),` +
      `IF(lo>hi,0,NETWORKDAYS(lo,hi,{${NAMED.HOLIDAYS};${NAMED.COMPANY_HOLIDAYS}})*IF(OR(k="午前半休",k="午後半休"),0.5,1)))))))))))`,
    "休暇予定シートから数えた、期間ごとの休暇日数 (営業日。半休は 0.5 日) です。メンバ稼働状況・稼働余裕・スケジュール表で営業日数から引きます。",
    (grid) => [formulaRule(grid, "=AND(ISNUMBER(C3),C3>0)", COLOR.WARN)],
  );
};

/** 「休暇予定」シート: メンバIDのプルダウン、日付 (設定シートの期間の中) と区分のチェック */
const setupVacation = () =>
  setupInputSheet(SHEET.VACATION, (sheet) => {
    columnBody(sheet, 1).setDataValidation(dropdown(memberIds(), "メンバマスタにあるメンバIDを選んでください"));
    /** 設定シートの期間の最初の日・最後の日 (入力規則の数式から他のシートを見るため INDIRECT を使う) */
    const first = `MIN(INDIRECT("'${SHEET.SETTINGS}'!F2:F"))`;
    const last = `MAX(INDIRECT("'${SHEET.SETTINGS}'!G2:G"))`;
    columnBody(sheet, 2).setDataValidation(
      SpreadsheetApp.newDataValidation()
        .requireFormulaSatisfied(`=OR(B2="",AND(ISNUMBER(B2),B2>=${first},B2<=${last}))`)
        .setAllowInvalid(false)
        .setHelpText("休暇開始日を、設定シートの期間の中の日付 (例: 2026/12/28) で入力してください")
        .build(),
    );
    columnBody(sheet, 3).setDataValidation(
      SpreadsheetApp.newDataValidation()
        .requireFormulaSatisfied(`=OR(C2="",AND(ISNUMBER(C2),C2<=${last},OR(NOT(ISNUMBER(B2)),C2>=B2)))`)
        .setAllowInvalid(false)
        .setHelpText("休暇終了日を、休暇開始日以降・設定シートの期間の中の日付で入力してください (1 日だけなら空欄)")
        .build(),
    );
    columnBody(sheet, 4).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList([...VACATION_KINDS], true).setAllowInvalid(false).build(),
    );
    /** チェック列 (最後の列) の列記号 */
    const check = colLetter(inputSheetColumns(SHEET.VACATION).length);
    /** 条件付き書式の適用範囲 (A 列〜チェック列) */
    const body = sheet.getRange(`A2:${check}`);
    return [
      formulaRule(body, `=OR($${check}2="重複",$${check}2="日付エラー",$${check}2="開始日なし")`, COLOR.ERROR),
      formulaRule(body, `=OR($${check}2="期間外",$${check}2="半休は1日")`, COLOR.WARN),
    ];
  });

// ---------------------------------------------------------------- 全体

/** 空の既定シート (シート1) を消す */
const removeDefaultSheet = (): void => {
  ["シート1", "Sheet1"].forEach((name) =>
    getSheet(name)
      .filter((sheet) => sheet.getLastRow() === 0 && ss().getNumSheets() > 1)
      .ifSome((sheet) => ss().deleteSheet(sheet)),
  );
};

/** シートの並び順 */
const ORDER = [
  SHEET.PANEL,
  SHEET.SETTINGS,
  SHEET.MEMBER,
  SHEET.PJ,
  SHEET.ASSIGN,
  SHEET.EFFORT,
  SHEET.VACATION,
  SHEET.PJ_SUMMARY,
  SHEET.MEMBER_LOAD,
  SHEET.VACATION_DAYS,
  SHEET.SCHEDULE,
];

/** シートの並び順を ORDER にそろえる */
const arrangeSheets = (): void => {
  ORDER.forEach((name, i) =>
    getSheet(name).ifSome((sheet) => {
      // activate() だけでは同じ実行の中で反映されず、別のシートが動くことがあるので
      // setActiveSheet + flush で確実に切り替えてから動かす
      ss().setActiveSheet(sheet);
      SpreadsheetApp.flush();
      ss().moveActiveSheet(i + 1);
    }),
  );
};

/** 初期設定: すべてのシートを作成・設定し、並び順をそろえる (データは消さない) */
export const setupAll = (): void => {
  // 廃止した CSV 取り込みの仕組み (取込行の保護・控えのシート・取込担当者・取込ID などの列) を取り除く
  removeImportLocks();
  setupSettings();
  setupMember();
  setupPj();
  setupAssign();
  // 空欄の参加時期に PJ開始時期・PJ終了時期を入れる (手入力の行だけ)
  fillAssignDates();
  // 休暇予定・休暇日数は、メンバ工数入力 (稼働余裕) とメンバ稼働状況が参照するので先に作る
  setupVacation();
  setupVacationDays();
  setupEffort();
  setupPjSummary();
  setupMemberLoad();
  setupPanel();
  removeDefaultSheet();
  arrangeSheets();
  getSheet(SHEET.PANEL).ifSome((sheet) => sheet.activate());
};

/** 期間を追加したあと、期間の数に依存するシートを作り直す */
export const afterPeriodsChanged = (): void => {
  setupVacationDays();
  setupMemberLoad();
};
