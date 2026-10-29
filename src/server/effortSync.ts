/**
 * PJメンバ割当 → メンバ工数入力 の行の同期 (シートの読み書き)。
 * 計画は shared/effortSync.ts の planEffortSync が立てる。
 * - 取り込み行 (取込ID のある行) の位置と値は変えない。手入力の行の位置だけを書き直す
 * - 参加時期 (PJ参加開始時期〜PJ参加終了時期。空欄なら PJ開始時期〜PJ終了時期) に重なる期間の行だけを作る
 * - 呼ばれるタイミング: PJメンバ割当・PJマスタの時期の編集 (onEdit)・CSV 取り込み・期間の追加・メニュー / ボタン
 */
import { planEffortSync, type EffortSyncPlan } from "../shared/effortSync";
import { SHEET } from "./layout";
import { readPeriods } from "./periods";
import { readSheetRows, writeRowsAt } from "./rows";
import { readAssignments } from "./assignDates";
import { getSheet, ss } from "./sheet";

/** 同期の結果 */
export type EffortSyncResult = Pick<EffortSyncPlan, "added" | "removed">;

/** 何もしなかったときの結果 */
const NO_CHANGE: EffortSyncResult = { added: 0, removed: 0 };

/**
 * 同期する (ロックは呼び出し元で取ること)。
 * @returns 足した行・消した行の数
 */
export const syncEffortRowsUnlocked = (): EffortSyncResult =>
  getSheet(SHEET.EFFORT)
    .map((sheet): EffortSyncResult => {
      const { rows, lastUsed } = readSheetRows(sheet, SHEET.EFFORT);
      /** 今日 (yyyy-MM-dd) */
      const today = Utilities.formatDate(new Date(), ss().getSpreadsheetTimeZone(), "yyyy-MM-dd");
      const periods = readPeriods();
      const plan = planEffortSync({
        // 参加時期が空欄なら PJマスタの PJ開始時期・PJ終了時期を使う
        assignments: readAssignments(),
        periodLabels: periods.map(({ label }) => label),
        periodRanges: periods,
        targetPeriods: periods.filter(({ end }) => end >= today).map(({ label }) => label),
        rows,
      });
      if (!plan.changed) return NO_CHANGE;

      /** 手入力の行を置ける位置 (取込ID の無い行。空行も含む) */
      const positions = rows.filter(({ importId }) => importId === "").map(({ row }) => row);
      writeRowsAt(sheet, SHEET.EFFORT, positions, lastUsed, plan.manual.map((values) => ({ values, meta: [] })));
      return { added: plan.added, removed: plan.removed };
    })
    .getOrElse(NO_CHANGE);

/**
 * 同期する (ほかの処理と同時に走らないようロックを取る)。
 * @returns 足した行・消した行の数 (ロックが取れなければ何もしない)
 */
export const syncEffortRows = (): EffortSyncResult => {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(20 * 1000)) return NO_CHANGE;
  try {
    return syncEffortRowsUnlocked();
  } finally {
    lock.releaseLock();
  }
};

/**
 * 同期の結果のメッセージ。
 * @param result 同期の結果
 * @returns メッセージ (変更が無ければ空文字)
 */
export const syncMessage = ({ added, removed }: EffortSyncResult): string =>
  added === 0 && removed === 0
    ? ""
    : `メンバ工数入力: ${[added > 0 ? `${added} 行を追加` : "", removed > 0 ? `工数が空の ${removed} 行を削除` : ""]
        .filter((s) => s !== "")
        .join("、")}しました。`;
