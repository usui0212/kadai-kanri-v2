/**
 * シートの列構成 (見出し・表示形式・列幅・自動計算列の数式)。
 * 入力列は shared/sheets.ts の INPUT_SHEETS、その後ろに自動計算列を置く。
 * 自動計算列は「見出しセルに置いた配列数式」(={"見出し";ARRAYFORMULA(...)}) で全行を計算する。
 */
import { INPUT_SHEETS } from "../shared/sheets";
import type { ColumnType, InputSheetName } from "../shared/types";

/** シート名 */
export const SHEET = {
  PANEL: "メニュー",
  SETTINGS: "設定",
  MEMBER: "メンバマスタ",
  PJ: "PJマスタ",
  ASSIGN: "PJメンバ割当",
  EFFORT: "メンバ工数入力",
  PJ_SUMMARY: "PJ集計",
  MEMBER_LOAD: "メンバ稼働状況",
  SCHEDULE: "スケジュール表",
  VACATION: "休暇予定",
  VACATION_DAYS: "休暇日数",
  /** (廃止) CSV 取り込み時の値の控え。初期設定で削除するためだけに名前を残している */
  SNAPSHOT: "_取込データ",
} as const satisfies Record<string, string>;

/** 名前付き範囲の名前 (数式から参照する) */
export const NAMED = {
  /** 見積単価 (設定!B2) */
  UNIT_PRICE: "EstimateUnitPrice",
  /** 1 日あたり稼働時間 (設定!B3) */
  HOURS_PER_DAY: "HoursPerDay",
  /** (廃止) 取込担当者のメールアドレス (設定!B4)。初期設定で取り除くためだけに名前を残している */
  IMPORT_EDITORS: "ImportEditors",
  /** 期間 (設定!E2:E) */
  PERIODS: "Periods",
  /** 祝日 (設定!J2:J) */
  HOLIDAYS: "Holidays",
  /** 会社休日 (設定!M2:M) */
  COMPANY_HOLIDAYS: "CompanyHolidays",
} as const;

/** 背景色・文字色 */
export const COLOR = {
  /** 入力列の見出し */
  HEADER_INPUT: "#1f4e79",
  /** 自動計算列の見出し */
  HEADER_AUTO: "#7f7f7f",
  /** 自動計算列のセル */
  AUTO_CELL: "#f3f3f3",
  /** エラー (重複・超過など) */
  ERROR: "#f4cccc",
  /** 警告 (未割当・上限ちょうどなど) */
  WARN: "#fff2cc",
  /** 白 */
  WHITE: "#ffffff",
  /** 補足の文字 (薄い灰色) */
  SUB_FONT: "#5f6368",
} as const;

/** 入力列の値の型ごとの表示形式 */
export const NUMBER_FORMATS: Record<ColumnType, string> = {
  text: "@",
  amount: "#,##0",
  days: "#,##0.0#",
  date: "yyyy/mm/dd",
};

/** 列の種類 (input: 入力列 / auto: 自動計算列) */
export type ColumnKind = "input" | "auto";

/** シートの列の定義 (見出し・書式・数式) */
export type SheetColumn = {
  /** 見出し */
  label: string;
  /** 列の種類 */
  kind: ColumnKind;
  /** 列幅 (ピクセル) */
  width: number;
  /** 2 行目以降の表示形式 */
  format?: string;
  /** 見出しセルに付けるメモ */
  note?: string;
  /** 見出しセルに置く数式 (自動計算列) */
  formula?: string;
  /** 左の列の配列数式が見出しごと書き込む列 (見出しを書かない) */
  spill?: boolean;
};

/**
 * シート名をクォートした参照文字列。
 * @param sheetName シート名
 * @param a1 A1 形式の範囲
 * @returns 'シート名'!A1 形式の参照
 */
export const ref = (sheetName: string, a1: string) => `'${sheetName}'!${a1}`;

/** 自動計算列の見出しに付けるメモ */
const AUTO_NOTE = "自動計算の列です。入力しないでください。";

/**
 * 自動計算列の定義を作る。
 * @param label 見出し
 * @param width 列幅 (ピクセル)
 * @param formula 見出しセルに置く配列数式
 * @param format 2 行目以降の表示形式
 * @returns 列の定義
 */
const auto =(label: string, width: number, formula: string, format?: string): SheetColumn => ({
  label,
  kind: "auto",
  width,
  formula,
  format,
  note: AUTO_NOTE,
});

