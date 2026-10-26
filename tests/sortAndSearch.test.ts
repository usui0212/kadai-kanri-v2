import { test } from "node:test";
import assert from "node:assert/strict";
import { INPUT_SHEETS } from "../src/shared/sheets";
import { isReordered, sortedOrder } from "../src/shared/sortRows";
import { searchRows } from "../src/shared/search";

const periods = ["2026年10月前半", "2026年10月後半", "2026年11月前半"];

test("メンバ工数入力: メンバID → PJコード → 期間 (設定シートの順) で並ぶ。空のキーは最後", () => {
  const rows = [
    ["M10", "PJ1", "2026年10月前半"],
    ["M2", "PJ10", "2026年10月前半"],
    ["", "PJ1", "2026年10月前半"],
    ["M2", "PJ2", "2026年11月前半"],
    ["M2", "PJ2", "2026年10月後半"],
  ];
  const order = sortedOrder(INPUT_SHEETS.メンバ工数入力, periods, rows);
  assert.deepEqual(order, [4, 3, 1, 0, 2]);
  assert.equal(isReordered(order), true);
});

test("PJメンバ割当: PJコード → メンバID。並んでいれば並べ替えない", () => {
  const rows = [
    ["PJ001", "M001"],
    ["PJ001", "M002"],
    ["PJ002", "M001"],
  ];
  assert.equal(isReordered(sortedOrder(INPUT_SHEETS.PJメンバ割当, periods, rows)), false);
  assert.deepEqual(sortedOrder(INPUT_SHEETS.PJメンバ割当, periods, [rows[2]!, rows[0]!, rows[1]!]), [1, 2, 0]);
});

test("検索: 空白区切りで AND、全角半角・大文字小文字を区別しない", () => {
  const sources = [
    {
      sheet: "メンバ工数入力",
      headers: ["メンバID", "PJコード", "期間", "予定工数"],
      firstRow: 2,
      rows: [
        ["M001", "PJ001", "2026年11月前半", "6"],
        ["M001", "PJ002", "2026年11月前半", ""],
        ["M002", "PJ001", "2026年10月前半", "8"],
      ],
    },
  ];
  const r = searchRows(sources, "ｍ００１　11月 pj002");
  assert.equal(r.total, 1);
  assert.deepEqual(r.hits[0], {
    sheet: "メンバ工数入力",
    row: 3,
    cells: [
      ["メンバID", "M001"],
      ["PJコード", "PJ002"],
      ["期間", "2026年11月前半"],
    ],
  });
  assert.equal(searchRows(sources, "  ").total, 0);
  assert.equal(searchRows(sources, "PJ001", 1).hits.length, 1);
  assert.equal(searchRows(sources, "PJ001", 1).total, 2);
});
