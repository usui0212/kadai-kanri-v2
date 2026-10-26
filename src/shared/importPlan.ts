/**
 * CSV 取り込みの計画を立てる (シートには触らない純粋な処理)。
 * - CSV の列は見出し名で対応づける (列の順番は自由。知らない列は無視)
 * - 値をシートの列の型に変換し、必須・選択肢・数値・期間をチェックする
 * - 既存の行と主キーで突き合わせ、置き換わる行・消える行を数える
 */
import { fromNullable, fromPredicate, fromString, none, some, type Maybe } from "./maybe";
import { IMPORT_META_LABELS } from "./sheets";
import type { InputColumn, InputSheetDef, PeriodDef } from "./types";

/** シートに書き込むセルの値 (文字列か数値) */
export type CellValue = string | number;

/** シートに既にある行 (入力列の値と取込ID) */
export type ExistingRow = {
  /** 入力列の値 (A 列から順に) */
  values: readonly unknown[];
  /** 取込ID (手入力の行は空文字) */
  importId: string;
};

/** 参照チェックに使うマスタの値 */
export type ImportRefs = {
  /** メンバマスタにあるメンバID */
  members: ReadonlySet<string>;
  /** PJマスタにある PJコード */
  pjs: ReadonlySet<string>;
  /** 設定シートの期間 */
  periods: readonly PeriodDef[];
};

/** CSV 取り込みの計画 (planImport の結果) */
export type ImportPlan = {
  /** 取り込めない理由 (1 件でもあれば取り込まない) */
  errors: string[];
  /** 取り込めるが確認してほしいこと */
  warnings: string[];
  /** 書き込む行 (入力列の順、変換済み) */
  rows: CellValue[][];
  /** 取り込み後も残す手入力の行 */
  keptManual: ExistingRow[];
  /** 手入力の行のうち、CSV の行で置き換わる件数 */
  replacedManual: number;
  /** 前回の取り込み行のうち、今回の CSV に無いため消える件数 */
  removedImported: number;
};

/** エラー・警告メッセージの最大件数 (超えた分は「ほか N 件」にまとめる) */
const MAX_MESSAGES = 30;

/**
 * 配列の i 番目 (無ければ None)。
 * @param values 配列
 * @param i 添字 (0 始まり)
 * @returns i 番目の値。範囲外・null / undefined なら None
 */
const at = <T>(values: readonly T[], i: number): Maybe<NonNullable<T>> => {
  const [value] = values.slice(i, i + 1);
  return fromNullable(value);
};

/**
 * セルの値を前後の空白を除いた文字列にする (null / undefined は空文字)。
 * @param v セルの値
 * @returns 文字列
 */
const text = (v: unknown): string => fromNullable(v).map(String).getOrElse("").trim();

/**
 * 主キーの文字列 (複合キーは区切り文字でつなぐ)。
 * @param def 入力シートの定義
 * @param values 入力列の値 (A 列から順に)
 * @returns 主キーの列の値を U+001F でつないだ文字列
 */
export const keyOf = ({ inputs }: InputSheetDef, values: readonly unknown[]): string =>
  inputs
    .map((col, i) => ({ col, value: text(at(values, i).getOrElse("")) }))
    .filter(({ col: { isKey } }) => isKey === true)
    .map(({ value }) => value)
    .join("\u001f");

/**
 * 主キーの表示用文字列。
 * @param key keyOf で作った主キー
 * @returns 「A / B」形式の文字列
 */
const keyLabel = (key: string) => key.split("\u001f").join(" / ");

/**
 * 全角の数字・記号を半角にする。
 * @param s 変換する文字列
 * @returns 全角の数字・ピリオド・カンマ・マイナスを半角にした文字列
 */
