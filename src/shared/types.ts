/** クライアント・サーバー共通の型定義 */

/** 入力列の値の型 (text: 文字列 / amount: 金額 / days: 工数 (人日) / date: 日付) */
export type ColumnType = "text" | "amount" | "days" | "date";

/** 入力列が参照するマスタ (member: メンバマスタ / pj: PJマスタ / period: 設定シートの期間) */
export type RefKind = "member" | "pj" | "period";

/** 入力シートの手入力 (CSV 取り込み) 列の定義 */
export type InputColumn = {
  /** プログラム内で使う列の識別子 (memberId など) */
  key: string;
  /** 見出し名 (CSV の見出しとの対応づけにも使う) */
  label: string;
  /** 値の型 */
  type: ColumnType;
  /** 必須か (CSV 取り込みで空欄ならエラー) */
  required: boolean;
  /** 主キー (複合キーなら複数) */
  isKey?: boolean;
  /** プルダウンで選ぶマスタ */
  ref?: RefKind;
  /** 選択肢 (属性など) */
  choices?: readonly string[];
  /** 空欄のとき、行の PJコードの PJマスタの値 (PJ開始時期・PJ終了時期) を入れる */
  defaultFromPj?: "start" | "end";
  /** 終了日の列なら、対になる開始日の列の key (開始日 ≦ 終了日 をチェックする) */
  endOf?: string;
  /** 日付の列で、設定シートの期間 (最初の期間の開始日〜最後の期間の終了日) の中だけを許す */
  withinPeriods?: boolean;
  /** 見出しセルに付けるメモ */
  note?: string;
  /** 列幅 (ピクセル) */
  width: number;
};

/** 入力シート (手入力・CSV 取り込みの対象) の名前一覧 */
export const INPUT_SHEET_NAMES = ["メンバマスタ", "PJマスタ", "PJメンバ割当", "メンバ工数入力", "休暇予定"] as const;
/** 入力シートの名前 */
export type InputSheetName = (typeof INPUT_SHEET_NAMES)[number];

/** 入力シートの定義 */
export type InputSheetDef = {
  /** シート名 */
  name: InputSheetName;
  /** 手入力 (CSV 取り込み) 列の定義 (A 列から順に) */
  inputs: readonly InputColumn[];
};

/** 期間 (設定シートの 1 行) */
export type PeriodDef = {
  /** 期間のラベル (2026年10月前半 など) */
  label: string;
  /** yyyy-MM-dd */
  start: string;
  /** yyyy-MM-dd */
  end: string;
};

/**
 * CSV の取り込み方。
 * merge: CSV の行を追加・更新する (CSV に無い行は残す) / replace: シートを CSV の内容にする (CSV に無い行は消す)
 */
export type ImportMode = "merge" | "replace";

/** CSV 取り込み前の確認結果 */
export type ImportPreview = {
  /** 取り込み先のシート */
  target: InputSheetName;
  /** CSV のデータ行数 */
  total: number;
  /** 取り込み方 */
  mode: ImportMode;
  /** シートにある行のうち、CSV の行で置き換わる件数 (同じキー) */
  updated: number;
  /** CSV の行のうち、シートに無いキーの (新しく足す) 件数 */
  added: number;
  /** シートにある行のうち、CSV に無いため消える件数 (全件置き換えのときだけ) */
  removed: number;
  /** 取り込み後もそのまま残るシートの行数 */
  kept: number;
  /** 取り込めない理由 (1 件でもあれば取り込まない) */
  errors: string[];
  /** 取り込めるが確認してほしいこと (マスタ未登録など) */
  warnings: string[];
  /** 先頭数行 (シートの列順に並べ替え、変換した値) */
  sample: string[][];
};

/** サーバーからダイアログ表示時に渡される起動パラメータ */
export type BootParams = {
  /** 表示する画面 (import: CSV インポート / search: 検索) */
  view: "import" | "search";
};
