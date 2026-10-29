/**
 * 「設定」シートの期間・祝日・営業日数。
 *   E 列: 期間 (2026年10月前半 など。前半 = 1〜15 日、後半 = 16 日〜月末)
 *   F / G 列: 開始日 / 終了日 (=DATE(...) の数式で書くので、スクリプトのタイムゾーンに左右されない)
 *   H 列: 営業日数 (=NETWORKDAYS(開始日, 終了日, {祝日; 会社休日}))
 *   J / K 列: 祝日 / 祝日名 (Google カレンダー「日本の祝日」から取得)
 *   M / N 列: 会社休日 / メモ (手入力。祝日の取り直しでは消えない)
 */
import { fromNullable, fromPredicate } from "../shared/maybe";
import type { PeriodDef } from "../shared/types";
import { NAMED, SHEET } from "./layout";
import { getSheet, ss, str, type Sheet } from "./sheet";

/** Google カレンダー「日本の祝日」のカレンダー ID */
const HOLIDAY_CALENDAR_ID = "ja.japanese#holiday@group.v.calendar.google.com";
/** 期間が 1 つも無いときに作り始める年月 */
export const FIRST_PERIOD = { year: 2026, month: 10 };
/** 初期設定で作る期間の月数 */
export const INITIAL_MONTHS = 12;

/** 期間の列 (E 列) */
const PERIOD_COL = 5;
/** 期間の 1 行目の行番号 (1 行目は見出し) */
const FIRST_ROW = 2;

/**
 * 日付の数式を作る。
 * @param y 年
 * @param m 月
 * @param d 日
 * @returns =DATE(y,m,d)
 */
const dateFormula = (y: number | string, m: number | string, d: number | string) => `=DATE(${y},${m},${d})`;

/**
 * Date 型かどうか (型ガード)。
 * @param v セルの値
 * @returns Date なら true
 */
const isDate = (v: unknown): v is Date => Object.prototype.toString.call(v) === "[object Date]";

/**
 * スプレッドシートのタイムゾーン。
 * @returns タイムゾーン (Asia/Tokyo など)
 */
const tz = () => ss().getSpreadsheetTimeZone();

/**
 * 期間の行数。
 * @param sheet 設定シート
 * @returns E 列で値のある行の数
 */
const periodCount = (sheet: Sheet): number =>
  sheet
    .getRange(FIRST_ROW, PERIOD_COL, sheet.getMaxRows() - 1, 1)
    .getValues()
    .filter(([v]) => str(v) !== "").length;

/**
 * 営業日数の数式を全期間に書き直す。
 * @param sheet 設定シート
 */
export const writeBizDays = (sheet: Sheet): void => {
  const count = periodCount(sheet);
  if (count === 0) return;
  /** H 列に書く NETWORKDAYS の数式 (期間ごと) */
  const formulas = Array.from({ length: count }, (_, i) => [
    `=NETWORKDAYS(F${i + FIRST_ROW},G${i + FIRST_ROW},{${NAMED.HOLIDAYS};${NAMED.COMPANY_HOLIDAYS}})`,
  ]);
  sheet.getRange(FIRST_ROW, 8, count, 1).setFormulas(formulas);
};

/**
 * Google カレンダー「日本の祝日」から、期間の範囲内の祝日を書き込む (記念日は除く)。
 * @param sheet 設定シート
 */
export const writeHolidays = (sheet: Sheet): void => {
  SpreadsheetApp.flush();
  /** 期間の開始日・終了日 (ミリ秒) */
  const dates = sheet
    .getRange("F2:G")
    .getValues()
    .flat()
    .filter(isDate)
    .map((d) => d.getTime());
  if (dates.length === 0) return;
  /** 祝日を探す範囲の開始 (最初の期間の開始日) */
  const from = new Date(Math.min(...dates));
  /** 祝日を探す範囲の終了 (最後の期間の終了日の翌日) */
  const to = new Date(Math.max(...dates) + 24 * 60 * 60 * 1000);

  fromNullable(CalendarApp.getCalendarById(HOLIDAY_CALENDAR_ID)).match({
    none: () =>
      ss().toast("祝日カレンダーを取得できませんでした。設定シートの「祝日」列に手入力してください。", "課題管理表V2", 10),
    some: (cal) => {
      /** 範囲内のすべての予定 (記念日を含む) */
      const events = cal.getEvents(from, to);
      /** 祝日の予定 (このカレンダーにはクリスマス・節分などの記念日も含まれるため、説明が「祝日」のものだけを使う) */
      const holidays = fromPredicate(
        events.filter((e) => e.getDescription().startsWith("祝日")),
        (list) => list.length > 0,
      ).getOrElse(events);
      /** J / K 列に書く [日付の数式, 祝日名] */
      const rows = holidays.map((e) => {
        const [y, m, d] = Utilities.formatDate(e.getAllDayStartDate(), tz(), "yyyy-M-d").split("-");
        return [dateFormula(y, m, d), e.getTitle()];
      });
      sheet.getRange("J2:K").clearContent();
      if (rows.length > 0) sheet.getRange(2, 10, rows.length, 2).setValues(rows);
    },
  });
};

