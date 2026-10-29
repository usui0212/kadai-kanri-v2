import { test } from "node:test";
import assert from "node:assert/strict";
import { PJ_SUMMARY_COLUMNS, inputSheetColumns } from "../src/server/layout";

test("列の並び: 入力列 → 自動計算列 (取込ID などの列は無い)", () => {
  assert.deepEqual(
    inputSheetColumns("PJマスタ").map(({ label }) => label),
    ["PJコード", "PJ名", "見積費用", "PJ開始時期", "PJ終了時期", "見積工数"],
  );
  assert.deepEqual(
    inputSheetColumns("PJメンバ割当").map(({ label }) => label),
    ["PJコード", "メンバID", "PJ参加開始時期", "PJ参加終了時期", "PJ名", "名前", "チェック"],
  );
  assert.deepEqual(
    inputSheetColumns("休暇予定").map(({ label }) => label),
    ["メンバID", "休暇開始日", "休暇終了日", "区分", "備考", "名前", "休暇日数", "チェック"],
  );
});

test("PJ集計は PJマスタの PJコード・PJ名・見積費用・見積工数 (A, B, C, F 列) を写す", () => {
  const [first] = PJ_SUMMARY_COLUMNS;
  assert.ok(first.formula?.includes("CHOOSECOLS(FILTER('PJマスタ'!A2:F,'PJマスタ'!A2:A<>\"\"),1,2,3,6)"));
});

test("PJ見積工数の数式は見積費用 (C 列) を参照する", () => {
  const estimate = inputSheetColumns("PJマスタ").find(({ label }) => label === "見積工数");
  assert.ok(estimate?.formula?.includes("ROUNDUP(C2:C/EstimateUnitPrice,0)"));
});
