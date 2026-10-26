import { fromNullable, fromString, none, some, type Maybe } from "../../shared/maybe";
import type { BootParams } from "../../shared/types";

/**
 * サーバー (src/server/dialogs.ts) が <head> に差し込む値。
 * @returns window.__BOOT__ の Some、無ければ None
 */
const getInjectedBoot = (): Maybe<BootParams> =>
  fromNullable((window as Window & { __BOOT__?: BootParams }).__BOOT__);

/**
 * 開発時: URL クエリ (?view=import / ?view=search) から作る。
 * @returns 起動パラメータの Some、クエリが無い・知らない画面なら None
 */
const getBootFromQuery = (): Maybe<BootParams> =>
  fromString(new URLSearchParams(window.location.search).get("view")).flatMap(
    (view): Maybe<BootParams> => (view === "import" || view === "search" ? some({ view }) : none),
  );

/**
 * 起動パラメータ (サーバーが差し込んだ値 → URL クエリ の順に探す)。
 * @returns 起動パラメータの Some、どちらにも無ければ None
 */
export const getBootParams = (): Maybe<BootParams> => getInjectedBoot().orElse(getBootFromQuery);