/**
 * 期間を月単位で追加する (前半: 1〜15 日 / 後半: 16 日〜月末)。
 * @param sheet 設定シート
 * @param count 追加する月数
 */
export const addMonths = (sheet: Sheet, count: number): void => {
  /** 最後の期間の行番号 (期間が無ければ 1) */
  const lastRow = periodCount(sheet) + 1;
  /** 追加する最初の年月 (最後の期間の翌月。期間が無ければ FIRST_PERIOD) */
  const start = fromPredicate(lastRow, (row) => row > 1)
    .map((row) => sheet.getRange(row, 7).getValue())
    .filter(isDate)
    .map((lastEnd) => {
      const [y, m] = Utilities.formatDate(lastEnd, tz(), "yyyy-M").split("-").map(Number);
      return m === 12 ? { year: y + 1, month: 1 } : { year: y, month: m + 1 };
    })
    .getOrElse(FIRST_PERIOD);

  /** E〜G 列に書く [期間, 開始日の数式, 終了日の数式] (1 か月につき前半・後半の 2 行) */
  const rows = Array.from({ length: count }).flatMap((_, i) => {
    /** start からの通算月 (0 始まり) */
    const total = start.month - 1 + i;
    const y = start.year + Math.floor(total / 12);
    const m = (total % 12) + 1;
    return [
      [`${y}年${m}月前半`, dateFormula(y, m, 1), dateFormula(y, m, 15)],
      [`${y}年${m}月後半`, dateFormula(y, m, 16), `=EOMONTH(DATE(${y},${m},1),0)`],
    ];
  });
  sheet.getRange(lastRow + 1, PERIOD_COL, rows.length, 3).setValues(rows);
  writeBizDays(sheet);
  writeHolidays(sheet);
};

/** 営業日数付きの期間 */
export type PeriodWithDays = PeriodDef & {
  /** 営業日数 (設定シートの H 列) */
  bizDays: number;
};

/**
 * 設定シートの期間一覧。
 * @returns 期間 (ラベル・開始日・終了日・営業日数)。設定シートが無ければ空配列
 */
export const readPeriods = (): PeriodWithDays[] =>
  getSheet(SHEET.SETTINGS)
    .map((sheet) => {
      const count = periodCount(sheet);
      return count === 0 ? [] : sheet.getRange(FIRST_ROW, PERIOD_COL, count, 4).getValues();
    })
    .getOrElse([])
    .filter(([label, start, end]) => str(label) !== "" && isDate(start) && isDate(end))
    .map(([label, start, end, bizDays]) => ({
      label: str(label),
      start: Utilities.formatDate(start as Date, tz(), "yyyy-MM-dd"),
      end: Utilities.formatDate(end as Date, tz(), "yyyy-MM-dd"),
      bizDays: Number(bizDays) || 0,
    }));

/**
 * 設定シートの祝日 (J 列) と会社休日 (M 列)。
 * @returns 休日 (yyyy-MM-dd) の集合
 */
export const readHolidays = (): Set<string> =>
  new Set(
    getSheet(SHEET.SETTINGS)
      .map((sheet) =>
        sheet.getMaxRows() < 2
          ? []
          : [10, 13].flatMap((col) =>
              sheet
                .getRange(2, col, sheet.getMaxRows() - 1, 1)
                .getValues()
                .map(([v]) => v),
            ),
      )
      .getOrElse([])
      .filter(isDate)
      .map((d) => Utilities.formatDate(d, tz(), "yyyy-MM-dd")),
  );
