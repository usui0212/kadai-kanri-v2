/**
 * Maybe モナド (値が「ある (Some)」か「ない (None)」かを表す型)。
 * null / undefined のチェックを if や三項演算子で書く代わりに、
 * map / flatMap / filter をつないで処理し、最後に getOrElse / match で値を取り出す。
 *
 *   fromNullable(sheet)                  // Sheet | null → Maybe<Sheet>
 *     .filter((s) => s.getLastRow() >= 2) // 条件を満たさなければ None
 *     .map((s) => s.getDataRange().getValues())
 *     .getOrElse([]);                     // None のときの既定値
 */

export type Maybe<T> = {
  /** 値があるか */
  readonly isSome: boolean;
  /** 値がないか */
  readonly isNone: boolean;
  /** 値があれば変換する */
  map: <U>(f: (value: T) => U) => Maybe<U>;
  /** 値があれば、Maybe を返す処理につなぐ */
  flatMap: <U>(f: (value: T) => Maybe<U>) => Maybe<U>;
  /** 条件を満たさなければ None にする */
  filter: (predicate: (value: T) => boolean) => Maybe<T>;
  /** None のとき、別の Maybe を試す */
  orElse: <U>(alternative: () => Maybe<U>) => Maybe<T | U>;
  /** 値を取り出す (None なら既定値) */
  getOrElse: <U>(fallback: U) => T | U;
  /** 値を取り出す (None なら関数を呼んで既定値を作る) */
  getOrElseGet: <U>(fallback: () => U) => T | U;
  /** 値を取り出す (None なら例外を投げる) */
  getOrThrow: (message: string) => T;
  /** Some / None それぞれの処理を行い、結果を返す */
  match: <U>(cases: { some: (value: T) => U; none: () => U }) => U;
  /** 値があるときだけ副作用を実行する */
  ifSome: (f: (value: T) => void) => Maybe<T>;
};

/**
 * 値がある (Some) Maybe を作る。
 * @param value 包む値
 * @returns value を持つ Some
 */
export const some = <T>(value: T): Maybe<T> => {
  /** filter / orElse / ifSome で自分自身を返すための参照 */
  const self: Maybe<T> = {
    isSome: true,
    isNone: false,
    map: (f) => some(f(value)),
    flatMap: (f) => f(value),
    filter: (predicate) => (predicate(value) ? self : none),
    orElse: () => self,
    getOrElse: () => value,
    getOrElseGet: () => value,
    getOrThrow: () => value,
    match: ({ some: onSome }) => onSome(value),
    ifSome: (f) => {
      f(value);
      return self;
    },
  };
  return self;
};

/** 値がない (None) Maybe。どの型の Maybe としても使える唯一の値 */
export const none: Maybe<never> = {
  isSome: false,
  isNone: true,
  map: () => none,
  flatMap: () => none,
  filter: () => none,
  orElse: (alternative) => alternative(),
  getOrElse: (fallback) => fallback,
  getOrElseGet: (fallback) => fallback(),
  getOrThrow: (message) => {
    throw new Error(message);
  },
  match: ({ none: onNone }) => onNone(),
  ifSome: () => none,
};

/**
 * null / undefined を None、それ以外を Some にする。
 * @param value null / undefined かもしれない値
 * @returns 値があれば Some、なければ None
 */
export const fromNullable = <T>(value: T | null | undefined): Maybe<NonNullable<T>> =>
  value === null || value === undefined ? none : some(value as NonNullable<T>);

/**
 * null / undefined / 空文字を None にする。
 * @param value 文字列 (null / undefined も可)
 * @returns 空でない文字列なら Some、それ以外は None
 */
export const fromString = (value: string | null | undefined): Maybe<string> =>
  fromNullable(value).filter((s) => s !== "");

/**
 * 条件を満たせば Some、満たさなければ None。
 * @param value 判定する値
 * @param predicate 条件
 * @returns 条件を満たせば value の Some、満たさなければ None
 */
export const fromPredicate = <T>(value: T, predicate: (value: T) => boolean): Maybe<T> =>
  predicate(value) ? some(value) : none;

/** Maybe のタプル型から、中身の値のタプル型を取り出す ([Maybe<A>, Maybe<B>] → [A, B]) */
type Values<T extends readonly Maybe<unknown>[]> = { [K in keyof T]: T[K] extends Maybe<infer V> ? V : never };

/**
 * すべて Some のときだけ、値をタプルにまとめた Some を返す。
 * @param maybes まとめる Maybe (いくつでも)
 * @returns すべて Some なら値のタプルの Some、1 つでも None なら None
 */
export const all = <T extends readonly Maybe<unknown>[]>(...maybes: T): Maybe<Values<T>> =>
  maybes.every(({ isSome }) => isSome)
    ? some(maybes.map((m) => m.getOrThrow("unreachable")) as unknown as Values<T>)
    : none;
