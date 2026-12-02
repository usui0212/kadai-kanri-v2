/**
 * 「メニュー」シート: メニューの操作をボタン (スクリプトを割り当てた画像) で実行できるようにする。
 * ボタンを押すと、main.ts の同名の関数 (ビルド時にグローバル関数が生成される) が呼ばれる。
 * 何度実行しても、ボタンと説明を置き直すだけ (他のシートには触らない)。
 */
import { BUTTON_IMAGES, type ButtonImageKey } from "./buttonImages";
import { COLOR, SHEET } from "./layout";
import { ensureSheet, type Sheet } from "./sheet";

/** ボタン 1 つ分の定義 */
type PanelButton = {
  /** ボタン画像 */
  image: ButtonImageKey;
  /** 押したときに呼ぶ関数名 (main.ts の export 名) */
  fn: string;
  /** ボタンの右に表示する説明 */
  description: string;
};

/** ボタンのまとまり (見出し + ボタン) */
type PanelSection = {
  /** 見出し */
  title: string;
  /** ボタン */
  buttons: PanelButton[];
};

/** メニューシートに並べるボタン (onOpen のメニューと同じ内容) */
const SECTIONS: PanelSection[] = [
  {
    title: "日常の操作",
    buttons: [
      { image: "SEARCH", fn: "showSearchSidebar", description: "キーワード (PJコード・メンバID・名前・PJ名など) で全シートを検索します。結果をクリックするとその行へ移動します。" },
      { image: "IMPORT", fn: "showDialogForImport", description: "CSV ファイルを入力シートに取り込みます (取り込み前に結果を確認できます)。" },
      { image: "SCHEDULE", fn: "generateScheduleSheet", description: "「スケジュール表」シートを最新のデータで作り直します。" },
      {
        image: "EFFORT_ROWS",
        fn: "createEffortRows",
        description:
          "PJメンバ割当に合わせて、メンバ工数入力に 今の期間から先の行を作ります (割当から外れた工数が空の行は消します)。割当の編集時にも自動で行われます。",
      },
      {
        image: "SORT",
        fn: "sortSheets",
        description: "入力シートを並べ替えます (マスタ: ID・コード順 / 割当: PJコード→メンバID / 工数: メンバID→PJコード→期間 / 休暇: メンバID→休暇開始日)。",
      },
      {
        image: "MEMBER_EFFORT_SHEETS",
        fn: "createMemberEffortSheets",
        description:
          "メンバマスタの「Gmailアドレス」が登録されたメンバごとに工数入力専用スプレッドシートを作成・更新・共有し、毎日夜間に工数を自動取り込みするトリガーを設定します。",
      },
      {
        image: "IMPORT_MEMBER_EFFORT",
        fn: "importMemberEffortSheets",
        description:
          "各メンバの工数入力専用スプレッドシートに入力された予定工数・実績工数を、今すぐ本体の「メンバ工数入力」シートへ取り込みます（通常は毎日夜間に自動実行されます）。",
      },
    ],
  },
  {
    title: "メンテナンス",
    buttons: [
      { image: "SETUP", fn: "setupV2", description: "シートの作成と書式・入力規則・保護の掛け直しを行います (データは消えません)。" },
      { image: "ADD_MONTHS", fn: "addSixMonths", description: "設定シートに期間を 6 か月分追加し、メンバ稼働状況シートを作り直します。" },
      { image: "HOLIDAYS", fn: "refreshHolidays", description: "Google カレンダーから祝日を読み直し、営業日数を更新します。" },
    ],
  },
];

/** ボタンの表示サイズ (ピクセル) */
const BUTTON = { WIDTH: 240, HEIGHT: 44 } as const;
/** ボタンを置く行の高さ (ピクセル) */
const BUTTON_ROW_HEIGHT = 56;
/** ボタンを置く列 (B 列) */
const BUTTON_COL = 2;
/** 説明を置く列 (C 列) */
const DESC_COL = 3;

/**
 * ボタン画像を置き、関数を割り当てる。
 * @param sheet メニューシート
 * @param row 置く行
 * @param button ボタンの定義
 */
const placeButton = (sheet: Sheet, row: number, { image, fn, description }: PanelButton): void => {
  /** ボタン画像の PNG */
  const blob = Utilities.newBlob(Utilities.base64Decode(BUTTON_IMAGES[image]), "image/png", `${image}.png`);
  sheet
    .insertImage(blob, BUTTON_COL, row, 12, (BUTTON_ROW_HEIGHT - BUTTON.HEIGHT) / 2)
    .setWidth(BUTTON.WIDTH)
    .setHeight(BUTTON.HEIGHT)
    .setAltTextTitle(fn)
    .assignScript(fn);
  sheet.setRowHeight(row, BUTTON_ROW_HEIGHT);
  sheet.getRange(row, DESC_COL).setValue(description).setVerticalAlignment("middle").setWrap(true);
};

/** 「メニュー」シートを作り、ボタンと説明を置き直す */
export const setupPanel = (): void => {
  const sheet = ensureSheet(SHEET.PANEL);
  sheet.getImages().forEach((img) => img.remove());
  sheet.clear();
  sheet.setHiddenGridlines(true);
  sheet.setColumnWidth(1, 24).setColumnWidth(BUTTON_COL, BUTTON.WIDTH + 24).setColumnWidth(DESC_COL, 520);

  sheet.getRange("B1").setValue("課題管理表V2 メニュー").setFontSize(16).setFontWeight("bold").setFontColor(COLOR.HEADER_INPUT);
  sheet.setRowHeight(1, 44);
  sheet.getRange(1, 2, 1, 2).setVerticalAlignment("middle");
  sheet
    .getRange("B2")
    .setValue("ボタンを押すと、上部メニュー「課題管理表V2」と同じ処理を実行します。")
    .setFontColor(COLOR.SUB_FONT);

  /** 必要な行数 (余白行を含む) */
  const needRows = 4 + SECTIONS.reduce((sum, { buttons }) => sum + 1 + buttons.length + 1, 0);
  if (sheet.getMaxRows() < needRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());
  }

  /** 次に書き込む行 */
  let row = 4;
  SECTIONS.forEach(({ title, buttons }) => {
    sheet
      .getRange(row, BUTTON_COL, 1, 2)
      .merge()
      .setValue(title)
      .setFontWeight("bold")
      .setFontColor(COLOR.WHITE)
      .setBackground(COLOR.HEADER_INPUT)
      .setVerticalAlignment("middle");
    sheet.setRowHeight(row, 28);
    row += 1;
    buttons.forEach((button) => {
      placeButton(sheet, row, button);
      row += 1;
    });
    row += 1;
  });

  /** 余分な列・行 (削除して見やすくする) */
  const extraCols = sheet.getMaxColumns() - DESC_COL;
  if (extraCols > 0) sheet.deleteColumns(DESC_COL + 1, extraCols);
  const extraRows = sheet.getMaxRows() - row;
  if (extraRows > 0) sheet.deleteRows(row + 1, extraRows);
};