/**
 * マスタから値を引く自動計算列を作る: {"見出し";ARRAYFORMULA(IF(列="","",VLOOKUP(...)))}。
 * マスタに無ければ「(未登録)」と表示する。
 * @param label 見出し
 * @param keyCol 検索キーの列記号 (A など)
 * @param sheetName マスタのシート名
 * @param resultIndex 取り出す列の位置 (マスタの A 列が 1)
 * @param width 列幅 (ピクセル)
 * @returns 列の定義
 */
const lookup = (label: string, keyCol: string, sheetName: string, resultIndex: number, width: number) =>
  auto(
    label,
    width,
    `={"${label}";ARRAYFORMULA(IF(${keyCol}2:${keyCol}="","",IFERROR(VLOOKUP(${keyCol}2:${keyCol},${ref(sheetName, "A:F")},${resultIndex},FALSE),"(未登録)")))}`,
  );

/** メンバ工数入力の A 列 (メンバID) からメンバマスタの時間単価を引く式 (未登録なら 0) */
const unitPrice = `IFERROR(VLOOKUP(A2:A,${ref(SHEET.MEMBER, "A:F")},6,FALSE),0)`;

/** 入力シートごとの自動計算列 (入力列の後ろに置く) */
const AUTO_COLUMNS: Record<InputSheetName, SheetColumn[]> = {
  メンバマスタ: [],
  PJマスタ: [
    auto(
      "見積工数",
      90,
      `={"見積工数";ARRAYFORMULA(IF((A2:A="")+(N(${NAMED.UNIT_PRICE})<=0),"",IF(NOT(ISNUMBER(C2:C)),"",IF(C2:C<=0,"",ROUNDUP(C2:C/${NAMED.UNIT_PRICE},0)))))}`,
      "0",
    ),
  ],
  PJメンバ割当: [
    lookup("PJ名", "A", SHEET.PJ, 2, 200),
    lookup("名前", "B", SHEET.MEMBER, 2, 140),
    {
      ...auto(
        "チェック",
        90,
        // 重複 (赤) → 参加開始 > 参加終了 (赤) → PJ の期間の外 (黄) → OK
        `={"チェック";MAP(A2:A,B2:B,C2:C,D2:D,LAMBDA(p,m,s,e,IF(AND(p="",m=""),"",` +
          `IF(COUNTIFS(A2:A,p,B2:B,m)>1,"重複",` +
          `IF(AND(ISNUMBER(s),ISNUMBER(e),s>e),"期間エラー",` +
          `LET(ps,IFERROR(VLOOKUP(p,${ref(SHEET.PJ, "A:E")},4,FALSE),""),pe,IFERROR(VLOOKUP(p,${ref(SHEET.PJ, "A:E")},5,FALSE),""),` +
          `IF(OR(AND(ISNUMBER(s),ISNUMBER(ps),s<ps),AND(ISNUMBER(e),ISNUMBER(pe),e>pe)),"PJ期間外","OK")))))))}`,
      ),
      note:
        "重複: 同じ PJコード・メンバID の行が 2 行以上 (赤)\n" +
        "期間エラー: PJ参加開始時期が PJ参加終了時期より後 (赤)\n" +
        "PJ期間外: 参加時期が PJマスタの PJ開始時期〜PJ終了時期の外 (黄)\n" +
        "自動計算の列です。入力しないでください。",
    },
  ],
  メンバ工数入力: [
    // 工数を入力するときに見えるよう、入力列のすぐ右に置く
    {
      ...auto(
        "稼働余裕",
        80,
        // 営業日数 − 休暇日数 (休暇日数シート) − 全 PJ の予定工数
        `={"稼働余裕";MAP(A2:A,C2:C,LAMBDA(m,p,IF(OR(m="",p=""),"",` +
          `IFERROR(VLOOKUP(p,${ref(SHEET.SETTINGS, "E:H")},4,FALSE)` +
          `-IFERROR(INDEX(${ref(SHEET.VACATION_DAYS, "C3:ZZ")},MATCH(m,${ref(SHEET.VACATION_DAYS, "A3:A")},0),MATCH(p,${ref(SHEET.VACATION_DAYS, "C1:ZZ1")},0)),0)` +
          `-SUMIFS(D2:D,A2:A,m,C2:C,p),""))))}`,
        '+0.0#;[Red]-0.0#;0',
      ),
      note:
        "そのメンバのその期間の、あと何人日入れられるか (= 営業日数 − 休暇日数 − 全 PJ の予定工数の合計)。\n" +
        "マイナス (赤) は営業日数を超えています。0 (黄色) はちょうど埋まっています。自動計算の列です。入力しないでください。",
    },
    lookup("名前", "A", SHEET.MEMBER, 2, 120),
    lookup("PJ名", "B", SHEET.PJ, 2, 180),
    auto(
      "予定費用",
      100,
      `={"予定費用";ARRAYFORMULA(IF((A2:A="")+(D2:D=""),"",D2:D*${NAMED.HOURS_PER_DAY}*${unitPrice}))}`,
      "#,##0",
    ),
    auto(
      "実績費用",
      100,
      `={"実績費用";ARRAYFORMULA(IF((A2:A="")+(E2:E=""),"",E2:E*${NAMED.HOURS_PER_DAY}*${unitPrice}))}`,
      "#,##0",
    ),
    auto(
      "チェック",
      80,
      '={"チェック";ARRAYFORMULA(IF((A2:A="")*(B2:B="")*(C2:C=""),"",' +
        'IF(COUNTIFS(A2:A,A2:A,B2:B,B2:B,C2:C,C2:C)>1,"重複",' +
        `IF(COUNTIFS(${ref(SHEET.ASSIGN, "A:A")},B2:B,${ref(SHEET.ASSIGN, "B:B")},A2:A)=0,"未割当","OK"))))}`,
    ),
  ],
  休暇予定: [
    lookup("名前", "A", SHEET.MEMBER, 2, 120),
    auto(
      "休暇日数",
      80,
      // 開始日〜終了日 (空欄なら開始日) の営業日数。半休は 0.5 日
      `={"休暇日数";MAP(A2:A,B2:B,C2:C,D2:D,LAMBDA(m,s,e,k,IF(OR(m="",NOT(ISNUMBER(s))),"",` +
        `LET(last,IF(ISNUMBER(e),e,s),IF(last<s,"",NETWORKDAYS(s,last,{${NAMED.HOLIDAYS};${NAMED.COMPANY_HOLIDAYS}})` +
        `*IF(OR(k="午前半休",k="午後半休"),0.5,1))))))}`,
      "0.0#",
    ),
    {
      ...auto(
        "チェック",
        90,
        `={"チェック";MAP(A2:A,B2:B,C2:C,D2:D,LAMBDA(m,s,e,k,IF(AND(m="",s=""),"",` +
          `IF(NOT(ISNUMBER(s)),"開始日なし",` +
          `IF(COUNTIFS(A2:A,m,B2:B,s)>1,"重複",` +
          `IF(AND(ISNUMBER(e),ISNUMBER(s),e<s),"日付エラー",` +
          `IF(OR(s<MIN(${ref(SHEET.SETTINGS, "F2:F")}),IF(ISNUMBER(e),e,s)>MAX(${ref(SHEET.SETTINGS, "G2:G")})),"期間外",` +
          `IF(AND(OR(k="午前半休",k="午後半休"),ISNUMBER(e),e<>s),"半休は1日","OK"))))))))}`,
      ),
      note:
        "開始日なし: 休暇開始日が日付でない (赤)\n" +
        "重複: 同じメンバ・休暇開始日の行が 2 行以上 (赤)\n" +
        "日付エラー: 休暇終了日が休暇開始日より前 (赤)\n" +
        "期間外: 設定シートの期間の外の日付 (黄。休暇日数には期間の中の日だけを数えます)\n" +
        "半休は1日: 半休なのに終了日が開始日と違う (黄)\n" +
        "自動計算の列です。入力しないでください。",
    },
  ],
};

