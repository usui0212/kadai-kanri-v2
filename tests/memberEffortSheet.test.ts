import { test } from "node:test";
import assert from "node:assert/strict";
import { applyMemberEffortEdits, buildMemberEffortRows } from "../src/shared/memberEffortSheet";

test("buildMemberEffortRows: 対象メンバの行だけを抽出し、予定工数・実績工数・PJ名・名前を並べる", () => {
  const pjNames = new Map([
    ["PJ01", "基幹刷新"],
    ["PJ02", "新規開発"],
  ]);
  const effortRows = [
    ["M01", "PJ01", "2026年11月前半", 5, 4.5],
    ["M02", "PJ01", "2026年11月前半", 3, ""],
    ["M01", "PJ99", "2026年11月後半", 2, ""],
  ];

  const result = buildMemberEffortRows({
    memberId: "M01",
    memberName: "山田太郎",
    effortRows,
    pjNames,
  });

  assert.deepEqual(result, [
    ["M01", "PJ01", "2026年11月前半", 5, 4.5, "基幹刷新", "山田太郎"],
    ["M01", "PJ99", "2026年11月後半", 2, "", "(未登録)", "山田太郎"],
  ]);
});

test("applyMemberEffortEdits: 対象メンバの予定工数・実績工数を既存行へ反映し、他メンバの行は無視する", () => {
  const mainRows = [
    ["M01", "PJ01", "2026年11月前半", 5, ""],
    ["M02", "PJ01", "2026年11月前半", 3, 2],
  ];
  const editedRows = [
    ["M01", "PJ01", "2026年11月前半", 5, 4.5],
    ["M02", "PJ01", "2026年11月前半", 99, 99], // 他メンバは改ざんできない
    ["M01", "PJ02", "2026年11月後半", "", 1.5], // 新規行
  ];

  const res = applyMemberEffortEdits({
    mainRows,
    editedRows,
    targetMemberId: "M01",
  });

  assert.equal(res.changed, true);
  assert.equal(res.updatedCount, 1);
  assert.equal(res.addedCount, 1);
  assert.deepEqual(res.updatedRows, [
    ["M01", "PJ01", "2026年11月前半", 5, 4.5],
    ["M02", "PJ01", "2026年11月前半", 3, 2],
    ["M01", "PJ02", "2026年11月後半", "", 1.5],
  ]);
});

test("applyMemberEffortEdits: 変更が無ければ changed は false", () => {
  const mainRows = [["M01", "PJ01", "2026年11月前半", 5, 4]];
  const editedRows = [["M01", "PJ01", "2026年11月前半", "5", "4"]];

  const res = applyMemberEffortEdits({
    mainRows,
    editedRows,
    targetMemberId: "M01",
  });

  assert.equal(res.changed, false);
  assert.equal(res.updatedCount, 0);
  assert.equal(res.addedCount, 0);
});
