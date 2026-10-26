import type { BootParams } from "../shared/types";
import { getBootParams } from "./lib/boot";
import { ImportView } from "./views/ImportView";
import { SearchView } from "./views/SearchView";

/**
 * 起動パラメータに応じた画面。
 * @param props.boot 起動パラメータ
 */
const View = ({ boot }: { boot: BootParams }) => {
  switch (boot.view) {
    case "import":
      return <ImportView />;
    case "search":
      return <SearchView />;
  }
};

/** 開発用インデックス (起動パラメータが無いとき) */
const DevIndex = () => (
  <div className="space-y-3 p-6 font-sans text-sm">
    <h3 className="text-base font-bold">課題管理表V2 (開発用インデックス)</h3>
    <ul className="list-disc space-y-1 pl-5 text-blue-600 [&_a]:underline">
      <li>
        <a href="?view=import">CSVインポート</a>
      </li>
      <li>
        <a href="?view=search">検索 (サイドバー)</a>
      </li>
    </ul>
  </div>
);

/** アプリのルート (起動パラメータがあればその画面、無ければ開発用インデックス) */
export const App = () =>
  getBootParams().match({
    some: (boot) => <View boot={boot} />,
    none: () => <DevIndex />,
  });
