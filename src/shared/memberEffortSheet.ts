/**
 * 工数入力専用スプレッドシートの行組み立て・編集反映 (純粋な処理)。
 * サーバー側 (server/memberEffortSheets.ts) とテスト (tests/memberEffortSheet.test.ts) で共通利用する。
 */

/** 専用スプレッドシートの「メンバ工数入力」シートの見出し (A〜G 列) */
export const MEMBER_EFFORT_HEADERS = [
  "メンバID",
  "PJコード",
  "期間",
  "予定工数",
  "実績工数",
  "PJ名",
  "名前",
] as const;

/** セル値をトリムした文字列にする */
const cellStr = (v: unknown): string => (v == null ? "" : String(v).trim());

/** 複合キー (メンバID, PJコード, 期間) */
const rowKey = (memberId: string, pjCd: string, period: string): string => `${memberId}\t${pjCd}\t${period}`;

/** 工数値を比較用の値に正規化する (空文字は ""、数値は数値のまま) */
const normDays = (v: unknown): string | number => {
  if (v === "" || v == null) return "";
  if (typeof v === "number") return Number.isNaN(v) ? "" : v;
  const s = String(v).trim();
  if (s === "") return "";
  const n = Number(s);
  return Number.isNaN(n) ? s : n;
};

/**
 * 課題管理表V2の「メンバ工数入力」から、指定メンバ用の専用シート行を組み立てる。
 * @param params.memberId 対象メンバID
 * @param params.memberName 対象メンバ名
 * @param params.effortRows 課題管理表V2の「メンバ工数入力」の入力列 (A〜E 列)
 * @param params.pjNames PJコード → PJ名 のマップ
 * @returns 専用シートの 2 行目以降に書き込む行 (A〜G 列)
 */
export const buildMemberEffortRows = (params: {
  memberId: string;
  memberName: string;
  effortRows: ReadonlyArray<ReadonlyArray<unknown>>;
  pjNames: ReadonlyMap<string, string>;
}): unknown[][] => {
  const { memberId, memberName, effortRows, pjNames } = params;
  const targetId = memberId.trim();
  return effortRows
    .filter((r) => cellStr(r[0]) === targetId)
    .map((r) => {
      const pjCd = cellStr(r[1]);
      const period = cellStr(r[2]);
      const planDays = r[3] ?? "";
      const actualDays = r[4] ?? "";
      const pjName = pjNames.get(pjCd) ?? "(未登録)";
      return [targetId, pjCd, period, planDays, actualDays, pjName, memberName];
    });
};

/**
 * 専用シートで編集された行を、課題管理表V2の「メンバ工数入力」の行 (A〜E 列) へ反映する。
 * 対象メンバ以外のメンバIDが書かれた行は無視する (他メンバの工数改ざん防止)。
 * @param params.mainRows 課題管理表V2の「メンバ工数入力」の既存行 (A〜E 列)
 * @param params.editedRows 専用シートから読み込んだ編集対象行 (A〜E 列)
 * @param params.targetMemberId この専用シートの所有者であるメンバID
 * @returns 更新後の行配列と変更の有無・件数
 */
export const applyMemberEffortEdits = (params: {
  mainRows: ReadonlyArray<ReadonlyArray<unknown>>;
  editedRows: ReadonlyArray<ReadonlyArray<unknown>>;
  targetMemberId: string;
}): { updatedRows: unknown[][]; changed: boolean; updatedCount: number; addedCount: number } => {
  const targetId = params.targetMemberId.trim();
  const updatedRows: unknown[][] = params.mainRows.map((r) => [
    r[0] ?? "",
    r[1] ?? "",
    r[2] ?? "",
    r[3] ?? "",
    r[4] ?? "",
  ]);

  const indexByKey = new Map<string, number>();
  updatedRows.forEach((r, idx) => {
    const m = cellStr(r[0]);
    const p = cellStr(r[1]);
    const per = cellStr(r[2]);
    if (m !== "" && p !== "" && per !== "") {
      indexByKey.set(rowKey(m, p, per), idx);
    }
  });

  let updatedCount = 0;
  let addedCount = 0;

  params.editedRows.forEach((edited) => {
    const m = cellStr(edited[0]);
    const p = cellStr(edited[1]);
    const per = cellStr(edited[2]);
    if (m !== targetId || p === "" || per === "") return;

    const nextPlan = normDays(edited[3]);
    const nextActual = normDays(edited[4]);
    const key = rowKey(m, p, per);
    const existingIdx = indexByKey.get(key);

    if (existingIdx !== undefined) {
      const cur = updatedRows[existingIdx];
      const curPlan = normDays(cur[3]);
      const curActual = normDays(cur[4]);
      if (curPlan !== nextPlan || curActual !== nextActual) {
        updatedRows[existingIdx] = [cur[0], cur[1], cur[2], nextPlan, nextActual];
        updatedCount += 1;
      }
    } else if (nextPlan !== "" || nextActual !== "") {
      updatedRows.push([targetId, p, per, nextPlan, nextActual]);
      indexByKey.set(key, updatedRows.length - 1);
      addedCount += 1;
    }
  });

  return {
    updatedRows,
    changed: updatedCount > 0 || addedCount > 0,
    updatedCount,
    addedCount,
  };
};

/** 末尾の空行を取り除く */
const trimTrailingEmptyRows = (rows: ReadonlyArray<ReadonlyArray<unknown>>): ReadonlyArray<ReadonlyArray<unknown>> => {
  let end = rows.length;
  while (end > 0) {
    const row = rows[end - 1];
    const hasValue = Array.from({ length: MEMBER_EFFORT_HEADERS.length }, (_, i) => cellStr(row[i])).some((s) => s !== "");
    if (hasValue) break;
    end -= 1;
  }
  return rows.slice(0, end);
};

/**
 * 専用シートの既存セル内容と新しく書き込む内容に差分があるかを判定する。
 * @param existingRows 既存シートの 2 行目以降 (A〜G 列)
 * @param nextRows これから書き込む行 (A〜G 列)
 * @returns 更新されたセル（または行数の増減）があれば true
 */
export const hasMemberEffortSheetChanges = (
  existingRows: ReadonlyArray<ReadonlyArray<unknown>>,
  nextRows: ReadonlyArray<ReadonlyArray<unknown>>,
): boolean => {
  const cur = trimTrailingEmptyRows(existingRows);
  const next = trimTrailingEmptyRows(nextRows);
  if (cur.length !== next.length) return true;

  for (let r = 0; r < cur.length; r += 1) {
    for (let c = 0; c < MEMBER_EFFORT_HEADERS.length; c += 1) {
      const a = cur[r][c];
      const b = next[r][c];
      if (c === 3 || c === 4) {
        if (normDays(a) !== normDays(b)) return true;
      } else {
        if (cellStr(a) !== cellStr(b)) return true;
      }
    }
  }
  return false;
};
