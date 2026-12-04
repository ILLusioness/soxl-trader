import { applyCommand, type CommandAction, type CommandContext } from "./commands";
import { blocks, failureScreen } from "./screen";
import type { BotState } from "./state";
import type { TelegramUpdate } from "./telegram";

/** Save the next offset, then reply. A confirmed update is never handled again. */
export async function answerUpdates(
  updates: TelegramUpdate[],
  state: BotState,
  chatId: string,
  context: CommandContext,
  confirm: (state: BotState) => Promise<void>,
  reply: (text: string) => Promise<void>,
  runAction?: (action: CommandAction, state: BotState) => Promise<string>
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
    let action: CommandAction | undefined;
    try {
      if (from === String(chatId) && text) {
        const result = applyCommand(text, pending, context);
        pending = { ...result.state, updateOffset: offset };
        message = result.reply;
        action = result.action;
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
    if (action && runAction) {
      try {
        const detail = await runAction(action, pending);
        await reply(detail);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "작업을 끝내지 못했습니다.";
        try {
          await reply(failureScreen(reason));
        } catch (sendError) {
          const sendReason = sendError instanceof Error ? sendError.message : "답장을 보내지 못했습니다.";
          console.error(sendReason);
        }
      }
    }
  }
  return next;
}

export function gitPullScreen(pullOutput: string, willRestart: boolean): string {
  const lines = ["GitHub에서 최신 코드를 받았습니다.", pullOutput.slice(0, 500)];
  if (willRestart) lines.push("곧 프로세스를 재시작합니다.");
  return blocks([{ title: "업데이트", lines }]);
}
