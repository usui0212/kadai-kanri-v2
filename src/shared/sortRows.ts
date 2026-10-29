/**
 * 入力シートの行の並び順 (シートには触らない純粋な処理)。
 * キーの列 (shared/sheets.ts の isKey) を定義の順に比べる。
 *   メンバマスタ: メンバID / PJマスタ: PJコード / PJメンバ割当: PJコード → メンバID /
 *   メンバ工数入力: メンバID → PJコード → 期間 (期間は設定シートの順) / 休暇予定: メンバID → 休暇開始日
 * 文字列は自然順 (PJ2 が PJ10 より前)。キーが空の行は最後。
 */
import { naturalCompare } from "./sheets";
import type { InputSheetDef } from "./types";

/**
 * セルの値を前後の空白を除いた文字列にする。
 * @param v セルの値
 * @returns 文字列 (null / undefined は空文字)
 */
const text = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  // 日付のセルは yyyy/MM/dd にして比べる (日付の順に並ぶ)
  if (Object.prototype.toString.call(v) === "[object Date]") {
    const d = v as Date;
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
  }
  return String(v).trim();
};

/**
 * 入力シートの行を比べる関数を作る。
 * @param def 入力シートの定義
 * @param periodLabels 設定シートの期間のラベル (この順に並べる。無い期間は最後)
 * @returns 入力列の値 (A 列から順) どうしを比べる関数 (Array.prototype.sort に渡す)
 */
export const rowComparator = (def: InputSheetDef, periodLabels: readonly string[]) => {
  /** 期間の並び順 */
  const periodOrder = new Map(periodLabels.map((label, i) => [label, i]));
  /** キーの列の位置と、期間の列か */
  const keys = def.inputs.flatMap(({ isKey, ref }, index) => (isKey === true ? [{ index, isPeriod: ref === "period" }] : []));
  /**
   * 1 列分を比べる (空欄は最後)。
   * @param a 比べる値
   * @param b 比べる値
   * @param isPeriod 期間の列か
   * @returns a が前なら負
   */
  const compareCell = (a: string, b: string, isPeriod: boolean): number => {
    if (a === "" || b === "") return (a === "" ? 1 : 0) - (b === "" ? 1 : 0);
    if (!isPeriod) return naturalCompare(a, b);
    return (periodOrder.get(a) ?? Number.MAX_SAFE_INTEGER) - (periodOrder.get(b) ?? Number.MAX_SAFE_INTEGER) || naturalCompare(a, b);
  };
  return (a: readonly unknown[], b: readonly unknown[]): number =>
    keys.reduce((acc, { index, isPeriod }) => acc || compareCell(text(a[index]), text(b[index]), isPeriod), 0);
};

/**
 * 並べ替えた順番 (元の配列の添字) を返す (同じキーは元の順のまま)。
 * @param def 入力シートの定義
 * @param periodLabels 設定シートの期間のラベル
 * @param rows 入力列の値の配列
 * @returns 並べ替え後の順に並べた、元の添字
 */
export const sortedOrder = (def: InputSheetDef, periodLabels: readonly string[], rows: readonly (readonly unknown[])[]): number[] => {
  const compare = rowComparator(def, periodLabels);
  return rows.map((_, i) => i).sort((i, j) => compare(rows[i] ?? [], rows[j] ?? []) || i - j);
};

/**
 * 並べ替えが必要か (すでに並んでいれば false)。
 * @param order sortedOrder の結果
 * @returns 順番が変わるなら true
 */
export const isReordered = (order: readonly number[]): boolean => order.some((v, i) => v !== i);
