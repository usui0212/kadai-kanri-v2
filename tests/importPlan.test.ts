import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "../src/shared/csv";
import { planImport, resolvePeriod } from "../src/shared/importPlan";
import { INPUT_SHEETS } from "../src/shared/sheets";
import type { PeriodDef } from "../src/shared/types";

const periods: PeriodDef[] = [
  { label: "2026年10月前半", start: "2026-10-01", end: "2026-10-15" },
  { label: "2026年10月後半", start: "2026-10-16", end: "2026-10-31" },
];
const refs = { members: new Set(["12345", "54321"]), pjs: new Set(["TEST", "TEST2"]), periods };

test("parseCsv: BOM・引用符・改行・空行", () => {
  const rows = parseCsv('﻿a,b,c\r\n"x,1","y ""q""","line1\nline2"\r\n\r\n,,\n1,2,3');
  assert.deepEqual(rows, [
    ["a", "b", "c"],
    ["x,1", 'y "q"', "line1\nline2"],
    ["1", "2", "3"],
  ]);
});

test("resolvePeriod: ラベル・日付どちらでも", () => {
  assert.equal(resolvePeriod(periods, "2026年10月後半").getOrElse(""), "2026年10月後半");
  assert.equal(resolvePeriod(periods, "2026/10/15").getOrElse(""), "2026年10月前半");
  assert.equal(resolvePeriod(periods, "2026-10-16").getOrElse(""), "2026年10月後半");
  assert.equal(resolvePeriod(periods, "２０２６年１０月３１日").getOrElse(""), "2026年10月後半");
  assert.equal(resolvePeriod(periods, "2026/11/01").isNone, true);
});

test("planImport: 見出し名で列を対応づけ、型を変換する", () => {
  const csv = parseCsv("期間,PJコード,メンバID,予定工数,備考\n2026/10/01,TEST,12345,\"1,5\",x\n2026年10月後半,TEST,12345,２,");
  const plan = planImport(INPUT_SHEETS.メンバ工数入力, csv, [], refs);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.rows, [
    ["12345", "TEST", "2026年10月前半", 15, ""],
    ["12345", "TEST", "2026年10月後半", 2, ""],
  ]);
  assert.ok(plan.warnings.some((w) => w.includes("実績工数")));
  assert.ok(plan.warnings.some((w) => w.includes("備考")));
});

test("planImport: エラー (必須・数値・期間・選択肢・重複・見出し不足)", () => {
  const effort = planImport(
    INPUT_SHEETS.メンバ工数入力,
    parseCsv("メンバID,PJコード,期間,予定工数\n12345,TEST,2026/12/01,-1\n,TEST,2026年10月前半,1\n12345,TEST,2026/10/02,1\n12345,TEST,2026年10月前半,2"),
    [],
    refs,
  );
  assert.ok(effort.errors.some((e) => e.startsWith("2行目") && e.includes("期間")));
  assert.ok(effort.errors.some((e) => e.startsWith("2行目") && e.includes("0 以上")));
  assert.ok(effort.errors.some((e) => e.startsWith("3行目") && e.includes("必須")));
  assert.ok(effort.errors.some((e) => e.startsWith("5行目") && e.includes("4 行目と重複")));

  const member = planImport(INPUT_SHEETS.メンバマスタ, parseCsv("メンバID,名前,属性\nA,山田,派遣"), [], refs);
  assert.ok(member.errors.some((e) => e.includes("社員 / BP")));

  const missing = planImport(INPUT_SHEETS.PJメンバ割当, parseCsv("PJコード\nTEST"), [], refs);
  assert.ok(missing.errors.some((e) => e.includes("「メンバID」がありません")));
});

test("planImport: 未登録のマスタは警告 (取り込みは可)", () => {
  const plan = planImport(INPUT_SHEETS.PJメンバ割当, parseCsv("PJコード,メンバID\nNEW,99999"), [], refs);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.warnings.length, 2);
});

test("planImport: 既存行との突き合わせ (追加・更新 / 全件置き換え)", () => {
  const existing = [
    { values: ["TEST", "test", 100000] }, // CSV にある → 更新
    { values: ["LOCAL", "手入力", 1] }, // CSV に無い → 追加・更新なら残す / 全件置き換えなら消す
    { values: ["", "", ""] }, // 空行 → 数えない
  ];
  const csv = parseCsv("PJコード,PJ名,見積費用\nTEST,新,200000\nNEW,新規,");
  const merge = planImport(INPUT_SHEETS.PJマスタ, csv, existing, refs, "merge");
  assert.deepEqual(merge.errors, []);
  assert.equal(merge.updated, 1);
  assert.equal(merge.added, 1);
  assert.equal(merge.removed, 0);
  assert.deepEqual(
    merge.kept.map(({ values: [code] }) => code),
    ["LOCAL"],
  );
  assert.deepEqual(merge.rows, [
    ["TEST", "新", 200000, "", ""],
    ["NEW", "新規", "", "", ""],
  ]);

  const replace = planImport(INPUT_SHEETS.PJマスタ, csv, existing, refs, "replace");
  assert.equal(replace.removed, 1);
  assert.deepEqual(replace.kept, []);
});

test("planImport: データ行が無い", () => {
  assert.ok(planImport(INPUT_SHEETS.PJマスタ, parseCsv("PJコード,PJ名"), [], refs).errors.length > 0);
  assert.ok(planImport(INPUT_SHEETS.PJマスタ, parseCsv(""), [], refs).errors.length > 0);
});

