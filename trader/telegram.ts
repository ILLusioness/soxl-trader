export type TelegramUpdate = {
  update_id: number;
  message?: {
    text?: string;
    chat?: { id?: number | string };
  };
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
  text: string
): Promise<void> {
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: text.slice(0, 4000),
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`텔레그램 전송 실패 ${response.status} ${detail.slice(0, 200)}`);
  }
}
