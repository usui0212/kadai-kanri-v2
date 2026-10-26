import type { BootParams } from "../shared/types";

/**
 * React アプリ (app.html) をモーダルダイアログで開く。
 * 表示する画面は window.__BOOT__ で React 側に渡す。
 * @param boot 起動パラメータ (表示する画面)
 * @param title ダイアログのタイトル
 * @param width ダイアログの幅 (ピクセル)
 * @param height ダイアログの高さ (ピクセル)
 */
/**
 * React アプリの HTML (起動パラメータを差し込んだもの) を作る。
 * @param boot 起動パラメータ (表示する画面)
 * @returns HTML の文字列
 */
const appContent = (boot: BootParams): string => {
  /** 起動パラメータの JSON ("</script>" 等で script タグが閉じられないよう "<" をエスケープ) */
  const json = JSON.stringify(boot).replace(/</g, "\\u003c");
  /** window.__BOOT__ を設定する script タグ */
  const bootTag = `<script>window.__BOOT__=${json};</script>`;
  /** ビルドした React アプリの HTML */
  const app = HtmlService.createHtmlOutputFromFile("app").getContent();
  // 起動パラメータは <head> 直後に置く (doctype より前に置くと互換モードになるため)
  return app.includes("<head>") ? app.replace("<head>", () => `<head>${bootTag}`) : bootTag + app;
};

/**
 * React アプリ (app.html) をモーダルダイアログで開く。
 * 表示する画面は window.__BOOT__ で React 側に渡す。
 * @param boot 起動パラメータ (表示する画面)
 * @param title ダイアログのタイトル
 * @param width ダイアログの幅 (ピクセル)
 * @param height ダイアログの高さ (ピクセル)
 */
export const openApp = (boot: BootParams, title: string, width: number, height: number) => {
  /** ダイアログに表示する HtmlOutput */
  const html = HtmlService.createHtmlOutput(appContent(boot)).setTitle(title).setWidth(width).setHeight(height);
  SpreadsheetApp.getUi().showModalDialog(html, title);
};

/**
 * React アプリ (app.html) をサイドバーで開く (シートを操作しながら使える)。
 * @param boot 起動パラメータ (表示する画面)
 * @param title サイドバーのタイトル
 */
export const openSidebar = (boot: BootParams, title: string) => {
  SpreadsheetApp.getUi().showSidebar(HtmlService.createHtmlOutput(appContent(boot)).setTitle(title));
};
