/**
 * CSV の読み込み (RFC 4180)。
 * - "..." で囲んだ値の中のカンマ・改行・"" (エスケープした ") に対応
 * - 改行は CRLF / LF / CR のどれでもよい
 * - 先頭の BOM は取り除く
 * - 空行 (すべての値が空) は除く
 */

/** 先頭の BOM (U+FEFF) */
const BOM = /^﻿/;

/**
 * CSV の文字列を行・セルの 2 次元配列にする。
 * @param text CSV ファイルの内容
 * @returns 行ごとのセルの配列 (空行は除く)
 */
export const parseCsv = (text: string): string[][] => {
  /** BOM を除いた CSV の文字列 */
  const src = text.replace(BOM, "");
  /** 読み終えた行 */
  const rows: string[][] = [];
  /** 読み込み中の行 */
  let row: string[] = [];
  /** 読み込み中のセル */
  let cell = "";
  /** "..." の中を読んでいるか */
  let quoted = false;
  /** 読み込み位置 */
  let i = 0;

  /** 読み込み中のセルを行に加え、次のセルへ進む */
  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  /** 読み込み中の行を確定し、次の行へ進む */
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };

  while (i < src.length) {
    const ch = src.charAt(i);
    if (quoted) {
      if (ch === '"' && src.charAt(i + 1) === '"') {
        cell += '"';
        i += 2;
        continue;
      }
      if (ch === '"') quoted = false;
      else cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell === "") quoted = true;
    else if (ch === ",") endCell();
    else if (ch === "\r") {
      endRow();
      if (src.charAt(i + 1) === "\n") i += 1;
    } else if (ch === "\n") endRow();
    else cell += ch;
    i += 1;
  }
  if (cell !== "" || row.length > 0) endRow();

  return rows.filter((cells) => cells.some((c) => c.trim() !== ""));
};