const toHalfWidth = (s: string) =>
  s.replace(/[０-９．，－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/**
 * "1,100,000" などを数値にする (数値にできなければ None)。
 * @param s 数値の文字列 (全角・カンマ区切りも可)
 * @returns 数値の Some、数値にできなければ None
 */
export const parseNumber = (s: string): Maybe<number> =>
  fromString(toHalfWidth(s).replace(/,/g, "").trim()).map(Number).filter(Number.isFinite);

/**
 * "2026/10/01" / "2026-10-01" / "2026年10月1日" を yyyy-MM-dd にする。
 * @param s 日付の文字列
 * @returns yyyy-MM-dd の Some、日付の形式でなければ None
 */
const parseYmd = (s: string): Maybe<string> =>
  fromNullable(toHalfWidth(s).match(/^(\d{4})[/\-年](\d{1,2})[/\-月](\d{1,2})日?$/)).map(
    ([, y, m, d]) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`,
  );

/**
 * 期間のラベル、または期間に含まれる日付から期間のラベルを求める。
 * @param periods 設定シートの期間
 * @param s 期間のラベル (2026年10月前半) か日付 (2026/10/01)
 * @returns 期間のラベルの Some、該当する期間が無ければ None
 */
export const resolvePeriod = (periods: readonly PeriodDef[], s: string): Maybe<string> =>
  fromNullable(periods.find(({ label }) => label === s))
    .orElse(() => parseYmd(s).flatMap((ymd) => fromNullable(periods.find(({ start, end }) => start <= ymd && ymd <= end))))
    .map(({ label }) => label);

/** 1 セルの変換結果 */
type Converted = {
  /** 変換後の値 (エラーのときは元の値) */
  value: CellValue;
  /** エラーメッセージ */
  error: Maybe<string>;
  /** 警告メッセージ */
  warning: Maybe<string>;
};

/**
 * 変換に成功した結果を作る。
 * @param value 変換後の値
 * @returns エラー・警告の無い変換結果
 */
const ok = (value: CellValue): Converted => ({ value, error: none, warning: none });

/**
 * 変換に失敗した結果を作る。
 * @param value 元の値
 * @param error エラーメッセージ
 * @returns エラー付きの変換結果
 */
const ng = (value: CellValue, error: string): Converted => ({ value, error: some(error), warning: none });

/**
 * 1 セルを列の型に変換してチェックする。
 * @param col 列の定義
 * @param raw CSV のセルの値 (前後の空白を除いたもの)
 * @param refs 参照チェックに使うマスタの値
 * @returns 変換結果 (値・エラー・警告)
 */
const convert = (col: InputColumn, raw: string, refs: ImportRefs): Converted => {
  const { label, type, required, choices, ref } = col;
  if (raw === "") return required ? ng("", `「${label}」は必須です`) : ok("");

  if (type === "amount" || type === "days") {
    return parseNumber(raw)
      .filter((n) => n >= 0)
      .match({
        some: (n) => ok(n),
        none: () => ng(raw, `「${label}」は 0 以上の数値にしてください (${raw})`),
      });
  }

  /** 選択肢があり、その中に無い値なら Some (選択肢の一覧) */
  const badChoice = fromNullable(choices).filter((list) => !list.includes(raw));
  if (badChoice.isSome) {
    return ng(raw, `「${label}」は ${badChoice.map((list) => list.join(" / ")).getOrElse("")} のどれかにしてください (${raw})`);
  }

  if (ref === "period") {
    return resolvePeriod(refs.periods, raw).match({
      some: (period) => ok(period),
      none: () => ng(raw, `「${label}」の「${raw}」が設定シートの期間にありません`),
    });
  }

  /** 参照先のマスタ (登録済みの値とマスタ名)。マスタを参照しない列は None */
  const master = ref === "member" ? some({ set: refs.members, name: "メンバマスタ" }) : ref === "pj" ? some({ set: refs.pjs, name: "PJマスタ" }) : none;
  return master
    .filter(({ set }) => !set.has(raw))
    .match({
      some: ({ name }) => ({ value: raw, error: none, warning: some(`「${label}」の「${raw}」は${name}に未登録です`) }),
      none: () => ok(raw),
    });
};

/**
 * 件数が多いときは先頭だけにする。
 * @param messages メッセージ
 * @returns 先頭 MAX_MESSAGES 件 (超えた分は「ほか N 件」の 1 行にまとめる)
 */
const limit = (messages: string[]): string[] =>
  messages.length > MAX_MESSAGES
    ? [...messages.slice(0, MAX_MESSAGES), `ほか ${messages.length - MAX_MESSAGES} 件`]
    : messages;

/**
 * CSV 取り込みの計画を立てる。
 * @param def 取り込み先の入力シートの定義
 * @param csv CSV の内容 (1 行目は見出し行)
 * @param existing シートに既にある行
 * @param refs 参照チェックに使うマスタの値
 * @returns 書き込む行・残す手入力の行・件数・エラー・警告
 */
export const planImport = (
  def: InputSheetDef,
  csv: readonly (readonly string[])[],
  existing: readonly ExistingRow[],
  refs: ImportRefs,
): ImportPlan => {
  /** エラーで止めるときの空の計画 */
  const empty: ImportPlan = { errors: [], warnings: [], rows: [], keptManual: [], replacedManual: 0, removedImported: 0 };
  const [header = [], ...body] = csv;
  if (header.length === 0) return { ...empty, errors: ["CSVにデータがありません。"] };
  if (body.length === 0) return { ...empty, errors: ["CSVにデータ行がありません (1 行目は見出し行として扱います)。"] };

  /** CSV の見出し (前後の空白を除いたもの) */
  const headers = header.map(text);
  /** シートの列ごとの、CSV での列位置 (CSV に無い列は None) */
  const columnIndex = def.inputs.map((col) => ({ col, index: fromPredicate(headers.indexOf(col.label), (i) => i >= 0) }));

  /** 必須の列が CSV の見出しに無いエラー */
  const headerErrors = columnIndex
    .filter(({ col: { required }, index }) => required && index.isNone)
    .map(({ col: { label } }) => `CSVの見出しに「${label}」がありません`);
  if (headerErrors.length > 0) {
    return { ...empty, errors: [...headerErrors, `見出し行に必要な列: ${def.inputs.map(({ label }) => label).join(", ")}`] };
  }

  /** シートにある見出し名 (これ以外の CSV の列は使わない) */
  const known = new Set<string>([...def.inputs.map(({ label }) => label), ...IMPORT_META_LABELS]);
  /** 見出しについての警告 (任意の列が無い・使わない列がある) */
  const headerWarnings = [
    ...columnIndex.filter(({ index }) => index.isNone).map(({ col: { label } }) => `CSVに「${label}」列が無いため空欄で取り込みます`),
    ...headers.filter((h) => h !== "" && !known.has(h)).map((h) => `CSVの「${h}」列は使いません`),
  ];

  /** CSV のデータ行ごとの変換結果 (行番号・値・エラー・警告) */
  const converted = body.map((cells, i) => {
    /** CSV での行番号 (見出し行が 1 行目) */
    const line = i + 2;
    const results = columnIndex.map(({ col, index }) =>
      convert(col, index.flatMap((n) => at(cells, n)).map(text).getOrElse(""), refs),
    );
    const prefix = `${line}行目: `;
    return {
      line,
      values: results.map(({ value }) => value),
      errors: results.flatMap(({ error }) => error.map((e) => [prefix + e]).getOrElse([])),
      warnings: results.flatMap(({ warning }) => warning.map((w) => [prefix + w]).getOrElse([])),
    };
  });

  /** 主キーごとの、CSV で最初に出てきた行番号 */
  const firstLine = new Map<string, number>();
  /** CSV の中での主キーの重複エラー */
  const duplicateErrors = converted.flatMap(({ line, values }) => {
    const key = keyOf(def, values);
    return fromNullable(firstLine.get(key)).match({
      some: (first) => [`${line}行目: キー「${keyLabel(key)}」が ${first} 行目と重複しています`],
      none: () => {
        firstLine.set(key, line);
        return [];
      },
    });
  });

  /** CSV にある主キー */
  const csvKeys = new Set(firstLine.keys());
  /** 手入力の行 (取込ID が空) か */
  const isManual = ({ importId }: ExistingRow) => importId === "";
  /** 入力列のどこかに値がある行か */
  const hasValue = ({ values }: ExistingRow) => values.some((v) => text(v) !== "");
  /** CSV に同じ主キーの行があるか */
  const inCsv = (row: ExistingRow) => csvKeys.has(keyOf(def, row.values));

  /** 値のある手入力の行 */
  const manual = existing.filter(isManual).filter(hasValue);
  /** 前回 CSV で取り込んだ行 */
  const imported = existing.filter((row) => !isManual(row));

  return {
    errors: limit([...converted.flatMap(({ errors }) => errors), ...duplicateErrors]),
    warnings: limit([...headerWarnings, ...converted.flatMap(({ warnings }) => warnings)]),
    rows: converted.map(({ values }) => values),
    keptManual: manual.filter((row) => !inCsv(row)),
    replacedManual: manual.filter(inCsv).length,
    removedImported: imported.filter((row) => !inCsv(row)).length,
  };
};
