/** CSV インポート画面 (確認 → 取り込み の 2 段階) */
import { useRef, useState } from "react";
import { fromNullable, none, some, type Maybe } from "../../shared/maybe";
import { INPUT_SHEETS } from "../../shared/sheets";
import { INPUT_SHEET_NAMES, type ImportMode, type ImportPreview, type InputSheetName } from "../../shared/types";
import { callServer, closeDialog } from "../lib/gas";
import { cn } from "../lib/cn";
import { errorText, useMessage } from "../lib/useMessage";
import { Button, Card, Label, MessageText, Page, SectionTitle, Select, Table, TableBox, Td, Th, Tr } from "../components/ui";

/** CSV ファイルの文字コード */
type Encoding = "Shift_JIS" | "UTF-8";

/** 文字コードの選択肢 ([値, 表示名]) */
/** 取り込み方の選択肢 (値・表示・説明) */
const MODES: ReadonlyArray<readonly [ImportMode, string, string]> = [
  ["merge", "追加・更新", "CSV の行を追加し、同じキーの行は CSV の内容で更新します。CSV に無い行はそのまま残ります。"],
  ["replace", "全件置き換え", "シートを CSV の内容にします。CSV に無い行は削除されます。"],
];

const ENCODINGS: ReadonlyArray<readonly [Encoding, string]> = [
  ["Shift_JIS", "Shift-JIS (Excel)"],
  ["UTF-8", "UTF-8"],
];

/**
 * ファイルを指定の文字コードで文字列として読み込む。
 * @param file 読み込むファイル
 * @param encoding 文字コード
 * @returns ファイルの内容
 */
const readFileAsText = async (file: File, encoding: Encoding) =>
  new TextDecoder(encoding).decode(await file.arrayBuffer());

/**
 * 取り込み先シートの列 (CSV の見出し行に必要な列) をチップで表示する。
 * @param props.target 取り込み先のシート
 */
const ColumnChips = ({ target }: { target: InputSheetName }) => (
  <div className="mt-1.5 flex flex-wrap gap-1">
    {INPUT_SHEETS[target].inputs.map(({ key, label, required, isKey }) => (
      <span
        key={key}
        className={cn(
          "rounded border px-1.5 py-0.5 text-[11px]",
          isKey ? "border-blue-400 bg-blue-50 text-blue-800" : required ? "border-gray-400 bg-white" : "border-gray-200 bg-gray-50 text-gray-500",
        )}
      >
        {label}
        {isKey ? " (キー)" : required ? " (必須)" : ""}
      </span>
    ))}
  </div>
);

/**
 * 件数の表示 (確認結果の数字)。
 * @param props.label 項目名
 * @param props.value 件数
 * @param props.tone warn なら 1 件以上のとき黄色で目立たせる
 */
const Stat = ({ label, value, tone = "normal" }: { label: string; value: number; tone?: "normal" | "warn" }) => (
  <div className={cn("rounded px-3 py-2 ring-1", tone === "warn" && value > 0 ? "bg-amber-50 ring-amber-200" : "bg-gray-50 ring-gray-200")}>
    <div className="text-[11px] text-gray-500">{label}</div>
    <div className="text-lg font-bold">{value} 件</div>
  </div>
);

/**
 * エラー・警告の一覧 (0 件なら何も表示しない)。
 * @param props.items メッセージ
 * @param props.tone error: 赤 / warn: 黄
 */
const MessageList = ({ items, tone }: { items: string[]; tone: "error" | "warn" }) =>
  items.length === 0 ? null : (
    <ul
      className={cn(
        "max-h-28 list-disc space-y-0.5 overflow-y-auto rounded px-6 py-2 text-xs",
        tone === "error" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900",
      )}
    >
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );

/**
 * 確認結果 (件数・エラー・警告・先頭数行) を表示する。
 * @param props.preview サーバーから返った確認結果
 */
