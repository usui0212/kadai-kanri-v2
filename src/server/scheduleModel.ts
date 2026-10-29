/**
 * スケジュール表の中身を組み立てる (シートには触らない純粋な処理)。
 * メンバごとに、担当 PJ の予定・実績の行と、メンバ合計 (予定・実績・休暇・稼働率) の行を作る。
 * 稼働率は 予定 ÷ (営業日数 − 休暇日数)。
 */
import { fromNullable } from "../shared/maybe";
import { naturalCompare } from "../shared/sheets";

/** スケジュール表の列になる期間 */
export type SchedulePeriod = {
  /** 期間のラベル (2026年10月前半 など) */
  label: string;
  /** 営業日数 */
  bizDays: number;
};

/** スケジュール表の元データ */
export type ScheduleInput = {
  /** 設定シートの期間 */
  periods: readonly SchedulePeriod[];
  /** メンバマスタの順 */
  members: readonly { id: string; name: string }[];
  /** PJマスタの順 */
  pjs: readonly { code: string; name: string }[];
  /** PJメンバ割当 */
  assigns: readonly { pjCd: string; memberId: string }[];
  /** メンバ工数入力 (予定・実績は人日) */
  efforts: readonly { memberId: string; pjCd: string; period: string; plan: number; actual: number }[];
  /** メンバID → 期間の順の休暇日数 (shared/vacation.ts。省略・無いメンバは 0) */
  vacations?: ReadonlyMap<string, readonly number[]>;
};

/** スケジュール表の行の種類 (PJ ごとの予定・実績 / メンバ合計の予定・実績 / 稼働率) */
export type ScheduleRowKind = "plan" | "actual" | "totalPlan" | "totalActual" | "vacation" | "rate";

/** スケジュール表の 1 行 */
export type ScheduleRow = {
  /** 行の種類 */
  kind: ScheduleRowKind;
  /** メンバID */
  memberId: string;
  /** メンバの名前 (マスタに無ければ「(未登録)」) */
  memberName: string;
  /** PJコード (合計・稼働率の行は空文字) */
  pjCd: string;
  /** PJ名 (合計の行は「合計」、稼働率の行は「稼働率」) */
  pjName: string;
  /** 区分の表示 */
  label: string;
  /** PJメンバ割当に無い組み合わせ (工数だけ入っている) */
  unassigned: boolean;
  /** メンバの最初の行 */
  firstOfMember: boolean;
  /** 全期間の合計 (稼働率の行は全期間の割合) */
  total: number;
  /** 期間ごとの値 (稼働率の行は割合) */
  cells: number[];
  /** 期間ごとの稼働できる日数 (営業日数 − 休暇日数)。予定合計の行だけ (色分けに使う) */
  capacity?: number[];
};

/** マスタに無いメンバ・PJ の名前の代わりに表示する文字列 */
const UNREGISTERED = "(未登録)";

/**
 * 合計する。
 * @param values 数値
 * @returns 合計
 */
const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/**
 * 小数第 2 位に丸める (浮動小数点の誤差を消す)。
 * @param n 数値
 * @returns 丸めた数値
 */
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * スケジュール表の行を組み立てる。
 * メンバごとに、担当 PJ (割当または工数のある PJ) の予定・実績の行と、合計・稼働率の行を並べる。
 * @param input スケジュール表の元データ
 * @returns スケジュール表の行 (メンバマスタの順、マスタに無いメンバは末尾)
 */