/**
 * 入力シートの全列 (入力列 → 自動計算列)。
 * @param name 入力シートの名前
 * @returns A 列から順の列の定義
 */
export const inputSheetColumns = (name: InputSheetName): SheetColumn[] => [
  ...INPUT_SHEETS[name].inputs.map(
    ({ label, type, width, note }): SheetColumn => ({ label, kind: "input", width, format: NUMBER_FORMATS[type], note }),
  ),
  ...AUTO_COLUMNS[name],
];

/** (廃止) 以前、入力シートの最後に置いていた CSV 取り込みの目印の列。初期設定で削除する */
export const LEGACY_IMPORT_LABELS = ["取込ID", "取込日時", "CSV取込"] as const;

/**
 * 列番号 (1 始まり) → A1 の列記号。
 * @param col 列番号 (1 始まり)
 * @returns 列記号 (1 → A、27 → AA)
 */
export const colLetter = (col: number): string => {
  /** 上の桁の値 (0 なら 1 桁) */
  const rest = Math.floor((col - 1) / 26);
  /** 一の位の文字 */
  const letter = String.fromCharCode(65 + ((col - 1) % 26));
  return rest > 0 ? colLetter(rest) + letter : letter;
};

// ---------------------------------------------------------------- PJ集計

/**
 * メンバ工数入力の列を PJ ごとに合計する自動計算列を作る。
 * SUMIFS は ARRAYFORMULA で配列の条件を展開しない (0 になる) ため、MAP で 1 行ずつ集計する。
 * @param label 見出し
 * @param sumCol 合計するメンバ工数入力の列記号
 * @param format 表示形式
 * @param width 列幅 (ピクセル)
 * @returns 列の定義
 */
