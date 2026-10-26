/** Tailwind CSS で組んだ共通 UI 部品 */
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";
import { cn } from "../lib/cn";
import type { Message } from "../lib/useMessage";

// ---------- レイアウト ----------
/** 画面全体のレイアウト (縦並び・画面の高さいっぱい) */
export const Page = ({ className, ...props }: ComponentProps<"div">) => (
  <div
    className={cn("flex h-screen flex-col gap-3 bg-gray-50 p-3 font-sans text-[13px] text-gray-800", className)}
    {...props}
  />
);

/** 白背景・角丸の枠 */
export const Card = ({ className, ...props }: ComponentProps<"div">) => (
  <div className={cn("rounded-lg bg-white px-4 py-3 shadow-sm ring-1 ring-black/5", className)} {...props} />
);

/** 見出し (左に青い線) */
export const SectionTitle = ({ children }: { children: ReactNode }) => (
  <div className="border-l-4 border-blue-500 pl-1.5 text-sm font-bold">{children}</div>
);

// ---------- フォーム ----------
/** 入力欄のラベル */
export const Label = ({ className, ...props }: ComponentProps<"label">) => (
  <label className={cn("mb-1 block text-xs font-bold text-gray-600", className)} {...props} />
);

/** 入力欄 (テキスト・日付・セレクト) に共通のクラス */
const fieldBase = "rounded border border-gray-300 px-1.5 py-1.5 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500";

/** テキスト入力欄 */
export const TextInput = ({ className, ...props }: ComponentProps<"input">) => (
  <input type="text" className={cn(fieldBase, "w-full bg-white read-only:bg-gray-200", className)} {...props} />
);

/** 日付入力欄 */
export const DateInput = ({ className, ...props }: ComponentProps<"input">) => (
  <input type="date" className={cn(fieldBase, className)} {...props} />
);

/** セレクトボックス */
export const Select = ({ className, ...props }: ComponentProps<"select">) => (
  <select className={cn(fieldBase, "w-full bg-white disabled:bg-gray-100", className)} {...props} />
);

// ---------- ボタン ----------
/** ボタンの色の種類 */
const variants = {
  primary: "bg-blue-500 hover:bg-blue-600",
  success: "bg-green-600 hover:bg-green-700",
  danger: "bg-red-500 hover:bg-red-600",
  muted: "bg-gray-400 hover:bg-gray-500",
} as const;
/** ボタンの大きさの種類 */
const sizes = { sm: "px-3 py-1.5 text-xs", md: "px-4 py-2", lg: "px-5 py-3 text-sm" } as const;

/** ボタンの props (HTML の button の属性 + 色・大きさ) */
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** 色 (既定: primary) */
  variant?: keyof typeof variants;
  /** 大きさ (既定: md) */
  size?: keyof typeof sizes;
};

/** ボタン (type の既定は "button"。フォームを送信しない) */
export const Button = ({ variant = "primary", size = "md", className, type = "button", ...props }: ButtonProps) => (
  <button
    type={type}
    className={cn(
      "cursor-pointer rounded font-bold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50",
      variants[variant],
      sizes[size],
      className,
    )}
    {...props}
  />
);

// ---------- テーブル ----------
/** テーブルを縦スクロールさせる枠 */
export const TableBox = ({ className, ...props }: ComponentProps<"div">) => (
  <div className={cn("min-h-0 flex-1 overflow-y-auto", className)} {...props} />
);

/** テーブル */
export const Table = (props: ComponentProps<"table">) => (
  <table className="w-full border-collapse text-xs" {...props} />
);

/** 見出しセル (スクロールしても上に固定) */
export const Th = ({ className, ...props }: ComponentProps<"th">) => (
  <th
    className={cn("sticky top-0 z-10 border-b-2 border-gray-200 bg-gray-100 px-2 py-1.5 text-left", className)}
    {...props}
  />
);

/** データセル */
export const Td = ({ className, ...props }: ComponentProps<"td">) => (
  <td className={cn("border-b border-gray-100 px-2 py-1.5", className)} {...props} />
);

/** 行 (selected: 選択中の色 / disabled: 灰色。onClick があればカーソルを指にする) */
export const Tr = ({ selected, disabled, className, ...props }: ComponentProps<"tr"> & { selected?: boolean; disabled?: boolean }) => (
  <tr
    className={cn(
      "hover:bg-gray-50",
      props.onClick && "cursor-pointer",
      selected && "bg-blue-50 hover:bg-blue-50",
      disabled && "bg-gray-50/50 text-gray-400",
      className,
    )}
    {...props}
  />
);

/** データが無いときに表示する行 (cols: 結合する列数) */
export const EmptyRow = ({ cols, children }: { cols: number; children: ReactNode }) => (
  <tr>
    <Td colSpan={cols} className="text-center text-gray-500">
      {children}
    </Td>
  </tr>
);

/** 小さな赤い枠付きラベル */
export const Badge = ({ children }: { children: ReactNode }) => (
  <span className="ml-1.5 rounded-sm border border-current px-1 text-[10px] text-red-500">{children}</span>
);

// ---------- メッセージ ----------
/** メッセージの種類ごとの文字色 */
const messageColors = { "": "text-gray-700", error: "text-red-700", success: "text-green-700" } as const;

/** メッセージの表示欄 (種類に応じて文字色を変える) */
export const MessageText = ({ message: { text, type }, className }: { message: Message; className?: string }) => (
  <div role="status" className={cn("min-h-[18px] font-bold", messageColors[type], className)}>
    {text}
  </div>
);
