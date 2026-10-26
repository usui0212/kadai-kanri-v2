/**
 * シート検索 (シートには触らない純粋な処理)。
 * - キーワードは空白区切りで AND (すべてを含む行が当たる)
 * - 大文字小文字・全角半角 (英数字・記号・カナ) の違いは無視する
 */

/** 検索結果の 1 行 */
export type SearchHit = {
  /** シート名 */
  sheet: string;
  /** 行番号 (1 始まり) */
  row: number;
  /** 表示する [見出し, 値] (値のある列だけ。先頭から最大 maxCells 列) */
  cells: Array<[string, string]>;
};

/** 検索の結果 */
export type SearchResult = {
  /** 当たった行 (最大件数まで) */
  hits: SearchHit[];
  /** 当たった行の総数 (最大件数を超えた分も含む) */
  total: number;
};

/** 検索対象の 1 シート分のデータ */
export type SearchSource = {
  /** シート名 */
  sheet: string;
  /** 見出し (列ごと) */
  headers: readonly string[];
  /** データの最初の行番号 (1 始まり) */
  firstRow: number;
  /** データ行の表示値 */
  rows: readonly (readonly string[])[];
};

/**
 * 比較用に文字列をそろえる (全角英数字・記号 → 半角、半角カナ → 全角、小文字化、空白の除去)。
 * @param s 文字列
 * @returns そろえた文字列
 */
export const normalize = (s: string): string =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "");

/**
 * キーワードを分ける。
 * @param query 検索文字列 (空白区切り)
 * @returns そろえたキーワード (空のものは除く)
 */
export const splitQuery = (query: string): string[] =>
  query
    .split(/[\s　]+/)
    .map(normalize)
    .filter((w) => w !== "");

/**
 * 検索する。
 * @param sources 検索対象のシート
 * @param query 検索文字列
 * @param limit 返す最大件数
 * @param maxCells 1 行に表示する最大列数
 * @returns 当たった行と総数
 */
export const searchRows = (sources: readonly SearchSource[], query: string, limit = 200, maxCells = 6): SearchResult => {
  const words = splitQuery(query);
  if (words.length === 0) return { hits: [], total: 0 };
  /** 当たった行すべて */
  const all = sources.flatMap(({ sheet, headers, firstRow, rows }) =>
    rows.flatMap((cells, i): SearchHit[] => {
      /** 行の全セルをつないだ比較用の文字列 */
      const haystack = cells.map(normalize).join("\u0001");
      if (!words.every((w) => haystack.includes(w))) return [];
      return [
        {
          sheet,
          row: firstRow + i,
          cells: cells
            .map((value, c): [string, string] => [headers[c] ?? "", String(value).trim()])
            .filter(([, value]) => value !== "")
            .slice(0, maxCells),
        },
      ];
    }),
  );
  return { hits: all.slice(0, limit), total: all.length };
};
