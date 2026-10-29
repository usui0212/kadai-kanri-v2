import { test } from "node:test";
import assert from "node:assert/strict";
import { countBizDays, vacationDaysByMember } from "../src/shared/vacation";

const periods = [
  { label: "2026年10月前半", start: "2026-10-01", end: "2026-10-15" },
  { label: "2026年10月後半", start: "2026-10-16", end: "2026-10-31" },
];
/** 2026/10/12 はスポーツの日 */
const holidays = new Set(["2026-10-12"]);

test("countBizDays: 土日・休日を除く", () => {
  assert.equal(countBizDays("2026-10-01", "2026-10-15", holidays), 10);
  assert.equal(countBizDays("2026-10-16", "2026-10-31", holidays), 11);
  assert.equal(countBizDays("2026-10-10", "2026-10-12", holidays), 0); // 土日祝
  assert.equal(countBizDays("2026-10-02", "2026-10-01", holidays), 0);
});

test("vacationDaysByMember: 期間をまたぐ休暇・半休・空欄の終了日", () => {
  const days = vacationDaysByMember(
    [
      { memberId: "A", start: "2026-10-14", end: "2026-10-19", kind: "全日" }, // 14,15 | 16,19
      { memberId: "A", start: "2026-10-22", end: "", kind: "午後半休" }, // 0.5
      { memberId: "B", start: "2026-09-28", end: "2026-10-02", kind: "" }, // 期間の中は 10/1,2
      { memberId: "B", start: "2026-10-30", end: "2026-10-29", kind: "" }, // 終了 < 開始 → 開始日だけ
    ],
    periods,
    holidays,
  );
  assert.deepEqual(days.get("A"), [2, 2.5]);
  assert.deepEqual(days.get("B"), [2, 1]);
  assert.equal(days.get("C"), undefined);
});
