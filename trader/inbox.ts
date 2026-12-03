import { applyCommand, type CommandContext } from "./commands";
import { failureScreen } from "./screen";
import type { BotState } from "./state";
import type { TelegramUpdate } from "./telegram";

/** Save the next offset, then reply. A confirmed update is never handled again. */
export async function answerUpdates(
  updates: TelegramUpdate[],
  state: BotState,
  chatId: string,
  context: CommandContext,
  confirm: (state: BotState) => Promise<void>,
  reply: (text: string) => Promise<void>
): Promise<BotState> {
  let next = state;
  const ordered = [...updates].sort((a, b) => a.update_id - b.update_id);
  for (const update of ordered) {
    if (next.updateOffset != null && update.update_id < next.updateOffset) continue;
    const offset = update.update_id + 1;
    let pending = { ...next, updateOffset: offset };
    const from = String(update.message?.chat?.id ?? "");
    const text = update.message?.text;
    let message: string | undefined;
    try {
      if (from === String(chatId) && text) {
        const result = applyCommand(text, pending, context);
        pending = { ...result.state, updateOffset: offset };
        message = result.reply;
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "명령을 처리하지 못했습니다.";
      message = failureScreen(reason);
    }
    await confirm(pending);
    next = pending;
    if (message) {
      try {
        await reply(message);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "답장을 보내지 못했습니다.";
        console.error(reason);
      }
    }
  }
  return next;
}
