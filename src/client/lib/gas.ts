/**
 * google.script.run を async/await で呼び出せる型安全なラッパー。
 * 開発時 (npm run dev) はブラウザ上で動くモックサーバーに切り替わる。
 */
import type { ServerApi } from "../../shared/api";
import { fromNullable, type Maybe } from "../../shared/maybe";

/** google.script.run の型 (成功・失敗のコールバックを付けてからサーバー関数を呼ぶ) */
type Runner = {
  /** 成功時のコールバックを付ける */
  withSuccessHandler: (cb: (v: unknown) => void) => Runner;
  /** 失敗時のコールバックを付ける */
  withFailureHandler: (cb: (e: Error) => void) => Runner;
} & Record<string, (...args: unknown[]) => void>;

/** HtmlService の iframe 内の window.google の型 (使う部分だけ) */
type GoogleScript = { script: { run: Runner; host: { close: () => void } } };

/**
 * HtmlService の iframe 内でだけ存在する window.google を取得する (開発時などは None)。
 * @returns window.google の Some、google.script.run が無ければ None
 */
const getGoogle = (): Maybe<GoogleScript> =>
  fromNullable((window as Window & { google?: GoogleScript }).google)
    .flatMap((google) => fromNullable(google.script).flatMap(({ run }) => fromNullable(run)).map(() => google));

/** サーバー関数 K の戻り値の型 */
type Result<K extends keyof ServerApi> = ReturnType<ServerApi[K]>;

/**
 * Apps Script 上: google.script.run (コールバック形式) を await できる形にして呼び出す。
 * @param google window.google
 * @param name サーバー関数の名前
 * @param args サーバー関数の引数
 * @returns サーバー関数の戻り値
 */
const runOnGas = async <K extends keyof ServerApi>(
  { script: { run } }: GoogleScript,
  name: K,
  args: Parameters<ServerApi[K]>,
) => {
  const { promise, resolve, reject } = Promise.withResolvers<Result<K>>();
  /** コールバックを付けた google.script.run */
  const runner = run.withSuccessHandler((value) => resolve(value as Result<K>)).withFailureHandler(reject);
  // runner の this を保ったまま呼ぶ必要があるため、分割代入せずにメソッドとして呼び出す
  runner[name](...args);
  return await promise;
};

/**
 * 開発時 (npm run dev): ブラウザ上のモックサーバーで処理する。
 * @param name サーバー関数の名前
 * @param args サーバー関数の引数
 * @returns モックサーバーの戻り値
 * @throws 本番ビルドで Apps Script 環境外から呼ばれた場合
 */
const runOnMock = async <K extends keyof ServerApi>(name: K, args: Parameters<ServerApi[K]>) => {
  if (!import.meta.env.DEV) throw new Error("Apps Script 環境外では実行できません。");
  const { mockServer } = await import("../mock/mockServer");
  /** モックサーバーの同名の関数 */
  const { [name]: handler } = mockServer;
  return (handler as unknown as (...a: Parameters<ServerApi[K]>) => Result<K>)(...args);
};

/**
 * サーバー関数を呼び出す (Apps Script 上なら google.script.run、開発時はモック)。
 * @param name サーバー関数の名前
 * @param args サーバー関数の引数
 * @returns サーバー関数の戻り値
 */
export const callServer = async <K extends keyof ServerApi>(
  name: K,
  ...args: Parameters<ServerApi[K]>
): Promise<Result<K>> =>
  await getGoogle().match({
    some: (google) => runOnGas(google, name, args),
    none: () => runOnMock(name, args),
  });

/** ダイアログを閉じる (開発時はアラートを出すだけ) */
export const closeDialog = () =>
  getGoogle().match({
    some: ({ script: { host } }) => host.close(),
    none: () => window.alert("(開発モード) ダイアログを閉じます"),
  });
