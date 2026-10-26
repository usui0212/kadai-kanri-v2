import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "tailwindcss/index.css"; // Tailwind CSS (クラスは .tsx 内のみで定義し、独自の .css ファイルは持たない)
import { fromNullable } from "../shared/maybe";
import { App } from "./App";

/** React アプリを描画する要素 (index.html の #root) */
const root = fromNullable(document.getElementById("root")).getOrThrow("#root 要素が見つかりません。");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
