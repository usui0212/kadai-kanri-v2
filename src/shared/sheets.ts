/**
 * 入力シートの列定義 (A 列から順に)。
 * CSV 取り込み・初期設定・画面表示のすべてがこの定義を使う。
 * 自動計算列と取込ID / 取込日時の列は、この後ろにサーバー側 (server/layout.ts) で付け足す。
 */
import { fromNullable } from "./maybe";
import type { InputSheetDef, InputSheetName } from "./types";

/** メンバマスタの「属性」の選択肢 */
export const MEMBER_TYPES = ["社員", "BP"] as const;

/** 入力シートごとの列定義 */
export const INPUT_SHEETS: Record<InputSheetName, InputSheetDef> = {
  メンバマスタ: {
    name: "メンバマスタ",
    inputs: [
      { key: "memberId", label: "メンバID", type: "text", required: true, isKey: true, width: 100, note: "主キー (重複不可)" },
      { key: "name", label: "名前", type: "text", required: true, width: 140 },
      { key: "department", label: "部署", type: "text", required: false, width: 120 },
      { key: "position", label: "役職", type: "text", required: false, width: 100 },
      { key: "memberType", label: "属性", type: "text", required: false, choices: MEMBER_TYPES, width: 70, note: "社員 / BP" },
      { key: "hourlyRate", label: "時間単価", type: "amount", required: false, width: 90, note: "1 時間あたりの単価 (円)" },
    ],
  },
  PJマスタ: {
    name: "PJマスタ",
    inputs: [
      { key: "pjCd", label: "PJコード", type: "text", required: true, isKey: true, width: 100, note: "主キー (重複不可)" },
      { key: "pjName", label: "PJ名", type: "text", required: true, width: 200 },
      { key: "estimatedCost", label: "見積費用", type: "amount", required: false, width: 110 },
      { key: "pjStart", label: "PJ開始時期", type: "date", required: false, width: 100, note: "PJ の開始日 (例: 2026/10/01)" },
      {
        key: "pjEnd",
        label: "PJ終了時期",
        type: "date",
        required: false,
        endOf: "pjStart",
        width: 100,
        note: "PJ の終了日 (例: 2027/03/31)。PJ開始時期より前にはできません",
      },
    ],
  },
  PJメンバ割当: {
    name: "PJメンバ割当",
    inputs: [
      { key: "pjCd", label: "PJコード", type: "text", required: true, isKey: true, ref: "pj", width: 100, note: "PJマスタから選択" },
      { key: "memberId", label: "メンバID", type: "text", required: true, isKey: true, ref: "member", width: 100, note: "メンバマスタから選択" },
      {
        key: "joinStart",
        label: "PJ参加開始時期",
        type: "date",
        required: false,
        defaultFromPj: "start",
        width: 110,
        note: "このメンバが PJ に参加する開始日。空欄にすると PJマスタの PJ開始時期が入ります",
      },
      {
        key: "joinEnd",
        label: "PJ参加終了時期",
        type: "date",
        required: false,
        defaultFromPj: "end",
        endOf: "joinStart",
        width: 110,
        note: "このメンバが PJ から抜ける日。空欄にすると PJマスタの PJ終了時期が入ります",
      },
    ],
  },
  メンバ工数入力: {
    name: "メンバ工数入力",
    inputs: [
      { key: "memberId", label: "メンバID", type: "text", required: true, isKey: true, ref: "member", width: 100, note: "メンバマスタから選択" },
      { key: "pjCd", label: "PJコード", type: "text", required: true, isKey: true, ref: "pj", width: 100, note: "PJマスタから選択" },
      {
        key: "period",
        label: "期間",
        type: "text",
        required: true,
        isKey: true,
        ref: "period",
        width: 130,
        note: "設定シートの期間から選択 (例: 2026年10月前半)。CSV では日付 (2026/10/01 など) でも可",
      },
      { key: "planDays", label: "予定工数", type: "days", required: false, width: 80, note: "単位: 人日" },
      { key: "actualDays", label: "実績工数", type: "days", required: false, width: 80, note: "単位: 人日" },
    ],
  },
};

/**
 * CSV で取り込んだ行の目印として、各入力シートの最後に置く列 (取込ID・取込日時・CSV取込フラグ)。
 * CSV取込 列にチェック (TRUE) が付いた行は手で変更できない。
 */
export const IMPORT_META_LABELS = ["取込ID", "取込日時", "CSV取込"] as const;

/**
 * シート名から入力シートの定義を取得する。
 * @param name シート名
 * @returns 入力シートの定義
 * @throws 入力シートでない場合
 */
export const getInputSheet = (name: string): InputSheetDef =>
  fromNullable((INPUT_SHEETS as Record<string, InputSheetDef>)[name]).getOrThrow(`「${name}」は取り込み対象外のシートです。`);

/**
 * 入力シートの名前かどうか (型ガード)。
 * @param name シート名
 * @returns 入力シートの名前なら true
 */
export const isInputSheetName = (name: string): name is InputSheetName =>
  Object.prototype.hasOwnProperty.call(INPUT_SHEETS, name);

/**
 * 自然順比較 (PJ2 が PJ10 より前)。Array.prototype.sort に渡して使う。
 * @param a 比較する文字列
 * @param b 比較する文字列
 * @returns a が前なら負、後なら正、同じなら 0
 */
export const naturalCompare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
