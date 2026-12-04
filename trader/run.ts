import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decideHold, SWITCH_LOOKBACK, type Sleeve } from "../src/lib/pair-signal";
import { SWITCH_BAND } from "./band";
import { etClock, inOrderWindow } from "./clock";
import { ordersAllowed, type CommandContext } from "./commands";
import { gitPull, scheduleRestart, updateConfigFromEnv } from "./deploy";
import { answerUpdates, gitPullScreen } from "./inbox";
import { sessionKind } from "./market";
import { MeritzClient, meritzFromEnv } from "./meritz";
import { planOrders, type Holding, type Symbol } from "./plan";
import { align, localBars, meritzBars } from "./prices";
import { blocks, checkLines, failureScreen, SPLIT_LINES } from "./screen";
import { liveStatusReply, loadLiveSnapshot } from "./snapshot";
import { loadState, overlayCommands, rememberDay, saveState, type BotState } from "./state";
import { deleteWebhook, getUpdates, sendTelegram } from "./telegram";

const NASDAQ = "0537";

function loadEnvFile() {
  const path = join(dirname(fileURLToPath(import.meta.url)), ".env");
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return;
    throw error;
  }
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

function num(value: unknown): number {
  const parsed = Number(String(value ?? "").replaceAll(",", ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function symbolOf(row: Record<string, unknown>): Symbol | null {
  const raw = String(row.ovrs_stck_symb_iscd ?? row.iscd ?? "");
  const symbol = raw.split(".")[0];
  if (symbol === "TQQQ" || symbol === "SOXL") return symbol;
  return null;
}

async function holdingsOf(client: MeritzClient): Promise<Holding[]> {
  const payload = await client.get("/accounts/v1/me/overseas/holdings", {});
  const rows = (payload.data as Record<string, unknown>[] | undefined) ?? [];
  const totals = new Map<Symbol, Holding>();
  for (const row of rows) {
    const symbol = symbolOf(row);
    if (!symbol || String(row.rmnd_clcd ?? "1") === "3") continue;
    const current = totals.get(symbol) ?? { symbol, qty: 0, sellable: 0 };
    current.qty += num(row.rmnd_dqty);
    current.sellable += num(row.seln_able_dqty);
    totals.set(symbol, current);
  }
  return [...totals.values()];
}

async function usdCash(client: MeritzClient): Promise<number> {
  const payload = await client.get("/accounts/v1/me/overseas/currencies", {});
  const rows = (payload.data as Record<string, unknown>[] | undefined) ?? [];
  const usd = rows.find((row) => row.crcd === "USD");
  return num(usd?.estm_frcr_amt);
}

async function place(
  client: MeritzClient,
  side: "buy" | "sell",
  symbol: Symbol,
  qty: number,
  style: "moc" | "market"
): Promise<string> {
  const body: Record<string, unknown> = {
    ovrs_stck_symb_iscd: symbol,
    ovrs_exch_vndr_idno: NASDAQ,
    oder_cls_code: style === "moc" ? "34" : "05",
    oder_cond_cls_code: style === "moc" ? "7" : "0",
    odqt: qty,
    ovrs_stck_oder_prc: "0",
    warn_cnfr_yn: "N",
  };
  const path = side === "buy" ? "/trading/v1/overseas/orders/buy" : "/trading/v1/overseas/orders/sell";
  let payload = await client.post(path, body);
  const data = (payload.data ?? {}) as { warn_cls_code?: string; oder_no?: number; warn_msg?: string };
  if (data.warn_cls_code === "1" || data.warn_cls_code === "3") {
    payload = await client.post(path, { ...body, warn_cnfr_yn: "Y" });
  } else if (data.warn_cls_code && data.warn_cls_code !== "0") {
    throw new Error(`${symbol} 주문이 보류되었습니다. ${data.warn_msg ?? ""}`.trim());
  }
  const orderNo = ((payload.data ?? {}) as { oder_no?: number }).oder_no;
  return `${side === "buy" ? "매수" : "매도"} ${symbol} ${qty}주 주문번호 ${orderNo ?? "-"}`;
}

function sleeveSymbol(hold: Sleeve): Symbol {
  return hold === "s" ? "SOXL" : "TQQQ";
}

async function confirmOffset(
  token: string,
  stateLocator: string,
  next: BotState
): Promise<void> {
  const fresh = await loadState(stateLocator);
  const saved = overlayCommands(fresh, next);
  await saveState(stateLocator, saved);
  if (saved.updateOffset == null) return;
  await getUpdates(token, saved.updateOffset, 0);
}

async function drainCommands(
  token: string,
  chatId: string,
  state: BotState,
  context: CommandContext,
  stateLocator: string,
  timeout = 0
): Promise<BotState> {
  const updates = await getUpdates(token, state.updateOffset, timeout);
  if (updates.length === 0) return state;
  return answerUpdates(
    updates,
    state,
    chatId,
    context,
    (next) => confirmOffset(token, stateLocator, next),
    (text) => sendTelegram(token, chatId, text),
    async (action, botState) => {
      if (action === "live_status") {
        const snap = await loadLiveSnapshot(botState, process.env);
        return liveStatusReply(botState, context, snap);
      }
      if (action === "git_pull") {
        const update = context.update;
        if (!update) throw new Error("git pull 업데이트가 꺼져 있습니다.");
        const output = await gitPull(update.repoDir);
        if (update.restart) scheduleRestart();
        return gitPullScreen(output, update.restart);
      }
      throw new Error(`알 수 없는 작업: ${action}`);
    }
  );
}

function commandContext(env: NodeJS.ProcessEnv, readOnly: boolean): CommandContext {
  const updateEnabled = env.UPDATE_GIT_PULL !== "0";
  return {
    readOnly,
    ordersEnv: env.ORDERS === "1",
    mocStart: env.MOC_START || "15:40",
    mocEnd: env.MOC_END || "15:58",
    update: updateEnabled ? updateConfigFromEnv(env) : null,
  };
}

async function main() {
  loadEnvFile();
  const env = process.env;
  const clock = etClock();
  const meritzConfig = meritzFromEnv(env);
  const stateLocator = env.STATE_GCS_URI || env.STATE_PATH || new URL("./state.json", import.meta.url).pathname;
  let state = await loadState(stateLocator);
  const kind = sessionKind(clock.date, clock.weekday);
  if (kind !== "open") {
    const line =
      kind === "holiday"
        ? "미국 휴장 · 오늘은 점검하지 않습니다. 주문은 시도하지 않습니다."
        : "주말 · 오늘은 점검하지 않습니다. 주문은 시도하지 않습니다.";
    const fresh = await loadState(stateLocator);
    state = {
      ...fresh,
      journal: rememberDay(fresh.journal, clock.date, line),
      events: [...(fresh.events ?? []), { date: clock.date, summary: line }].slice(-30),
    };
    await saveState(stateLocator, state);
    const text = blocks([
      { title: "TQQQ · SOXL", lines: ["63거래일 · 7%포인트"] },
      { title: "점검", lines: checkLines(kind, env.MOC_START || "15:40", env.MOC_END || "15:58") },
      {
        title: "주문",
        lines: [
          kind === "holiday"
            ? "휴장이라 주문 시도를 건너뜁니다."
            : "주말이라 주문 시도를 건너뜁니다.",
        ],
      },
      { title: "분할·병합", lines: SPLIT_LINES },
      { title: clock.date, lines: [line] },
    ]);
    console.log(text.replaceAll(/<[^>]+>/g, ""));
    if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
      await sendTelegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID, text);
    }
    return;
  }
  const orderNotes: string[] = [];
  const ordersOn = ordersAllowed(state, env.ORDERS === "1");
  const anytime = env.ORDER_ANYTIME === "1";
  const windowOk = inOrderWindow(clock, env.MOC_START || "15:40", env.MOC_END || "15:58");
  const style = windowOk ? "moc" : "market";

  let tqqqBars;
  let soxlBars;
  let holdings: Holding[] = [];
  let usd = 0;
  if (meritzConfig) {
    const client = new MeritzClient(meritzConfig);
    const from = new Date(Date.now() - 220 * 86400000).toISOString().slice(0, 10);
    tqqqBars = await meritzBars(client, "TQQQ", from, clock.date);
    soxlBars = await meritzBars(client, "SOXL", from, clock.date);
    if (!meritzConfig.readOnly || ordersOn) {
      holdings = await holdingsOf(client);
      usd = await usdCash(client);
    }
  } else {
    tqqqBars = await localBars("TQQQ");
    soxlBars = await localBars("SOXL");
    orderNotes.push("메리츠 키가 없어 저장된 시세로 신호만 계산했습니다.");
  }

  const series = align(tqqqBars, soxlBars);
  const index = series.dates.length - 1;
  if (index < SWITCH_LOOKBACK) throw new Error("63거래일 시세가 부족합니다.");
  const valued = (symbol: Symbol) =>
    holdings.find((row) => row.symbol === symbol)?.qty ?? 0;
  const inferred: Sleeve =
    valued("SOXL") > valued("TQQQ") ? "s" : valued("TQQQ") > 0 ? "t" : state.hold;
  const next = decideHold(
    inferred,
    series.tqqq,
    series.soxl,
    index,
    SWITCH_LOOKBACK,
    SWITCH_BAND
  );
  const target = sleeveSymbol(next);
  const tReturn = series.tqqq[index] / series.tqqq[index - SWITCH_LOOKBACK] - 1;
  const sReturn = series.soxl[index] / series.soxl[index - SWITCH_LOOKBACK] - 1;
  if (state.seed != null) orderNotes.push(`시드 ${state.seed}달러`);

  const canSend =
    kind === "open" &&
    ordersOn &&
    meritzConfig != null &&
    !meritzConfig.readOnly &&
    (windowOk || anytime) &&
    state.lastTradeDate !== clock.date;

  if (!canSend) {
    if (kind !== "open") orderNotes.push("휴장이라 주문 시도를 건너뜁니다.");
    else if (!ordersOn) orderNotes.push("주문 스위치가 꺼져 있습니다. ORDERS=1 로 켭니다.");
    else if (meritzConfig?.readOnly !== false) orderNotes.push("조회 전용입니다. MERITZ_READ_ONLY=0 이 필요합니다.");
    else if (state.lastTradeDate === clock.date) orderNotes.push("오늘 이미 주문을 보냈습니다.");
    else orderNotes.push(`주문 시각이 아닙니다. 뉴욕 ${env.MOC_START || "15:40"}–${env.MOC_END || "15:58"}에 장마감 주문을 냅니다.`);
    state = { ...state, hold: next };
  } else {
    const client = new MeritzClient(meritzConfig);
    const orders = planOrders({
      target,
      holdings,
      usd,
      price: target === "TQQQ" ? series.tqqq[index] : series.soxl[index],
      buffer: Number(env.BUY_CASH_BUFFER ?? 0.02),
      seed: state.seed,
    });
    if (orders.length === 0) orderNotes.push("바꿀 주문이 없습니다.");
    for (const order of orders) {
      if (order.side === "buy" && orders.some((item) => item.side === "sell")) {
        orderNotes.push("매도 대금이 같은 날 매수 가능금액에 잡히지 않을 수 있어, 매수는 다음 실행에서 확인합니다.");
        continue;
      }
      orderNotes.push(await place(client, order.side, order.symbol, order.qty, anytime && !windowOk ? "market" : style));
    }
    state = { ...state, hold: next, lastTradeDate: clock.date };
  }

  const dayLine = `${sleeveSymbol(inferred)} → ${target} · TQQQ ${(tReturn * 100).toFixed(1)}% · SOXL ${(sReturn * 100).toFixed(1)}%`;
  const fresh = await loadState(stateLocator);
  state = {
    ...fresh,
    hold: state.hold,
    lastTradeDate: state.lastTradeDate ?? fresh.lastTradeDate,
    journal: rememberDay(fresh.journal, clock.date, dayLine),
    events: [...(fresh.events ?? []), { date: clock.date, summary: dayLine }].slice(-30),
  };
  await saveState(stateLocator, state);

  const text = blocks([
    { title: "TQQQ · SOXL", lines: [`뉴욕 ${clock.date} ${clock.weekday}`, "63거래일 · 7%포인트"] },
    { title: "보유", lines: [`${sleeveSymbol(inferred)} → ${target}`] },
    {
      title: "신호",
      lines: [
        `TQQQ ${(tReturn * 100).toFixed(1)}% · SOXL ${(sReturn * 100).toFixed(1)}%`,
        `기준 차이 ${(SWITCH_BAND * 100).toFixed(0)}%포인트`,
      ],
    },
    { title: "점검", lines: checkLines("open", env.MOC_START || "15:40", env.MOC_END || "15:58") },
    { title: "분할·병합", lines: SPLIT_LINES },
    { title: "주문", lines: orderNotes },
    { title: clock.date, lines: [dayLine] },
  ]);
  console.log(text.replaceAll(/<[^>]+>/g, ""));
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    await sendTelegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID, text);
  }
}

