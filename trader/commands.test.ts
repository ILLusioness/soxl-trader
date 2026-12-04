import assert from "node:assert/strict";
import test from "node:test";
import { applyCommand } from "./commands";
import { updateConfigFromEnv } from "./deploy";
import { answerUpdates, gitPullScreen } from "./inbox";
import { planOrders } from "./plan";
import { sessionKind } from "./market";
import { liveStatusReply, type LiveSnapshot } from "./snapshot";
import { overlayCommands, type BotState } from "./state";
import { COMMAND_KEYBOARD } from "./telegram";

const empty: BotState = { hold: "t" };

test("/start lists the commands", () => {
  const result = applyCommand("/start", empty);
  assert.match(result.reply, /켜져 있습니다/);
  assert.match(result.reply, /\/report/);
  assert.match(result.reply, /\/seed/);
  assert.match(result.reply, /화면 아래 버튼/);
  assert.match(result.reply, /\/update/);
  assert.equal(result.state.seed, undefined);
});

test("거래 보고 shows saved signals", () => {
  const result = applyCommand("거래 보고", {
    hold: "t",
    events: [{ date: "2026-12-02", summary: "보유 TQQQ → 목표 SOXL" }],
  });
  assert.match(result.reply, /2026-12-02/);
  assert.match(result.reply, /목표 SOXL/);
});

test("status, next check, last alert, and order switch", () => {
  const state: BotState = {
    hold: "s",
    events: [{ date: "2026-12-02", summary: "보유 SOXL → 목표 SOXL" }],
  };
  const status = applyCommand("/status", state);
  assert.equal(status.action, "live_status");
  assert.match(status.reply, /조회합니다/);
  assert.match(applyCommand("다음 점검", state).reply, /15:40–15:58/);
  assert.match(applyCommand("/last", state).reply, /목표 SOXL/);
  const enabled = applyCommand("/orders on", state);
  assert.equal(enabled.state.ordersEnabled, true);
  assert.match(enabled.reply, /조회 전용/);
  assert.equal(applyCommand("주문 끄기", enabled.state).state.ordersEnabled, false);
});

test("command fields survive the daily job writing the same state file", () => {
  const saved = overlayCommands(
    { hold: "s", lastTradeDate: "2026-12-03", events: [{ date: "2026-12-03", summary: "신호" }] },
    { hold: "t", seed: 10000, ordersEnabled: false, updateOffset: 12 }
  );
  assert.equal(saved.hold, "s");
  assert.equal(saved.seed, 10000);
  assert.equal(saved.ordersEnabled, false);
  assert.equal(saved.updateOffset, 12);
  assert.equal(saved.lastTradeDate, "2026-12-03");
});

test("an update is confirmed before the reply and is not answered twice", async () => {
  const order: string[] = [];
  const update = { update_id: 4, message: { text: "/start", chat: { id: 7 } } };
  const once = await answerUpdates(
    [update],
    { hold: "t" },
    "7",
    { readOnly: true, ordersEnv: false, mocStart: "15:40", mocEnd: "15:58" },
    async (state) => {
      order.push(`confirm:${state.updateOffset}`);
    },
    async () => {
      order.push("reply");
    }
  );
  assert.deepEqual(order, ["confirm:5", "reply"]);
  assert.equal(once.updateOffset, 5);
  const again = await answerUpdates(
    [update],
    once,
    "7",
    { readOnly: true, ordersEnv: false, mocStart: "15:40", mocEnd: "15:58" },
    async () => {
      order.push("confirm-again");
    },
    async () => {
      order.push("reply-again");
    }
  );
  assert.equal(again.updateOffset, 5);
  assert.deepEqual(order, ["confirm:5", "reply"]);
});

test("bad commands and bad seed amounts are refused without changing state", () => {
  const unknown = applyCommand("/nope", empty);
  assert.match(unknown.reply, /모르는 명령입니다/);
  assert.match(unknown.reply, /\/seed 10000/);
  assert.equal(unknown.state.seed, undefined);
  for (const text of ["/seed", "시드 수정"]) {
    const result = applyCommand(text, empty);
    assert.match(result.reply, /시드 수정 10000/);
    assert.equal(result.state.seed, undefined);
  }
  for (const text of ["/seed abc", "/seed 0", "/seed -5", "시드 수정 0"]) {
    const result = applyCommand(text, empty);
    assert.match(result.reply, /0보다 큰 달러 숫자/);
    assert.equal(result.state.seed, undefined);
  }
  assert.match(applyCommand("/orders", empty).reply, /\/orders on/);
});

test("a holiday tells the user the check and the order are skipped", () => {
  assert.equal(sessionKind("2026-12-25", "Fri"), "holiday");
  assert.equal(sessionKind("2026-12-04", "Fri"), "open");
  const reply = liveStatusReply(
    empty,
    {
      readOnly: true,
      ordersEnv: false,
      mocStart: "15:40",
      mocEnd: "15:58",
      closed: true,
    },
    {
      asOf: "2026-12-25",
      held: "TQQQ",
      target: "TQQQ",
      tReturn: 0,
      sReturn: 0,
      usd: 0,
      holdings: [],
      orders: [],
    }
  );
  assert.match(reply, /미국 휴장입니다/);
  assert.match(reply, /오늘은 점검하지 않습니다/);
  assert.match(reply, /주문은 시도하지 않습니다/);
  assert.match(reply, /분할과 병합/);
});