export const buildSchedule = ({ periods, members, pjs, assigns, efforts, vacations = new Map() }: ScheduleInput): ScheduleRow[] => {
  /** PJコード → PJ名 */
  const pjName = new Map(pjs.map(({ code, name }) => [code, name]));
  /** PJコード → PJマスタでの順番 */
  const pjOrder = new Map(pjs.map(({ code }, i) => [code, i]));
  /** 期間のラベル → 列の位置 */
  const periodIndex = new Map(periods.map(({ label }, i) => [label, i]));
  /** 割当のあるメンバ × PJ の組み合わせ (メンバID と PJコードを U+001F でつないだもの) */
  const assigned = new Set(assigns.map(({ pjCd, memberId }) => `${memberId}\u001f${pjCd}`));

  /** メンバマスタにあるメンバID */
  const knownMembers = new Set(members.map(({ id }) => id));
  /** マスタに無いが、割当・工数のあるメンバ (末尾に出す) */
  const extraMembers =[...new Set([...assigns.map(({ memberId }) => memberId), ...efforts.map(({ memberId }) => memberId)])]
    .filter((id) => id !== "" && !knownMembers.has(id))
    .sort(naturalCompare)
    .map((id) => ({ id, name: UNREGISTERED }));

  /**
   * PJマスタの順に並べる比較関数 (マスタに無い PJ は末尾に自然順)。
   * @param a PJコード
   * @param b PJコード
   * @returns a が前なら負、後なら正
   */
  const byPjOrder = (a: string, b: string) =>
    fromNullable(pjOrder.get(a)).getOrElse(Number.MAX_SAFE_INTEGER) -
      fromNullable(pjOrder.get(b)).getOrElse(Number.MAX_SAFE_INTEGER) || naturalCompare(a, b);

  /**
   * 期間ごとの合計 (期間が設定シートに無い工数は数えない)。
   * @param rows 集計する工数
   * @param pick 工数から合計する値 (予定か実績) を取り出す関数
   * @returns 期間の順の合計
   */
  const perPeriod = (rows: typeof efforts, pick: (e: (typeof efforts)[number]) => number): number[] =>
    rows.reduce(
      (acc, e) =>
        fromNullable(periodIndex.get(e.period))
          .map((i) => acc.map((v, j) => (j === i ? round(v + pick(e)) : v)))
          .getOrElse(acc),
      periods.map(() => 0),
    );

  return [...members, ...extraMembers].flatMap(({ id: memberId, name: memberName }) => {
    /** このメンバの工数 */
    const own = efforts.filter((e) => e.memberId === memberId);
    /** このメンバの担当 PJ (割当または工数のある PJ。PJマスタの順) */
    const pjCodes = [
      ...new Set([
        ...assigns.filter((a) => a.memberId === memberId).map(({ pjCd }) => pjCd),
        ...own.map(({ pjCd }) => pjCd),
      ]),
    ]
      .filter((code) => code !== "")
      .sort(byPjOrder);

    /** このメンバの全行に共通の値 */
    const base = { memberId, memberName, firstOfMember: false };
    /** PJ ごとの予定・実績の行 */
    const pjRows = pjCodes.flatMap((pjCd): ScheduleRow[] => {
      /** このメンバ × PJ の工数 */
      const rows = own.filter((e) => e.pjCd === pjCd);
      /** 予定・実績の行に共通の値 */
      const common = {
        ...base,
        pjCd,
        pjName: fromNullable(pjName.get(pjCd)).getOrElse(UNREGISTERED),
        unassigned: !assigned.has(`${memberId}\u001f${pjCd}`),
      };
      const plan = perPeriod(rows, ({ plan }) => plan);
      const actual = perPeriod(rows, ({ actual }) => actual);
      return [
        { ...common, kind: "plan", label: "予定", total: round(sum(plan)), cells: plan },
        { ...common, kind: "actual", label: "実績", total: round(sum(actual)), cells: actual },
      ];
    });

    /** 期間ごとの予定工数の合計 */
    const totalPlan = perPeriod(own, ({ plan }) => plan);
    /** 期間ごとの実績工数の合計 */
    const totalActual = perPeriod(own, ({ actual }) => actual);
    /** 期間ごとの休暇日数 */
    const vacation = periods.map((_, i) => fromNullable(vacations.get(memberId)).map((days) => days[i] ?? 0).getOrElse(0));
    /** 期間ごとの稼働できる日数 (営業日数 − 休暇日数。0 未満にはしない) */
    const capacity = periods.map(({ bizDays }, i) => Math.max(round(bizDays - (vacation[i] ?? 0)), 0));
    /**
     * 稼働率 (工数 ÷ 稼働できる日数)。
     * @param days 工数 (人日)
     * @param cap 稼働できる日数
     * @returns 稼働率 (稼働できる日数が 0 なら、工数があれば 9.99 (超過)、無ければ 0)
     */
    const rateOf = (days: number, cap: number) => (cap > 0 ? round(days / cap) : days > 0 ? 9.99 : 0);
    /** 合計・稼働率の行に共通の値 */
    const totals = { ...base, pjCd: "", pjName: "合計", unassigned: false };
    /** 休暇がある期間があるか (無ければ休暇の行は出さない) */
    const hasVacation = vacation.some((d) => d > 0);
    /** 合計 (予定・実績)・休暇・稼働率の行 */
    const summaryRows: ScheduleRow[] = [
      { ...totals, kind: "totalPlan", label: "予定", total: round(sum(totalPlan)), cells: totalPlan, capacity },
      { ...totals, kind: "totalActual", label: "実績", total: round(sum(totalActual)), cells: totalActual },
      ...(hasVacation
        ? [{ ...totals, pjName: "休暇", kind: "vacation" as const, label: "休暇日数", total: round(sum(vacation)), cells: vacation }]
        : []),
      {
        ...totals,
        pjName: "稼働率",
        kind: "rate",
        label: hasVacation ? "予定÷(営業日−休暇)" : "予定÷営業日",
        total: rateOf(sum(totalPlan), sum(capacity)),
        cells: totalPlan.map((days, i) => rateOf(days, capacity[i] ?? 0)),
      },
    ];

    return [...pjRows, ...summaryRows].map((row, i) => ({ ...row, firstOfMember: i === 0 }));
  });
};

/**
 * 期間のラベルを月と前半・後半に分ける: "2026年10月前半" → { month: "2026年10月", half: "前半" }。
 * @param label 期間のラベル
 * @returns 月と前半・後半 (形式が違えば month にラベル全体、half は空文字)
 */
export const splitPeriodLabel = (label: string): { month: string; half: string } =>
  fromNullable(label.match(/^(.+月)(前半|後半)$/))
    .map(([, month, half]) => ({ month, half }))
    .getOrElse({ month: label, half: "" });
