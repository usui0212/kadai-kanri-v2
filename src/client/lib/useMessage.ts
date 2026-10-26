import { useCallback, useState } from "react";

/** メッセージの種類 ("": 通常 / error: エラー / success: 成功) */
export type MessageType = "" | "error" | "success";
/** 画面に表示するメッセージ */
export type Message = {
  /** 本文 */
  text: string;
  /** 種類 (文字色が変わる) */
  type: MessageType;
};

/**
 * 画面に表示するメッセージの状態を扱うフック。
 * @returns message: 現在のメッセージ / show: 表示する / clear: 消す
 */
export const useMessage = () => {
  const [message, setMessage] = useState<Message>({ text: "", type: "" });
  /** メッセージを表示する (type を省略すると通常の文字色) */
  const show = useCallback((text: string, type: MessageType = "") => setMessage({ text, type }), []);
  /** メッセージを消す */
  const clear = useCallback(() => setMessage({ text: "", type: "" }), []);
  return { message, show, clear };
};

/**
 * 例外を表示用の文字列にする。
 * @param e catch した値
 * @returns Error ならメッセージ、それ以外は文字列にしたもの
 */
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
