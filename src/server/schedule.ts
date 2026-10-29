/**
 * スケジュール表シートの作成。
 * メンバ × PJ × 期間 の予定工数・実績工数 (人日) と、メンバごとの合計・稼働率 (予定 ÷ 営業日数) を並べる。
 * 元データ (メンバ工数入力など) を変えたら、メニュー「スケジュール表を更新」で作り直す。
 * (PJメンバ割当・メンバ工数入力に CSV を取り込んだときは自動で作り直す)
 */
import { fromNullable } from "../shared/maybe";
import { COLOR, SHEET } from "./layout";
import { readHolidays, readPeriods } from "./periods";
import { vacationDaysByMember } from "../shared/vacation";
import { buildSchedule, splitPeriodLabel, type ScheduleRow } from "./scheduleModel";
import { ensureSheet, getDataRows, ss, str } from "./sheet";

/** 見出しの行数 (タイトル・月・前半/後半・営業日数・列見出し) */
const HEADER_ROWS = 5;
/** 期間より左の固定列の数 (メンバID, 名前, PJコード, PJ名, 区分, 期間合計) */
const FIXED_COLS = 6;

/** スケジュール表の背景色 */
const BG = {
  /** 見出し */
  header: "#dbe5f1",
  /** 予定の行 */
  plan: COLOR.WHITE,
  /** 実績の行 */
  actual: "#f8f9fa",
  /** 合計の行 */
  total: "#e8f0fe",
  /** 稼働率の行 */
  rate: "#e8f0fe",
  /** 割当の無い組み合わせの行 */
  unassigned: COLOR.WARN,
  /** 営業日数を超えた期間 */
  over: COLOR.ERROR,
  /** 営業日数ちょうどの期間 */
  full: COLOR.WARN,
} as const;

/**
 * セルの値を数値にする (カンマ区切りも可。数値にできなければ 0)。
 * @param v セルの値
 * @returns 数値
 */
