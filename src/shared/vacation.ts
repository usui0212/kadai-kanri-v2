/**
 * 休暇予定から、メンバ × 期間 の休暇日数 (営業日) を数える (シートには触らない純粋な処理)。
 * スプレッドシート上の「休暇日数」シート・休暇予定の「休暇日数」列の数式と同じ数え方:
 * - 休暇開始日〜休暇終了日 (空欄・開始日より前なら開始日だけ) のうち、土日・祝日・会社休日を除いた日数
 * - 区分が午前半休・午後半休なら 0.5 倍
 * - 期間の中の日だけを数える
 */
import type { PeriodDef } from "./types";

/** 休暇予定の 1 行 */
export type Vacation = {
  /** メンバID */
  memberId: string;
  /** 休暇開始日 (yyyy-MM-dd) */
  start: string;
  /** 休暇終了日 (yyyy-MM-dd。空文字なら開始日) */
  end: string;
  /** 区分 (全日 / 午前半休 / 午後半休。空文字は全日) */
  kind: string;
};

/** 1 日のミリ秒 */
const DAY = 24 * 60 * 60 * 1000;

/**
 * yyyy-MM-dd を UTC の 0 時のミリ秒にする (タイムゾーンに左右されないよう UTC で数える)。
 * @param ymd yyyy-MM-dd
 * @returns ミリ秒 (形式が違えば NaN)
 */
const toTime = (ymd: string): number => {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

/**
 * ミリ秒を yyyy-MM-dd にする。
 * @param time UTC の 0 時のミリ秒
 * @returns yyyy-MM-dd
 */
const toYmd = (time: number): string => new Date(time).toISOString().slice(0, 10);

/**
 * 営業日数 (両端を含む。土日と休日を除く)。
 * @param start 開始日 (yyyy-MM-dd)
 * @param end 終了日 (yyyy-MM-dd)
 * @param holidays 休日 (祝日・会社休日。yyyy-MM-dd)
 * @returns 営業日数 (開始日 > 終了日なら 0)
 */
export const countBizDays = (start: string, end: string, holidays: ReadonlySet<string>): number => {
  const from = toTime(start);
  const to = toTime(end);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return 0;
  return Array.from({ length: Math.round((to - from) / DAY) + 1 }, (_, i) => from + i * DAY).filter((t) => {
    const day = new Date(t).getUTCDay();
    return day !== 0 && day !== 6 && !holidays.has(toYmd(t));
  }).length;
};

/**
 * メンバ × 期間 の休暇日数。
 * @param vacations 休暇予定
 * @param periods 設定シートの期間 (この順に並べる)
 * @param holidays 休日 (祝日・会社休日。yyyy-MM-dd)
 * @returns メンバID → 期間の順の休暇日数
 */
export const vacationDaysByMember = (
  vacations: readonly Vacation[],
  periods: readonly PeriodDef[],
  holidays: ReadonlySet<string>,
): Map<string, number[]> =>
  vacations
    .filter(({ memberId, start }) => memberId !== "" && Number.isFinite(toTime(start)))
    .reduce((acc, { memberId, start, end, kind }) => {
      /** 休暇の最終日 (空欄・開始日より前なら開始日) */
      const last = end !== "" && Number.isFinite(toTime(end)) && end >= start ? end : start;
      /** 1 日あたりの日数 (半休は 0.5) */
      const unit = kind === "午前半休" || kind === "午後半休" ? 0.5 : 1;
      /** 期間ごとの休暇日数 */
      const days = periods.map((p) => {
        const from = start > p.start ? start : p.start;
        const to = last < p.end ? last : p.end;
        return from > to ? 0 : countBizDays(from, to, holidays) * unit;
      });
      const current = acc.get(memberId) ?? periods.map(() => 0);
      acc.set(
        memberId,
        current.map((v, i) => Math.round((v + (days[i] ?? 0)) * 100) / 100),
      );
      return acc;
    }, new Map<string, number[]>());
