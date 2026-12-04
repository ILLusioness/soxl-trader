import { etClock } from "./clock";
import type { UpdateConfig } from "./deploy";
import { sessionKind, type SessionKind } from "./market";
import { blocks, checkLines, SPLIT_LINES } from "./screen";
import type { BotState } from "./state";

export type CommandContext = {
  readOnly: boolean;
  ordersEnv: boolean;
  mocStart: string;
  mocEnd: string;
  closed?: boolean;
  update?: UpdateConfig | null;
};

export type CommandAction = "git_pull";

export type CommandResult = {
  reply: string;
  state: BotState;
  action?: CommandAction;
};

const DEFAULT_CONTEXT: CommandContext = {
  readOnly: true,
  ordersEnv: false,
  mocStart: "15:40",
  mocEnd: "15:58",
};

export const COMMAND_HELP = [
  "/start 봇 상태와 명령",
  "/status 또는 상태 보유·신호·주문",
  "/next 또는 다음 점검 시각",
  "/report 또는 거래 보고 최근 신호·체결",
  "/last 또는 다시 보기 최근 알림",
  "/seed 10000 또는 시드 수정 10000 투자 원금(달러)",
  "/orders on 또는 주문 켜기, /orders off 또는 주문 끄기",
  "/update 또는 업데이트 GitHub git pull 후 재시작",
].join("\n");

export function applyCommand(
  text: string,
  state: BotState,
  context: CommandContext = DEFAULT_CONTEXT
): CommandResult {
  const command = text.trim().replace(/@\S+/g, "").replace(/\s+/g, " ").trim();
  if (command === "/start" || command === "시작") {
    return {
      reply: blocks([
        { title: "TQQQ · SOXL", lines: ["63거래일 · 7%포인트", "켜져 있습니다."] },
        { title: "명령", lines: COMMAND_HELP.split("\n") },
        {
          title: "버튼",
          lines: [
            "화면 아래 버튼이 같은 명령을 보냅니다.",
            "시드는 금액을 이어서 적습니다. 예: 시드 수정 10000",
            "업데이트는 VM에서 git pull 한 뒤 봇을 다시 켭니다.",
          ],
        },
        { title: "분할·병합", lines: SPLIT_LINES },
        { title: "점검", lines: checkLines(sessionOf(context), context.mocStart, context.mocEnd) },
      ]),
      state,
    };
  }
  if (command === "/status" || command === "상태") {
    return { reply: statusReply(state, context), state };
  }
  if (command === "/next" || command === "다음 점검") {
    return {
      reply: blocks([
        { title: "점검", lines: checkLines(sessionOf(context), context.mocStart, context.mocEnd) },
      ]),
      state,
    };
  }
  if (command === "/last" || command === "다시 보기") {
    const latest = state.journal?.at(-1) ?? state.events?.at(-1);
    if (!latest) return { reply: blocks([{ title: "오늘", lines: ["최근 알림이 없습니다."] }]), state };
    const line = "line" in latest ? latest.line : latest.summary;
    return { reply: blocks([{ title: latest.date, lines: [line] }]), state };
  }
  if (command === "/report" || command === "거래 보고" || command === "거래보고") {
    return { reply: reportReply(state), state };
  }
  if (command === "/update" || command === "업데이트") {
    if (!context.update) {
      return {
        reply: blocks([
          {
            title: "업데이트",
            lines: ["이 실행에서는 git pull 업데이트가 꺼져 있습니다.", "VM에서 UPDATE_GIT_PULL=1 로 켜세요."],
          },
        ]),
        state,
      };
    }
    return {
      reply: blocks([
        {
          title: "업데이트",
          lines: ["GitHub에서 git pull 한 뒤 봇을 재시작합니다."],
        },
      ]),
      state,
      action: "git_pull",
    };
  }
  const seed = command.match(/^(?:\/seed|시드(?: 수정)?)(?:\s+(.*))?$/);
  if (seed) {
    const raw = (seed[1] ?? "").trim();
    if (!raw) {
      return {
        reply: blocks([
          {
            title: "시드",
            lines: ["바꿀 원금을 달러로 이어서 보내세요.", "예: /seed 10000", "예: 시드 수정 10000"],
          },
        ]),
        state,
      };
    }
    const amount = /^[0-9][0-9,]*(?:\.[0-9]+)?$/.test(raw) ? Number(raw.replaceAll(",", "")) : Number.NaN;
    if (!Number.isFinite(amount) || amount <= 0) {
      return {
        reply: blocks([
          {
            title: "시드",
            lines: ["시드는 0보다 큰 달러 숫자여야 합니다.", "예: /seed 10000"],
          },
        ]),
        state,
      };
    }
    return {
      reply: blocks([
        {
          title: "시드",
          lines: [
            `${formatUsd(amount)}달러로 저장했습니다.`,
            "다음 실행부터 이 원금까지만 매수합니다.",
          ],
        },
      ]),
      state: { ...state, seed: amount },
    };
  }
  if (command === "/orders" || command === "주문") {
    return {
      reply: blocks([
        { title: "주문", lines: ["주문 켜기 또는 주문 끄기", "예: /orders on", "예: /orders off"] },
      ]),
      state,
    };
  }
  const orders = command.match(/^(?:\/orders|주문)\s+(on|off|켜기|끄기)$/);
  if (orders) {
    const enabled = orders[1] === "on" || orders[1] === "켜기";
    const gate = context.readOnly
      ? "조회 전용이라 실제 주문은 나가지 않습니다."
      : "다음 점검부터 적용됩니다.";
    return {
      reply: blocks([
        {
          title: "주문",
          lines: [enabled ? `주문 허용을 켰습니다. ${gate}` : `주문 허용을 껐습니다. ${gate}`],
        },
      ]),
      state: { ...state, ordersEnabled: enabled },
    };
  }
  return {
    reply: blocks([
      { title: "명령", lines: ["모르는 명령입니다.", ...COMMAND_HELP.split("\n")] },
    ]),
    state,
  };
}