test("planImport: 日付の列 (PJマスタの PJ開始時期・PJ終了時期)", () => {
  const plan = planImport(
    INPUT_SHEETS.PJマスタ,
    parseCsv("PJコード,PJ名,PJ開始時期,PJ終了時期\nP1,a,2026-10-1,２０２７年３月３１日\nP2,b,,\nP3,c,2026/13/01,\nP4,d,2027/04/01,2026/10/01"),
    [],
    refs,
  );
  assert.deepEqual(plan.rows.slice(0, 2), [
    ["P1", "a", "", "2026/10/01", "2027/03/31"],
    ["P2", "b", "", "", ""],
  ]);
  assert.ok(plan.errors.some((e) => e.startsWith("4行目") && e.includes("日付")));
  assert.ok(plan.errors.some((e) => e.startsWith("5行目") && e.includes("より前")));
});

test("planImport: PJメンバ割当の参加時期は、空欄なら PJ の時期を入れる", () => {
  const pjDates = new Map([
    ["TEST", { start: "2026/10/01", end: "2027/03/31" }],
    ["TEST2", { start: "", end: "" }],
  ]);
  const plan = planImport(
    INPUT_SHEETS.PJメンバ割当,
    parseCsv(
      "PJコード,メンバID,PJ参加開始時期,PJ参加終了時期\n" +
        "TEST,12345,,\n" + // 両方 PJ の時期
        "TEST,54321,2026/11/01,\n" + // 終了だけ PJ の時期
        "TEST2,12345,,\n" + // PJ に時期が無い → 空欄のまま
        "TEST2,54321,2026/09/01,2027/04/30", // PJ の時期が無いので警告なし
    ),
    [],
    { ...refs, pjDates },
  );
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.rows, [
    ["TEST", "12345", "2026/10/01", "2027/03/31"],
    ["TEST", "54321", "2026/11/01", "2027/03/31"],
    ["TEST2", "12345", "", ""],
    ["TEST2", "54321", "2026/09/01", "2027/04/30"],
  ]);
  assert.deepEqual(plan.warnings, []);
});

test("planImport: 参加時期が PJ の時期の外なら警告、開始 > 終了ならエラー", () => {
  const pjDates = new Map([["TEST", { start: "2026/10/01", end: "2027/03/31" }]]);
  const plan = planImport(
    INPUT_SHEETS.PJメンバ割当,
    parseCsv("PJコード,メンバID,PJ参加開始時期,PJ参加終了時期\nTEST,12345,2026/09/15,2027/04/01\nTEST,54321,2027/01/01,2026/12/31"),
    [],
    { ...refs, pjDates },
  );
  assert.equal(plan.warnings.filter((w) => w.startsWith("2行目")).length, 2);
  assert.ok(plan.errors.some((e) => e.startsWith("3行目") && e.includes("より前")));
});

test("planImport: CSV に無い列は、同じキーの行のシートの値を残す (取込行・手入力の行とも)", () => {
  const existing = [
    { values: ["P1", "旧名", 100, new Date(2026, 9, 1), new Date(2027, 2, 31)] },
    { values: ["P2", "手入力", 200, "2026/11/01", ""] },
  ];
  const plan = planImport(INPUT_SHEETS.PJマスタ, parseCsv("PJコード,PJ名,見積費用\nP1,新名,150\nP2,手入力2,\nP3,新規,1"), existing, refs);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.rows, [
    ["P1", "新名", 150, "2026/10/01", "2027/03/31"],
    ["P2", "手入力2", "", "2026/11/01", ""],
    ["P3", "新規", 1, "", ""],
  ]);
  assert.ok(plan.warnings.some((w) => w.includes("PJ開始時期") && w.includes("値を残します")));
});

test("planImport: PJメンバ割当の参加時期は、シートの値 → PJ の時期 の順で決まる", () => {
  const pjDates = new Map([["TEST", { start: "2026/10/01", end: "2027/03/31" }]]);
  const existing = [{ values: ["TEST", "12345", new Date(2026, 10, 1), ""] }];
  const plan = planImport(INPUT_SHEETS.PJメンバ割当, parseCsv("PJコード,メンバID\nTEST,12345\nTEST,54321"), existing, { ...refs, pjDates });
  assert.deepEqual(plan.rows, [
    ["TEST", "12345", "2026/11/01", "2027/03/31"],
    ["TEST", "54321", "2026/10/01", "2027/03/31"],
  ]);
});

test("planImport: 休暇予定 (日付のキー・期間の中・区分)", () => {
  const existing = [{ values: ["12345", new Date(2026, 9, 5), "", "全日", "旧"] }];
  const plan = planImport(
    INPUT_SHEETS.休暇予定,
    parseCsv(
      "メンバID,休暇開始日,休暇終了日,区分,備考\n" +
        "12345,2026/10/05,,午前半休,通院\n" + // 既存の行 (Date) と同じキー → 更新
        "54321,2026/10/20,2026/10/31,,\n" +
        "54321,2026/11/01,,,\n" + // 期間の外
        "12345,2026/10/10,,半日,", // 区分が違う
    ),
    existing,
    refs,
  );
  assert.equal(plan.updated, 1);
  assert.ok(plan.errors.some((e) => e.startsWith("4行目") && e.includes("期間") && e.includes("外")));
  assert.ok(plan.errors.some((e) => e.startsWith("5行目") && e.includes("区分")));
  const [first] = plan.rows;
  assert.deepEqual(first, ["12345", "2026/10/05", "", "午前半休", "通院"]);
});
