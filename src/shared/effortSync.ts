/**
 * PJメンバ割当 → メンバ工数入力 の行の同期の計画を立てる (シートには触らない純粋な処理)。
 * - 割り当てたメンバ × PJ × 今の期間から先の期間 の行が無ければ、空の行 (工数は空欄) を足す
 * - 割当から外れた メンバ × PJ の手入力の行のうち、予定工数・実績工数がどちらも空の行を消す
 * - CSV で取り込んだ行 (取込ID のある行) には触らない
 * - 変更があったときは、手入力の行を メンバID → PJコード → 期間 の順に並べ直す
 */
import { naturalCompare } from "./sheets";
import type { CellValue, ExistingRow } from "./importPlan";

/** PJメンバ割当の 1 行 */
export type Assignment = {
  /** PJコード */
  pjCd: string;
  /** メンバID */
  memberId: string;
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
 * メンバ × PJ のキー。
 * @param memberId メンバID
 * @param pjCd PJコード
 * @returns U+001F でつないだ文字列
 */
const pairKey = (memberId: string, pjCd: string) => `${memberId}\u001f${pjCd}`;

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
export const planEffortSync = ({ assignments, periodLabels, targetPeriods, rows }: EffortSyncInput): EffortSyncPlan => {
  /** 割当のある メンバ × PJ (空欄の行は除く) */
  const assigned = assignments
    .map(({ pjCd, memberId }) => ({ pjCd: text(pjCd), memberId: text(memberId) }))
    .filter(({ pjCd, memberId }) => pjCd !== "" && memberId !== "");
  /** 割当のキー */
  const assignedKeys = new Set(assigned.map(({ memberId, pjCd }) => pairKey(memberId, pjCd)));

  /** 値のある手入力の行 */
  const manualRows = rows.filter(({ importId, values }) => text(importId) === "" && values.some((v) => text(v) !== ""));
  /**
   * 消す行か (割当から外れた メンバ × PJ で、工数が両方空)。
   * @param values 入力列の値
   * @returns 消すなら true
   */
  const isRemovable = (values: readonly unknown[]) => {
    const [memberId, pjCd, , plan, actual] = values.map(text);
    return memberId !== "" && pjCd !== "" && !assignedKeys.has(pairKey(memberId, pjCd)) && plan === "" && actual === "";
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
  assigned.forEach(({ memberId, pjCd }) =>
    targetPeriods.forEach((period) => {
      const values: CellValue[] = [memberId, pjCd, period, "", ""];
      const key = rowKey(values);
      if (existingKeys.has(key)) return;
      existingKeys.add(key);
      added.push(values);
    }),
  );

  /** 期間の並び順 (設定シートに無い期間は最後) */
  const periodOrder = new Map(periodLabels.map((label, i) => [label, i]));
  /**
   * 期間の並び順の番号。
   * @param label 期間のラベル
   * @returns 番号
   */
  const orderOf = (label: string) => periodOrder.get(label) ?? Number.MAX_SAFE_INTEGER;
  /** 同期後の手入力の行 (メンバID → PJコード → 期間 の順) */
  const manual = [...kept.map(({ values }) => values.map((v) => (typeof v === "number" ? v : text(v)))), ...added].sort(
    (a, b) =>
      naturalCompare(text(a[0]), text(b[0])) ||
      naturalCompare(text(a[1]), text(b[1])) ||
      orderOf(text(a[2])) - orderOf(text(b[2])),
  );

  /** 消した行の数 */
  const removed = manualRows.length - kept.length;
  return { changed: added.length > 0 || removed > 0, manual, added: added.length, removed };
};