export function ordersAllowed(state: BotState, ordersEnv: boolean): boolean {
  if (state.ordersEnabled === false) return false;
  if (state.ordersEnabled === true) return true;
  return ordersEnv;
}

function sessionOf(context: CommandContext): SessionKind {
  if (context.closed === true) return "holiday";
  if (context.closed === false) return "open";
  const clock = etClock();
  return sessionKind(clock.date, clock.weekday);
}

function statusReply(state: BotState, context: CommandContext): string {
  const held = state.hold === "s" ? "SOXL" : "TQQQ";
  const today = state.journal?.at(-1);
  const ordering = ordersAllowed(state, context.ordersEnv);
  return blocks([
    { title: "보유", lines: [held, "63거래일 · 7%포인트"] },
    {
      title: "신호",
      lines: today ? [today.date, today.line] : ["최근 신호 없음"],
    },
    { title: "점검", lines: checkLines(sessionOf(context), context.mocStart, context.mocEnd) },
    { title: "분할·병합", lines: SPLIT_LINES },
    {
      title: "주문",
      lines: [
        ordering ? "주문 허용" : "주문 꺼짐",
        context.readOnly ? "조회 전용" : "주문 전송 가능",
        state.seed != null ? `시드 ${formatUsd(state.seed)}달러` : "시드 제한 없음",
      ],
    },
    {
      title: "오늘",
      lines: today ? [today.date, today.line] : ["오늘 거래 내역이 없습니다."],
    },
  ]);
}

function reportReply(state: BotState): string {
  const seedLine = state.seed != null ? `시드 ${formatUsd(state.seed)}달러` : "시드 제한 없음";
  const days = state.journal ?? [];
  if (days.length > 0) {
    return blocks([
      { title: "시드", lines: [seedLine] },
      ...days.slice(-10).map((day) => ({ title: day.date, lines: [day.line] })),
    ]);
  }
  const events = state.events ?? [];
  if (events.length === 0) {
    return blocks([{ title: "거래", lines: ["최근 체결·신호 내역이 없습니다.", seedLine] }]);
  }
  return blocks([
    { title: "시드", lines: [seedLine] },
    ...events.slice(-10).map((event) => ({ title: event.date, lines: [event.summary] })),
  ]);
}

function formatUsd(amount: number): string {
  return amount.toLocaleString("en-US", { maximumFractionDigits: 2 });
}
