import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSchedule, splitPeriodLabel } from "../src/server/scheduleModel";

const input = {
  periods: [
    { label: "2026年10月前半", bizDays: 10 },
    { label: "2026年10月後半", bizDays: 11 },
  ],
  members: [
    { id: "12345", name: "テスト社員" },
    { id: "54321", name: "テストBP" },
    { id: "bp2", name: "ばぷ２" },
  ],
  pjs: [
    { code: "TEST", name: "test" },
    { code: "TEST2", name: "test2" },
  ],
  assigns: [
    { pjCd: "TEST", memberId: "12345" },
    { pjCd: "TEST", memberId: "54321" },
    { pjCd: "TEST2", memberId: "54321" },
  ],
  efforts: [
    { memberId: "12345", pjCd: "TEST", period: "2026年10月前半", plan: 10, actual: 10 },
    { memberId: "12345", pjCd: "TEST", period: "2026年10月後半", plan: 11, actual: 0 },
    { memberId: "54321", pjCd: "TEST", period: "2026年10月前半", plan: 5, actual: 6 },
    { memberId: "54321", pjCd: "TEST2", period: "2026年10月前半", plan: 6, actual: 0 },
    { memberId: "54321", pjCd: "TEST3", period: "2026年10月後半", plan: 1.5, actual: 0 }, // 未割当・PJ未登録
    { memberId: "54321", pjCd: "TEST", period: "2027年1月前半", plan: 99, actual: 0 }, // 期間外 → 数えない
    { memberId: "zzz", pjCd: "TEST", period: "2026年10月前半", plan: 1, actual: 0 }, // メンバ未登録
  ],
};

test("buildSchedule: メンバごとに PJ の予定・実績と合計・稼働率を並べる", () => {
  const rows = buildSchedule(input);
  const of = (memberId: string) => rows.filter((r) => r.memberId === memberId);

  const shain = of("12345");
  assert.deepEqual(
    shain.map(({ kind, pjCd, total, cells }) => [kind, pjCd, total, cells]),
    [
      ["plan", "TEST", 21, [10, 11]],
      ["actual", "TEST", 10, [10, 0]],
      ["totalPlan", "", 21, [10, 11]],
      ["totalActual", "", 10, [10, 0]],
      ["rate", "", 1, [1, 1]],
    ],
  );
  assert.equal(shain.filter((r) => r.firstOfMember).length, 1);

  const bp = of("54321");
  assert.deepEqual(
    bp.filter(({ kind }) => kind === "plan").map(({ pjCd, pjName, unassigned }) => [pjCd, pjName, unassigned]),
    [
      ["TEST", "test", false],
      ["TEST2", "test2", false],
      ["TEST3", "(未登録)", true],
    ],
  );
  const totalPlan = bp.find(({ kind }) => kind === "totalPlan");
  assert.deepEqual(totalPlan?.cells, [11, 1.5]);
  assert.equal(bp.find(({ kind }) => kind === "rate")?.cells[0], 1.1);

  // PJ が無いメンバも合計行だけ出る
  assert.deepEqual(
    of("bp2").map(({ kind }) => kind),
    ["totalPlan", "totalActual", "rate"],
  );
  // マスタに無いメンバは末尾
  const [last] = rows.slice(-1);
  assert.equal(last.memberId, "zzz");
  assert.equal(last.memberName, "(未登録)");
});

test("splitPeriodLabel", () => {
  assert.deepEqual(splitPeriodLabel("2026年10月前半"), { month: "2026年10月", half: "前半" });
  assert.deepEqual(splitPeriodLabel("Q1"), { month: "Q1", half: "" });
});

test("buildSchedule: 休暇があれば休暇の行を出し、稼働率は 予定 ÷ (営業日 − 休暇)", () => {
  const rows = buildSchedule({
    periods: [
      { label: "P1", bizDays: 10 },
      { label: "P2", bizDays: 10 },
    ],
    members: [{ id: "A", name: "a" }],
    pjs: [{ code: "X", name: "x" }],
    assigns: [{ pjCd: "X", memberId: "A" }],
    efforts: [
      { memberId: "A", pjCd: "X", period: "P1", plan: 8, actual: 0 },
      { memberId: "A", pjCd: "X", period: "P2", plan: 9, actual: 0 },
    ],
    vacations: new Map([["A", [2, 0]]]),
  });
  const vacation = rows.find(({ kind }) => kind === "vacation");
  assert.deepEqual(vacation?.cells, [2, 0]);
  const totalPlan = rows.find(({ kind }) => kind === "totalPlan");
  assert.deepEqual(totalPlan?.capacity, [8, 10]);
  const rate = rows.find(({ kind }) => kind === "rate");
  assert.deepEqual(rate?.cells, [1, 0.9]);
});
