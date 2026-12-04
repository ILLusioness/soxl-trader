export type TelegramUpdate = {
  update_id: number;
  message?: {
    text?: string;
    chat?: { id?: number | string };
  };
};

export type ReplyKeyboard = {
  keyboard: { text: string }[][];
  resize_keyboard: boolean;
  is_persistent: boolean;
  one_time_keyboard: boolean;
};

/** Labels are existing commands, so a tap is handled like typed text. */
export const COMMAND_KEYBOARD: ReplyKeyboard = {
  keyboard: [
    [{ text: "상태" }, { text: "다음 점검" }],
    [{ text: "거래 보고" }, { text: "다시 보기" }],
    [{ text: "주문 켜기" }, { text: "주문 끄기" }],
    [{ text: "시드 수정" }, { text: "업데이트" }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  one_time_keyboard: false,
};

export async function deleteWebhook(token: string): Promise<void> {
  const response = await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ drop_pending_updates: false }),
  });
  if (!response.ok) {
    throw new Error(`텔레그램 웹훅 해제 실패 ${response.status}`);
  }
}

export async function getUpdates(
  token: string,
  offset?: number,
  timeout = 0
): Promise<TelegramUpdate[]> {
  const url = new URL(`https://api.telegram.org/bot${token}/getUpdates`);
  if (offset != null) url.searchParams.set("offset", String(offset));
  url.searchParams.set("timeout", String(timeout));
  const response = await fetch(url);
  const payload = (await response.json()) as { ok?: boolean; result?: TelegramUpdate[] };
  if (!response.ok || payload.ok === false) {
    throw new Error(`텔레그램 수신 실패 ${response.status}`);
  }
  return payload.result ?? [];
}

export async function sendTelegram(
  token: string,
  chatId: string,
  text: string,
  replyMarkup: ReplyKeyboard | null = COMMAND_KEYBOARD
): Promise<void> {
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: text.slice(0, 4000),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`텔레그램 전송 실패 ${response.status} ${detail.slice(0, 200)}`);
  }
}
