import type { BootParams } from "../shared/types";

/**
 * React アプリ (app.html) をモーダルダイアログで開く。
 * 表示する画面は window.__BOOT__ で React 側に渡す。
 * @param boot 起動パラメータ (表示する画面)
 * @param title ダイアログのタイトル
 * @param width ダイアログの幅 (ピクセル)
 * @param height ダイアログの高さ (ピクセル)
 */
export const openApp = (boot: BootParams, title: string, width: number, height: number) => {
  /** 起動パラメータの JSON ("</script>" 等で script タグが閉じられないよう "<" をエスケープ) */
  const json = JSON.stringify(boot).replace(/</g, "\\u003c");
  /** window.__BOOT__ を設定する script タグ */
  const bootTag = `<script>window.__BOOT__=${json};</script>`;
  /** ビルドした React アプリの HTML */
  const app = HtmlService.createHtmlOutputFromFile("app").getContent();
  /** 起動パラメータを差し込んだ HTML (<head> 直後に置く。doctype より前に置くと互換モードになるため) */
  const content = app.includes("<head>")
    ? app.replace("<head>", () => `<head>${bootTag}`)
    : bootTag + app;
  /** ダイアログに表示する HtmlOutput */
  const html = HtmlService.createHtmlOutput(content)
    .setTitle(title)
    .setWidth(width)
    .setHeight(height);
  SpreadsheetApp.getUi().showModalDialog(html, title);
};