const PreviewPanel = ({ preview }: { preview: ImportPreview }) => {
  const { target, total, updated, added, removed, kept, errors, warnings, sample } = preview;
  /** 先頭数行の表の見出し */
  const labels = INPUT_SHEETS[target].inputs.map(({ label }) => label);
  return (
    <Card className="flex min-h-0 flex-1 flex-col gap-2">
      <SectionTitle>確認結果</SectionTitle>
      <div className="grid grid-cols-5 gap-2">
        <Stat label="CSV の行" value={total} />
        <Stat label="更新する行" value={updated} tone="warn" />
        <Stat label="追加する行" value={added} />
        <Stat label="削除する行" value={removed} tone="warn" />
        <Stat label="そのまま残る行" value={kept} />
      </div>
      {errors.length > 0 && <p className="text-xs font-bold text-red-700">次の問題があるため取り込めません。CSV を直してください。</p>}
      <MessageList items={errors} tone="error" />
      <MessageList items={warnings} tone="warn" />
      <div className="text-xs font-bold text-gray-600">先頭 {sample.length} 行</div>
      <TableBox>
        <Table>
          <thead>
            <tr>
              {labels.map((label) => (
                <Th key={label}>{label}</Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sample.map((row, i) => (
              <Tr key={i}>
                {row.map((cell, j) => (
                  <Td key={j}>{cell}</Td>
                ))}
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableBox>
    </Card>
  );
};

/** CSV インポート画面 */
export const ImportView = () => {
  /** 最初に選ばれている取り込み先 (入力シートの先頭) */
  const [firstSheet] = INPUT_SHEET_NAMES;
  /** 取り込み先のシート */
  const [target, setTarget] = useState<InputSheetName>(firstSheet);
  /** CSV ファイルの文字コード */
  const [encoding, setEncoding] = useState<Encoding>("Shift_JIS");
  /** 取り込み方 */
  const [mode, setMode] = useState<ImportMode>("merge");
  /** 選んだ CSV ファイル */
  const [file, setFile] = useState<Maybe<File>>(none);
  /** 確認結果と、確認に使った CSV の内容 (取り込みにも同じ内容を使う) */
  const [preview, setPreview] = useState<Maybe<{ preview: ImportPreview; text: string }>>(none);
  /** サーバー処理中か (ボタンを無効にする) */
  const [busy, setBusy] = useState(false);
  /** ファイル選択欄 (取り込み後に選択を消すのに使う) */
  const fileInput = useRef<HTMLInputElement>(null);
  /** ボタンの下に表示するメッセージ */
  const { message, show, clear } = useMessage();

  /** 条件を変えたら確認結果を消す */
  const reset = () => {
    setPreview(none);
    clear();
  };

  /**
   * 処理中の表示をしながら非同期処理を実行する (例外はエラーメッセージとして表示)。
   * @param task 実行する処理
   */
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (e) {
      show(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  /** 「内容を確認」: CSV を読み込み、取り込んだ場合の結果をサーバーで確認する */
  const check = async () => {
    clear();
    await file.match({
      none: async () => show("ファイルを選択してください。", "error"),
      some: (csv) =>
        run(async () => {
          const text = await readFileAsText(csv, encoding);
          setPreview(some({ preview: await callServer("previewCsvImport", text, target, mode), text }));
        }),
    });
  };

  /** 「取り込む」: 確認済みの CSV を取り込む (確認結果にエラーがあれば取り込まない) */
  const submit = async () =>
    preview
      .filter(({ preview: { errors } }) => errors.length === 0)
      .match({
        none: async () => show("先に「内容を確認」を押してください。", "error"),
        some: async ({ text }) => {
          /** 確認のメッセージ */
          const question =
            mode === "replace"
              ? `「${target}」を CSV の内容に置き換えます。CSV に無い行は削除されます。よろしいですか？`
              : `「${target}」に CSV の行を追加・更新します。同じキーの行は CSV の内容で上書きされます。よろしいですか？`;
          if (!window.confirm(question)) return;
          await run(async () => {
            show(await callServer("processCsvImport", text, target, mode), "success");
            setPreview(none);
            setFile(none);
            fromNullable(fileInput.current).ifSome((input) => (input.value = ""));
          });
        },
      });

  /** 取り込めるか (確認済みでエラーが無い) */
  const canImport = preview.map(({ preview: { errors } }) => errors.length === 0).getOrElse(false);

  return (
    <Page>
      <Card className="space-y-3">
        <div>
          <Label htmlFor="targetSheet">取り込み先のシート</Label>
          <Select
            id="targetSheet"
            value={target}
            onChange={({ target: { value } }) => {
              setTarget(value as InputSheetName);
              reset();
            }}
          >
            {INPUT_SHEET_NAMES.map((sheet) => (
              <option key={sheet} value={sheet}>
                {sheet}
              </option>
            ))}
          </Select>
          <p className="mt-1.5 text-[11px] text-gray-600">CSV の 1 行目 (見出し) に次の列名を入れてください (順番は自由)。</p>
          <ColumnChips target={target} />
          <p className="mt-1.5 text-[11px] text-gray-600">
            CSV の行とシートの行はキー (青の列) で突き合わせます。CSV に無い列 (PJ開始時期など) は、シートの値が残ります。
          </p>
        </div>

        <div>
          <Label>取り込み方</Label>
          <div className="space-y-1">
            {MODES.map(([value, label, description]) => (
              <label key={value} className="flex cursor-pointer items-start gap-1.5">
                <input
                  type="radio"
                  name="mode"
                  value={value}
                  checked={mode === value}
                  className="mt-0.5"
                  onChange={() => {
                    setMode(value);
                    reset();
                  }}
                />
                <span>
                  <span className="font-bold">{label}</span>
                  <span className="ml-1.5 text-[11px] text-gray-600">{description}</span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-6">
          <div>
            <Label>文字コード</Label>
            <div className="flex gap-4">
              {ENCODINGS.map(([value, label]) => (
                <label key={value} className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="encoding"
                    value={value}
                    checked={encoding === value}
                    onChange={() => {
                      setEncoding(value);
                      reset();
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <Label htmlFor="csvFile">CSVファイル</Label>
            <input
              ref={fileInput}
              id="csvFile"
              type="file"
              accept=".csv,text/csv"
              className="w-full rounded border border-gray-300 bg-white p-1.5 file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-gray-100 file:px-3 file:py-1 hover:file:bg-gray-200"
              onChange={({ target: { files } }) => {
                setFile(fromNullable(files).flatMap(([selected]) => fromNullable(selected)));
                reset();
              }}
            />
          </div>
        </div>

        <div className="flex gap-2.5">
          <Button className="flex-1" disabled={busy || file.isNone} onClick={check}>
            {busy && preview.isNone ? "確認中..." : "内容を確認"}
          </Button>
          <Button variant="success" className="flex-1" disabled={busy || !canImport} onClick={submit}>
            {busy && preview.isSome ? "取り込み中..." : "取り込む"}
          </Button>
          <Button variant="muted" onClick={closeDialog}>
            閉じる
          </Button>
        </div>
        <MessageText message={message} className="whitespace-pre-wrap" />
      </Card>

      {preview.match({
        some: ({ preview: result }) => <PreviewPanel preview={result} />,
        none: () => null,
      })}
    </Page>
  );
};
