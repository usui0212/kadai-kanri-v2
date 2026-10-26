/** 検索画面 (サイドバー): キーワードでシートを検索し、結果をクリックするとその行へ移動する */
import { useEffect, useState, type FormEvent } from "react";
import type { SearchResult } from "../../shared/search";
import { callServer } from "../lib/gas";
import { cn } from "../lib/cn";
import { errorText, useMessage } from "../lib/useMessage";
import { Button, Card, MessageText, Page, Select, TextInput } from "../components/ui";

/** シートごとのラベルの色 */
const SHEET_COLORS: Record<string, string> = {
  メンバマスタ: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  PJマスタ: "bg-sky-50 text-sky-800 ring-sky-200",
  PJメンバ割当: "bg-violet-50 text-violet-800 ring-violet-200",
  メンバ工数入力: "bg-amber-50 text-amber-800 ring-amber-200",
};

/**
 * 検索結果の 1 件。
 * @param props.hit 検索結果
 * @param props.active 最後にクリックした結果か
 * @param props.onJump クリックしたときの処理
 */
const HitItem = ({
  hit: { sheet, row, cells },
  active,
  onJump,
}: {
  hit: SearchResult["hits"][number];
  active: boolean;
  onJump: () => void;
}) => (
  <button
    type="button"
    onClick={onJump}
    className={cn(
      "w-full cursor-pointer rounded-md bg-white px-2.5 py-2 text-left shadow-sm ring-1 ring-black/5 hover:ring-blue-400",
      active && "ring-2 ring-blue-500",
    )}
  >
    <div className="mb-1 flex items-center gap-1.5 text-[11px]">
      <span className={cn("rounded px-1.5 py-0.5 font-bold ring-1", SHEET_COLORS[sheet] ?? "bg-gray-50 text-gray-700 ring-gray-200")}>
        {sheet}
      </span>
      <span className="text-gray-500">{row} 行目</span>
    </div>
    <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs">
      {cells.map(([label, value], i) => (
        <div key={i} className="contents">
          <dt className="truncate text-gray-500">{label}</dt>
          <dd className="truncate font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  </button>
);

/** 検索画面 */
export const SearchView = () => {
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState("");
  const [sheets, setSheets] = useState<string[]>([]);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  /** 最後にクリックした結果 (シート名と行番号) */
  const [active, setActive] = useState("");
  const { message, show, clear } = useMessage();

  useEffect(() => {
    callServer("getSearchSheets")
      .then(setSheets)
      .catch((e: unknown) => show(errorText(e), "error"));
  }, [show]);

  /**
   * 検索する。
   * @param e フォームの送信イベント
   */
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (query.trim() === "") {
      show("キーワードを入力してください。", "error");
      return;
    }
    setBusy(true);
    clear();
    callServer("searchSheets", query, target)
      .then((r) => {
        setResult(r);
        setActive("");
        if (r.total === 0) show("見つかりませんでした。");
        else if (r.total > r.hits.length) show(`${r.total} 件中 先頭 ${r.hits.length} 件を表示しています。キーワードを増やして絞り込んでください。`);
      })
      .catch((err: unknown) => show(errorText(err), "error"))
      .finally(() => setBusy(false));
  };

  /**
   * 行へ移動する。
   * @param sheet シート名
   * @param row 行番号
   */
  const jump = (sheet: string, row: number) => {
    setActive(`${sheet}:${row}`);
    callServer("jumpToRow", sheet, row).catch((err: unknown) => show(errorText(err), "error"));
  };

  return (
    <Page className="gap-2 p-2">
      <Card className="space-y-2 px-3 py-2.5">
        <form onSubmit={onSubmit} className="space-y-2">
          <TextInput
            autoFocus
            placeholder="例: M001 / PJ001 / 山田 11月"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="キーワード"
          />
          <div className="flex gap-2">
            <Select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="検索するシート">
              <option value="">すべてのシート</option>
              {sheets.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
            <Button type="submit" size="sm" disabled={busy} className="shrink-0">
              {busy ? "検索中…" : "検索"}
            </Button>
          </div>
        </form>
        <p className="text-[11px] text-gray-500">空白で区切ると、すべてのキーワードを含む行を探します。大文字・小文字、全角・半角は区別しません。</p>
      </Card>
      <MessageText message={message} className="px-1 text-xs" />
      {result !== null && result.total > 0 && (
        <div className="px-1 text-[11px] text-gray-500">{result.total} 件 (クリックでその行へ移動)</div>
      )}
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-0.5 pb-2">
        {result?.hits.map((hit) => (
          <HitItem
            key={`${hit.sheet}:${hit.row}`}
            hit={hit}
            active={active === `${hit.sheet}:${hit.row}`}
            onJump={() => jump(hit.sheet, hit.row)}
          />
        ))}
      </div>
    </Page>
  );
};
