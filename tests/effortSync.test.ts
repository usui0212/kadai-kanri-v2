import { test } from "node:test";
import assert from "node:assert/strict";
import { planEffortSync } from "../src/shared/effortSync";

const periodLabels = ["2026年10月前半", "2026年10月後半", "2026年11月前半"];
const targetPeriods = ["2026年10月後半", "2026年11月前半"];

test("割当に対して、今の期間から先の行を足す (既にある行・取り込み行は足さない)", () => {
  const plan = planEffortSync({
    assignments: [
      { pjCd: "PJ001", memberId: "M001" },
      { pjCd: "PJ001", memberId: "M001" }, // 重複
      { pjCd: "PJ002", memberId: "M002" },
      { pjCd: "", memberId: "" }, // 空行
    ],
    periodLabels,
    targetPeriods,
    rows: [
      { values: ["M001", "PJ001", "2026年10月後半", 5, ""], importId: "" },
      { values: ["M002", "PJ002", "2026年11月前半", 3, ""], importId: "20261026-000000-0001" },
    ],
  });
  assert.equal(plan.changed, true);
  assert.equal(plan.added, 2);
  assert.equal(plan.removed, 0);
  assert.deepEqual(plan.manual, [
    ["M001", "PJ001", "2026年10月後半", 5, ""],
    ["M001", "PJ001", "2026年11月前半", "", ""],
    ["M002", "PJ002", "2026年10月後半", "", ""],
  ]);
});

test("割当から外れた行は、工数が空なら消し、入っていれば残す", () => {
  const plan = planEffortSync({
    assignments: [{ pjCd: "PJ001", memberId: "M001" }],
    periodLabels,
    targetPeriods: ["2026年11月前半"],
    rows: [
      { values: ["M001", "PJ001", "2026年11月前半", "", ""], importId: "" },
      { values: ["M009", "PJ001", "2026年11月前半", "", ""], importId: "" }, // 消す
      { values: ["M009", "PJ001", "2026年10月前半", 2, ""], importId: "" }, // 残す (工数あり)
      { values: ["M009", "PJ002", "2026年11月前半", "", ""], importId: "x" }, // 取り込み行は触らない
      { values: ["", "", "", "", ""], importId: "" }, // 空行は数えない
    ],
  });
  assert.equal(plan.removed, 1);
  assert.equal(plan.added, 0);
  assert.deepEqual(plan.manual, [
    ["M001", "PJ001", "2026年11月前半", "", ""],
    ["M009", "PJ001", "2026年10月前半", 2, ""],
  ]);
});

test("変更が無ければ changed は false (並べ替えもしない)", () => {
  const plan = planEffortSync({
    assignments: [{ pjCd: "PJ001", memberId: "M001" }],
    periodLabels,
    targetPeriods: ["2026年11月前半"],
    rows: [{ values: ["M001", "PJ001", "2026年11月前半", 1, 1], importId: "" }],
  });
  assert.equal(plan.changed, false);
});

test("並び順はメンバID・PJコードの自然順、期間は設定シートの順", () => {
  const plan = planEffortSync({
    assignments: [
      { pjCd: "PJ10", memberId: "M2" },
      { pjCd: "PJ2", memberId: "M2" },
      { pjCd: "PJ1", memberId: "M10" },
    ],
    periodLabels,
    targetPeriods: ["2026年10月後半", "2026年11月前半"],
    rows: [],
  });
  assert.deepEqual(
    plan.manual.map((r) => r.slice(0, 3).join(" ")),
    [
      "M2 PJ2 2026年10月後半",
      "M2 PJ2 2026年11月前半",
      "M2 PJ10 2026年10月後半",
      "M2 PJ10 2026年11月前半",
      "M10 PJ1 2026年10月後半",
      "M10 PJ1 2026年11月前半",
    ],
  );
});

test("参加時期に重なる期間の行だけを足し、参加時期の外の空の行は消す", () => {
  const periodRanges = [
    { label: "2026年10月前半", start: "2026-10-01", end: "2026-10-15" },
    { label: "2026年10月後半", start: "2026-10-16", end: "2026-10-31" },
    { label: "2026年11月前半", start: "2026-11-01", end: "2026-11-15" },
  ];
  const plan = planEffortSync({
    assignments: [
      { pjCd: "PJ001", memberId: "M001", start: "2026-10-20", end: "2026-11-30" }, // 10月後半から
      { pjCd: "PJ002", memberId: "M001", start: "", end: "2026-10-10" }, // 10月前半まで
      { pjCd: "PJ003", memberId: "M001" }, // 時期なし → 全期間
    ],
    periodLabels,
    targetPeriods: periodLabels,
    periodRanges,
    rows: [
      { values: ["M001", "PJ001", "2026年10月前半", "", ""], importId: "" }, // 参加前・空 → 消す
      { values: ["M001", "PJ002", "2026年11月前半", 1, ""], importId: "" }, // 参加後だが工数あり → 残す
    ],
  });
  assert.equal(plan.removed, 1);
  assert.deepEqual(
    plan.manual.map((r) => r.slice(0, 4).join(" ")),
    [
      "M001 PJ001 2026年10月後半 ",
      "M001 PJ001 2026年11月前半 ",
      "M001 PJ002 2026年10月前半 ",
      "M001 PJ002 2026年11月前半 1",
      "M001 PJ003 2026年10月前半 ",
      "M001 PJ003 2026年10月後半 ",
      "M001 PJ003 2026年11月前半 ",
    ],
  );
});