const num = (v: unknown): number => {
  const n = Number(str(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/**
 * 日付のセルの値を yyyy-MM-dd にする。
 * @param v セルの値
 * @returns yyyy-MM-dd (日付でなければ空文字)
 */
const ymd = (v: unknown): string =>
  Object.prototype.toString.call(v) === "[object Date]"
    ? Utilities.formatDate(v as Date, ss().getSpreadsheetTimeZone(), "yyyy-MM-dd")
    : "";

/**
 * スケジュール表の元データを各シートから読み込む (キーが空の行は除く)。
 * @returns 期間・メンバ・PJ・割当・工数
 */
const readInput = () => {
  /** 設定シートの期間 */
  const periods = readPeriods();
  /** メンバマスタ (メンバID・名前) */
  const members = getDataRows(SHEET.MEMBER, 2)
    .map(([id, name]) => ({ id: str(id).trim(), name: str(name) }))
    .filter(({ id }) => id !== "");
  /** PJマスタ (PJコード・PJ名) */
  const pjs = getDataRows(SHEET.PJ, 2)
    .map(([code, name]) => ({ code: str(code).trim(), name: str(name) }))
    .filter(({ code }) => code !== "");
  /** PJメンバ割当 */
  const assigns = getDataRows(SHEET.ASSIGN, 2)
    .map(([pjCd, memberId]) => ({ pjCd: str(pjCd).trim(), memberId: str(memberId).trim() }))
    .filter(({ pjCd, memberId }) => pjCd !== "" && memberId !== "");
  /** メンバ工数入力 */
  const efforts = getDataRows(SHEET.EFFORT, 5)
    .map(([memberId, pjCd, period, plan, actual]) => ({
      memberId: str(memberId).trim(),
      pjCd: str(pjCd).trim(),
      period: str(period).trim(),
      plan: num(plan),
      actual: num(actual),
    }))
    .filter(({ memberId, pjCd }) => memberId !== "" && pjCd !== "");
  /** 休暇予定 (メンバ × 期間 の休暇日数にする) */
  const vacationRows = getDataRows(SHEET.VACATION, 4)
    .map(([memberId, start, end, kind]) => ({
      memberId: str(memberId).trim(),
      start: ymd(start),
      end: ymd(end),
      kind: str(kind).trim(),
    }))
    .filter(({ memberId, start }) => memberId !== "" && start !== "");
  const vacations = vacationDaysByMember(vacationRows, periods, readHolidays());
  return { periods, members, pjs, assigns, efforts, vacations };
};

/**
 * メンバ合計 (予定・実績)・稼働率の行か。
 * @param row スケジュール表の行
 * @returns 合計・稼働率の行なら true
 */
const isTotal = ({ kind }: ScheduleRow) =>
  kind === "totalPlan" || kind === "totalActual" || kind === "vacation" || kind === "rate";

/**
 * 行の背景色。
 * @param row スケジュール表の行
 * @returns 背景色 (未割当 → 実績 → 合計 → 予定 の順に判定)
 */
const rowBackground = (row: ScheduleRow): string =>
  row.unassigned ? BG.unassigned : row.kind === "actual" ? BG.actual : isTotal(row) ? BG.total : BG.plan;

/**
 * 期間のセルの背景 (メンバの予定合計・稼働率が営業日数を超えたら赤、ちょうどなら黄)。
 * @param row スケジュール表の行
 * @param value セルの値 (工数または稼働率)
 * @param bizDays その期間の稼働できる日数 (営業日数 − 休暇日数)
 * @returns 背景色
 */
const cellBackground = (row: ScheduleRow, value: number, bizDays: number): string => {
  /** 行の背景色 (超過・ちょうどでないときに使う) */
  const base = rowBackground(row);
  if (row.kind === "totalPlan" && bizDays > 0) return value > bizDays ? BG.over : value > 0 && value === bizDays ? BG.full : base;
  if (row.kind === "rate") return value > 1 ? BG.over : value === 1 ? BG.full : base;
  return base;
};

/**
 * スケジュール表シートを作り直す。
 * @param options.silent true なら完了・エラーのメッセージを出さない (CSV 取り込み後の自動更新用)
 */
export const buildScheduleSheet = ({ silent }: { silent: boolean } = { silent: false }): void => {
  /** スケジュール表の元データ */
  const input = readInput();
  const { periods } = input;
  if (periods.length === 0) {
    if (!silent) SpreadsheetApp.getUi().alert("設定シートに期間がありません。先に「初期設定」を実行してください。");
    return;
  }
  /** スケジュール表の行 */
  const rows = buildSchedule(input);
  const sheet = ensureSheet(SHEET.SCHEDULE);
  /** 表の列数 */
  const width = FIXED_COLS + periods.length;
  /** 表の行数 (見出しを含む) */
  const height = HEADER_ROWS + rows.length;

  // 作り直す (結合・フィルタ・保護・書式も消す)
  fromNullable(sheet.getFilter()).ifSome((filter) => filter.remove());
  sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach((p) => p.remove());
  sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns()).breakApart();
  sheet.clear();
  sheet.setConditionalFormatRules([]);
  if (sheet.getMaxColumns() < width) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  if (sheet.getMaxRows() < height + 10) sheet.insertRowsAfter(sheet.getMaxRows(), height + 10 - sheet.getMaxRows());

  /** 期間のラベルを月と前半・後半に分けたもの */
  const labels = periods.map(({ label }) => splitPeriodLabel(label));
  /** 期間ごとの営業日数 */
  const bizDays = periods.map(({ bizDays: days }) => days);
  /** 更新日時 (タイトルに表示) */
  const updatedAt = Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy/MM/dd HH:mm");
  /**
   * 行を表の列数まで空欄で埋める。
   * @param cells 行の値
   * @returns 表の列数にそろえた行
   */
  const pad = (cells: (string | number)[]) => [...cells, ...Array<string>(width - cells.length).fill("")];

  /** 見出しの 5 行 (タイトル・月・前半/後半・営業日数・列見出し) */
  const header: (string | number)[][] = [
    pad([`スケジュール表 (単位: 人日)　更新: ${updatedAt}`]),
    ["", "", "", "", "", "", ...labels.map(({ month }) => month)],
    ["", "", "", "", "", "", ...labels.map(({ half }) => half)],
    ["", "", "", "", "営業日数", bizDays.reduce((a, b) => a + b, 0), ...bizDays],
    ["メンバID", "名前", "PJコード", "PJ名", "区分", "期間合計", ...periods.map(({ label }) => label)],
  ];
  /** データ行の値 */
  const body = rows.map((row) => [
    row.memberId,
    row.memberName,
    row.pjCd,
    row.unassigned ? `${row.pjName} (未割当)` : row.pjName,
    row.label,
    row.total,
    ...row.cells,
  ]);
  sheet.getRange(1, 1, height, width).setValues([...header, ...body]);

  // 表示形式
  sheet.getRange(1, 1, height, width).setFontSize(10).setVerticalAlignment("middle");
  sheet.getRange(1, 1).setFontSize(12).setFontWeight("bold");
  sheet.getRange(2, FIXED_COLS + 1, 3, periods.length).setHorizontalAlignment("center");
  sheet.getRange(4, FIXED_COLS, 1, periods.length + 1).setNumberFormat("0");
  sheet.getRange(HEADER_ROWS, 1, 1, width).setFontWeight("bold").setHorizontalAlignment("center");
  sheet.getRange(2, 1, HEADER_ROWS - 1, width).setBackground(BG.header).setFontWeight("bold");

  if (rows.length > 0) {
    /** 工数の表示形式 (0 は空欄) */
    const daysFormat = '0.0#;-0.0#;""';
    /** 期間合計・期間の列の表示形式 (稼働率は %、合計は 0 を「-」) */
    const formats = rows.map((row) =>
      Array<string>(periods.length + 1).fill(row.kind === "rate" ? '0%;-0%;"-"' : isTotal(row) ? '0.0#;-0.0#;"-"' : daysFormat),
    );
    sheet.getRange(HEADER_ROWS + 1, FIXED_COLS, rows.length, periods.length + 1).setNumberFormats(formats);

    /** データ行の背景色 */
    const backgrounds = rows.map((row) => [
      ...Array<string>(FIXED_COLS).fill(rowBackground(row)),
      ...row.cells.map((value, i) =>
        cellBackground(row, value, fromNullable((row.capacity ?? bizDays).slice(i, i + 1).pop()).getOrElse(0)),
      ),
    ]);
    sheet.getRange(HEADER_ROWS + 1, 1, rows.length, width).setBackgrounds(backgrounds);
    sheet
      .getRange(HEADER_ROWS + 1, 1, rows.length, width)
      .setFontWeights(rows.map((row) => Array<"bold" | "normal">(width).fill(isTotal(row) ? "bold" : "normal")))
      .setFontColors(rows.map((row) => Array<string>(width).fill(row.kind === "actual" ? "#5f6368" : "#000000")));

    // メンバの区切りに太線
    rows.forEach((row, i) => {
      if (row.firstOfMember) {
        sheet
          .getRange(HEADER_ROWS + 1 + i, 1, 1, width)
          .setBorder(true, null, null, null, null, null, "#5f6368", SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
      }
    });
  }

  // 月の見出しを結合
  labels.forEach(({ month }, i) => {
    /** 前の期間の月 */
    const prev = fromNullable(labels.slice(i - 1, i).pop()).map((l) => l.month);
    /** 次の期間の月 */
    const next =fromNullable(labels.slice(i + 1, i + 2).pop()).map((l) => l.month);
    if (i > 0 && prev.getOrElse("") === month) return;
    if (next.getOrElse("") === month) sheet.getRange(2, FIXED_COLS + 1 + i, 1, 2).merge();
  });

  sheet.getRange(1, 1, height, width).setBorder(null, null, null, null, true, true, "#d9d9d9", SpreadsheetApp.BorderStyle.SOLID);
  sheet.setColumnWidths(1, 2, 100).setColumnWidth(3, 90).setColumnWidth(4, 180).setColumnWidth(5, 90).setColumnWidth(6, 75);
  sheet.setColumnWidths(FIXED_COLS + 1, periods.length, 72);
  sheet.setFrozenRows(HEADER_ROWS);
  sheet.setFrozenColumns(FIXED_COLS);
  if (rows.length > 0) sheet.getRange(HEADER_ROWS, 1, rows.length + 1, width).createFilter();
  sheet.protect().setDescription("スケジュール表 (自動作成)").setWarningOnly(true);
  sheet
    .getRange(1, 1)
    .setNote(
      "メニュー「課題管理表V2 > スケジュール表を更新」で作り直します。\n" +
        "メンバの予定合計が営業日数を超えると赤、ちょうど同じなら黄色。\n" +
        "PJ名に (未割当) が付いた行は、PJメンバ割当に無い組み合わせに工数が入っています。",
    );

  if (!silent) ss().toast(`スケジュール表を更新しました (${rows.length} 行)。`, "課題管理表V2", 5);
};