test("daily journal is shown as separate days", () => {
  const result = applyCommand("/report", {
    hold: "t",
    journal: [
      { date: "2026-12-02", line: "TQQQ → SOXL" },
      { date: "2026-12-03", line: "휴장 · 주문은 시도하지 않습니다" },
    ],
  });
  assert.match(result.reply, /2026-12-02/);
  assert.match(result.reply, /2026-12-03/);
  assert.match(result.reply, /TQQQ → SOXL/);
});

test("screen buttons send commands the bot already understands", () => {
  const labels = COMMAND_KEYBOARD.keyboard.flat().map((button) => button.text);
  assert.deepEqual(labels, [
    "상태",
    "다음 점검",
    "거래 보고",
    "다시 보기",
    "주문 켜기",
    "주문 끄기",
    "시드 수정",
    "업데이트",
  ]);
  for (const label of labels) {
    const result = applyCommand(label, empty, {
      readOnly: true,
      ordersEnv: false,
      mocStart: "15:40",
      mocEnd: "15:58",
      update: updateConfigFromEnv({}),
    });
    assert.doesNotMatch(result.reply, /모르는 명령입니다/);
  }
  assert.equal(applyCommand("주문 켜기", empty).state.ordersEnabled, true);
  assert.equal(applyCommand("주문 끄기", empty).state.ordersEnabled, false);
  assert.equal(applyCommand("시드 수정", empty).state.seed, undefined);
});

test("업데이트 runs git pull when enabled on the VM", () => {
  const missing = applyCommand("업데이트", empty, {
    readOnly: true,
    ordersEnv: false,
    mocStart: "15:40",
    mocEnd: "15:58",
    update: null,
  });
  assert.equal(missing.action, undefined);
  assert.match(missing.reply, /꺼져 있습니다/);
  const ready = applyCommand("/update", empty, {
    readOnly: true,
    ordersEnv: false,
    mocStart: "15:40",
    mocEnd: "15:58",
    update: { repoDir: "/tmp/soxl-trader", restart: true },
  });
  assert.equal(ready.action, "git_pull");
  assert.match(ready.reply, /git pull/);
  assert.match(gitPullScreen("Already up to date.", true), /재시작/);
});

test("live status shows 63-day returns and the next order plan", () => {
  const snap: LiveSnapshot = {
    asOf: "2026-12-03",
    held: "TQQQ",
    target: "SOXL",
    tReturn: 0.1,
    sReturn: 0.2,
    usd: 8000,
    holdings: [{ symbol: "TQQQ", qty: 10, sellable: 10 }],
    orders: [
      { side: "sell", symbol: "TQQQ", qty: 10 },
      { side: "buy", symbol: "SOXL", qty: 50 },
    ],
  };
  const reply = liveStatusReply(
    { hold: "t", seed: 10000 },
    { readOnly: true, ordersEnv: false, mocStart: "15:40", mocEnd: "15:58" },
    snap
  );
  assert.match(reply, /TQQQ 63일 10\.0%/);
  assert.match(reply, /SOXL 63일 20\.0%/);
  assert.match(reply, /목표 SOXL/);
  assert.match(reply, /매도 TQQQ 10주/);
  assert.match(reply, /매수 SOXL 50주/);
  assert.match(reply, /시드 10,000달러 · 매수예산 8,000달러/);
});

test("git_pull action runs after the first reply is confirmed", async () => {
  const order: string[] = [];
  const update = { update_id: 9, message: { text: "업데이트", chat: { id: 7 } } };
  await answerUpdates(
    [update],
    { hold: "t" },
    "7",
    {
      readOnly: true,
      ordersEnv: false,
      mocStart: "15:40",
      mocEnd: "15:58",
      update: { repoDir: "/tmp/soxl-trader", restart: true },
    },
    async (state) => {
      order.push(`confirm:${state.updateOffset}`);
    },
    async (text) => {
      order.push(`reply:${/받았습니다/.test(text) ? "pulled" : "start"}`);
    },
    async (action) => {
      order.push(`action:${action}`);
      return gitPullScreen("Already up to date.", true);
    }
  );
  assert.deepEqual(order, ["confirm:10", "reply:start", "action:git_pull", "reply:pulled"]);
});

test("status action receives the commanded state", async () => {
  const seen: string[] = [];
  await answerUpdates(
    [{ update_id: 2, message: { text: "상태", chat: { id: 7 } } }],
    { hold: "t", seed: 5000 },
    "7",
    { readOnly: true, ordersEnv: false, mocStart: "15:40", mocEnd: "15:58" },
    async () => undefined,
    async () => undefined,
    async (action, botState) => {
      seen.push(`${action}:${botState.seed}`);
      return "ok";
    }
  );
  assert.deepEqual(seen, ["live_status:5000"]);
});

test("시드 수정 stores the principal for the next run", () => {
  const result = applyCommand("시드 수정 10,000", empty);
  assert.equal(result.state.seed, 10000);
  assert.match(result.reply, /10,000달러/);
  const orders = planOrders({
    target: "SOXL",
    holdings: [],
    usd: 50000,
    price: 40,
    buffer: 0,
    seed: result.state.seed,
  });
  assert.deepEqual(orders, [{ side: "buy", symbol: "SOXL", qty: 250 }]);
});
