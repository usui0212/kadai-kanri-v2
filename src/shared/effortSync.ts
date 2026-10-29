/**
 * PJメンバ割当 → メンバ工数入力 の行の同期の計画を立てる (シートには触らない純粋な処理)。
 * - 割り当てたメンバ × PJ × 今の期間から先の期間 の行が無ければ、空の行 (工数は空欄) を足す
 * - 参加時期 (PJ参加開始時期〜PJ参加終了時期) が入っていれば、その期間に重なる期間の行だけを足す
 * - 割当から外れた メンバ × PJ (または参加時期の外の期間) の手入力の行のうち、予定工数・実績工数がどちらも空の行を消す
 * - CSV で取り込んだ行 (取込ID のある行) には触らない
 * - 変更があったときは、手入力の行を メンバID → PJコード → 期間 の順に並べ直す
 */
import { INPUT_SHEETS } from "./sheets";
import { rowComparator } from "./sortRows";
import type { CellValue, ExistingRow } from "./importPlan";
import type { PeriodDef } from "./types";

/** PJメンバ割当の 1 行 */
export type Assignment = {
  /** PJコード */
  pjCd: string;
  /** メンバID */
  memberId: string;
  /** PJ参加開始時期 (yyyy-MM-dd。空欄・省略は制限なし) */
  start?: string;
  /** PJ参加終了時期 (yyyy-MM-dd。空欄・省略は制限なし) */
  end?: string;
};

/** 同期の計画への入力 */
export type EffortSyncInput = {
  /** PJメンバ割当の行 */
  assignments: readonly Assignment[];
  /** 設定シートの全期間のラベル (並べ替えの順番に使う) */
  periodLabels: readonly string[];
  /** 行を作る期間のラベル (今の期間から先) */
  targetPeriods: readonly string[];
  /** メンバ工数入力の行 (入力列の値 [メンバID, PJコード, 期間, 予定工数, 実績工数] と取込ID) */
  rows: readonly ExistingRow[];
  /** 期間の開始日・終了日 (参加時期との重なりの判定に使う。省略すると参加時期は見ない) */
  periodRanges?: readonly PeriodDef[];
};

/** 同期の計画 */
export type EffortSyncPlan = {
  /** 変更があるか (無ければシートに書き込まない) */
  changed: boolean;
  /** 同期後の手入力の行 (入力列の値。並べ替え済み) */
  manual: CellValue[][];
  /** 足した行の数 */
  added: number;
  /** 消した行の数 */
  removed: number;
};

/**
 * セルの値を前後の空白を除いた文字列にする。
 * @param v セルの値
 * @returns 文字列 (null / undefined は空文字)
 */
const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());

/**
 * メンバ × PJ × 期間 のキー。
 * @param values 入力列の値
 * @returns U+001F でつないだ文字列
 */
const rowKey = (values: readonly unknown[]) => values.slice(0, 3).map(text).join("\u001f");

/**
 * 同期の計画を立てる。
 * @param input 割当・期間・メンバ工数入力の行
 * @returns 同期後の手入力の行と件数
 */
export const planEffortSync = ({ assignments, periodLabels, targetPeriods, rows, periodRanges = [] }: EffortSyncInput): EffortSyncPlan => {
  /** 割当のある メンバ × PJ (空欄の行は除く) */
  const assigned = assignments
    .map(({ pjCd, memberId, start, end }) => ({ pjCd: text(pjCd), memberId: text(memberId), start: text(start), end: text(end) }))
    .filter(({ pjCd, memberId }) => pjCd !== "" && memberId !== "");
  /** 期間のラベル → 開始日・終了日 */
  const rangeOf = new Map(periodRanges.map((p) => [p.label, p]));
  /**
   * 割当の参加時期と期間が重なるか (参加時期が空欄・期間の日付が分からなければ重なるとみなす)。
   * @param assignment 割当
   * @param period 期間のラベル
   * @returns 重なるなら true
   */
  const overlaps = ({ start, end }: { start: string; end: string }, period: string): boolean => {
    const range = rangeOf.get(period);
    if (range === undefined) return true;
    return (start === "" || range.end >= start) && (end === "" || range.start <= end);
  };
  /**
   * メンバ × PJ × 期間 が、どれかの割当の参加時期に入っているか。
   * @param memberId メンバID
   * @param pjCd PJコード
   * @param period 期間のラベル
   * @returns 入っていれば true
   */
  const inAssignment = (memberId: string, pjCd: string, period: string) =>
    assigned.some((a) => a.memberId === memberId && a.pjCd === pjCd && overlaps(a, period));

  /** 値のある手入力の行 */
  const manualRows = rows.filter(({ importId, values }) => text(importId) === "" && values.some((v) => text(v) !== ""));
  /**
   * 消す行か (割当から外れた メンバ × PJ で、工数が両方空)。
   * @param values 入力列の値
   * @returns 消すなら true
   */
  const isRemovable = (values: readonly unknown[]) => {
    const [memberId, pjCd, period, plan, actual] = values.map(text);
    return memberId !== "" && pjCd !== "" && !inAssignment(memberId, pjCd, period) && plan === "" && actual === "";
  };
  /** 残す手入力の行 */
  const kept = manualRows.filter(({ values }) => !isRemovable(values));

  /** 残る行 (取り込み行 + 残す手入力の行) のキー */
  const existingKeys = new Set([
    ...rows.filter(({ importId }) => text(importId) !== "").map(({ values }) => rowKey(values)),
    ...kept.map(({ values }) => rowKey(values)),
  ]);
  /** 足す行 (同じ割当が 2 行あっても 1 回だけ) */
  const added: CellValue[][] = [];
  assigned.forEach((assignment) =>
    targetPeriods.filter((period) => overlaps(assignment, period)).forEach((period) => {
      const { memberId, pjCd } = assignment;
      const values: CellValue[] = [memberId, pjCd, period, "", ""];
      const key = rowKey(values);
      if (existingKeys.has(key)) return;
      existingKeys.add(key);
      added.push(values);
    }),
  );

  /** 同期後の手入力の行 (メンバID → PJコード → 期間 の順。shared/sortRows.ts) */
  const manual = [...kept.map(({ values }) => values.map((v) => (typeof v === "number" ? v : text(v)))), ...added].sort(
    rowComparator(INPUT_SHEETS.メンバ工数入力, periodLabels),
  );

  /** 消した行の数 */
  const removed = manualRows.length - kept.length;
  return { changed: added.length > 0 || removed > 0, manual, added: added.length, removed };
};
