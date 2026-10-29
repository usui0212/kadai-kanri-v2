import { test } from "node:test";
import assert from "node:assert/strict";
import { PJ_SUMMARY_COLUMNS, importIdCol, inputSheetColumns } from "../src/server/layout";

test("列の並び: 入力列 → 自動計算列 → 取込ID・取込日時・CSV取込", () => {
  assert.deepEqual(
    inputSheetColumns("PJマスタ").map(({ label }) => label),
    ["PJコード", "PJ名", "見積費用", "PJ開始時期", "PJ終了時期", "見積工数", "取込ID", "取込日時", "CSV取込"],
  );
  assert.deepEqual(
    inputSheetColumns("PJメンバ割当").map(({ label }) => label),
    ["PJコード", "メンバID", "PJ参加開始時期", "PJ参加終了時期", "PJ名", "名前", "チェック", "取込ID", "取込日時", "CSV取込"],
  );
  assert.equal(importIdCol("PJマスタ"), 7);
  assert.equal(importIdCol("PJメンバ割当"), 8);
});

test("PJ集計は PJマスタの PJコード・PJ名・見積費用・見積工数 (A, B, C, F 列) を写す", () => {
  const [first] = PJ_SUMMARY_COLUMNS;
  assert.ok(first.formula?.includes("CHOOSECOLS(FILTER('PJマスタ'!A2:F,'PJマスタ'!A2:A<>\"\"),1,2,3,6)"));
});

test("PJ見積工数の数式は見積費用 (C 列) を参照する", () => {
  const estimate = inputSheetColumns("PJマスタ").find(({ label }) => label === "見積工数");
  assert.ok(estimate?.formula?.includes("ROUNDUP(C2:C/EstimateUnitPrice,0)"));
});