function openPort(): Promise<void> {
  const port = Number(process.env.PORT || 8080);
  const server = createServer((req, res) => {
    const path = (req.url || "/").split("?")[0];
    const ok = req.method === "GET" && (path === "/" || path === "/health");
    res.writeHead(ok ? 200 : 404, { "content-type": "text/plain; charset=utf-8" });
    res.end(ok ? "ok" : "not found");
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => {
      console.log(`0.0.0.0:${port}`);
      resolve();
    });
  });
}

async function serve() {
  loadEnvFile();
  await openPort();
  const stateLocator =
    process.env.STATE_GCS_URI ||
    process.env.STATE_PATH ||
    new URL("./state.json", import.meta.url).pathname;
  const context = commandContext(process.env, process.env.MERITZ_READ_ONLY !== "0");
  let webhookCleared = false;
  for (;;) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;
    try {
      if (!token || !chatId) throw new Error("텔레그램 토큰과 채팅 아이디가 필요합니다.");
      if (!webhookCleared) {
        await deleteWebhook(token);
        webhookCleared = true;
      }
      const state = await loadState(stateLocator);
      await drainCommands(token, chatId, state, context, stateLocator, 25);
    } catch (error) {
      const message = error instanceof Error ? error.message : "텔레그램 수신 실패";
      console.error(message);
      if (token && chatId) await sendTelegram(token, chatId, failureScreen(message)).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

async function guardedMain() {
  try {
    await main();
  } catch (error) {
    const message = error instanceof Error ? error.message : "점검에 실패했습니다.";
    console.error(message);
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_CHAT_ID;
    if (token && chat) await sendTelegram(token, chat, failureScreen(message)).catch(() => undefined);
    process.exitCode = 1;
  }
}

const mode = process.argv[2];
const entry = mode === "listen" || mode === "serve" ? serve : guardedMain;
entry().catch(async (error: unknown) => {
  const message = error instanceof Error ? error.message : "알 수 없는 오류";
  console.error(message);
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (token && chat) {
    await sendTelegram(token, chat, failureScreen(message)).catch(() => undefined);
  }
  process.exitCode = 1;
});
