/**
 * 条件付きでクラス名を結合する。
 * @param classes クラス名 (false / null / undefined は無視する)
 * @returns 空白区切りのクラス名
 */
export const cn = (...classes: Array<string | false | null | undefined>) =>
  classes.filter(Boolean).join(" ");