const sumByPj = (label: string, sumCol: string, format: string, width: number) =>
  auto(
    label,
    width,
    `={"${label}";MAP(A2:A,LAMBDA(k,IF(k="","",SUMIFS(${ref(SHEET.EFFORT, `${sumCol}2:${sumCol}`)},${ref(SHEET.EFFORT, "B2:B")},k))))}`,
    format,
  );

/**
 * 見積費用 (C 列) に対する割合 (消化率) の自動計算列を作る。見積費用が無い・0 以下なら空欄。
 * @param label 見出し
 * @param numerCol 分子にする列記号 (予定費用・実績費用)
 * @returns 列の定義
 */
const ratio = (label: string, numerCol: string) =>
  auto(
    label,
    85,
    `={"${label}";ARRAYFORMULA(IF(A2:A="","",IF(NOT(ISNUMBER(C2:C)),"",IF(C2:C<=0,"",${numerCol}2:${numerCol}/C2:C))))}`,
    "0.0%",
  );

/**
 * PJマスタの列番号 (1 始まり) を、見出しで探す。
 * @param label 見出し (入力列または自動計算列)
 * @returns 列番号
 * @throws 見つからない場合
 */
const pjColumn = (label: string): number => {
  const col = inputSheetColumns("PJマスタ").findIndex((c) => c.label === label) + 1;
  if (col < 1) throw new Error(`PJマスタに「${label}」列がありません`);
  return col;
};

/** PJ集計シートの列 (A〜D 列は PJマスタの PJコード・PJ名・見積費用・見積工数を FILTER で写して PJコード順に SORT し、その右に集計列を置く) */
export const PJ_SUMMARY_COLUMNS: SheetColumn[] = [
  auto(
    "PJコード",
    100,
    `={"PJコード","PJ名","見積費用","見積工数";IFERROR(SORT(CHOOSECOLS(FILTER(${ref(SHEET.PJ, `A2:${colLetter(pjColumn("見積工数"))}`)},${ref(SHEET.PJ, "A2:A")}<>""),` +
      `${["PJコード", "PJ名", "見積費用", "見積工数"].map(pjColumn).join(",")}),1,TRUE),{"","","",""})}`,
  ),
  { label: "PJ名", kind: "auto", width: 200, spill: true },
  { label: "見積費用", kind: "auto", width: 110, format: "#,##0", spill: true },
  { label: "見積工数", kind: "auto", width: 80, format: "0", spill: true },
  auto(
    "割当人数",
    70,
    `={"割当人数";MAP(A2:A,LAMBDA(k,IF(k="","",COUNTIFS(${ref(SHEET.ASSIGN, "A2:A")},k))))}`,
    "0",
  ),
  sumByPj("予定工数", "D", "#,##0.0#", 80),
  sumByPj("実績工数", "E", "#,##0.0#", 80),
  sumByPj("予定費用", "I", "#,##0", 110),
  sumByPj("実績費用", "J", "#,##0", 110),
  ratio("予定消化率", "H"),
  ratio("実績消化率", "I"),
  auto(
    "残予算",
    110,
    '={"残予算";ARRAYFORMULA(IF(A2:A="","",IF(NOT(ISNUMBER(C2:C)),"",C2:C-I2:I)))}',
    "#,##0;[Red]-#,##0",
  ),
];
