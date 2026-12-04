import { decideHold, SWITCH_LOOKBACK, type Sleeve } from "../src/lib/pair-signal";
import { SWITCH_BAND } from "./band";
import { etClock } from "./clock";
import { ordersAllowed, type CommandContext } from "./commands";
import { sessionKind } from "./market";
import { MeritzClient, meritzFromEnv } from "./meritz";
import { planOrders, type Holding, type PlannedOrder, type Symbol } from "./plan";
import { align, localBars, meritzBars } from "./prices";
import { blocks, checkLines, SPLIT_LINES } from "./screen";
import type { BotState } from "./state";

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

function sleeveSymbol(hold: Sleeve): Symbol {
  return hold === "s" ? "SOXL" : "TQQQ";
}

function formatUsd(amount: number): string {
  return amount.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export type LiveSnapshot = {
  asOf: string;
  held: Symbol;
  target: Symbol;
  tReturn: number;
  sReturn: number;
  usd: number;
  holdings: Holding[];
  orders: PlannedOrder[];
  priceNote?: string;
};

export async function loadLiveSnapshot(
  state: BotState,
  env: NodeJS.ProcessEnv = process.env
): Promise<LiveSnapshot> {
  const clock = etClock();
  const meritzConfig = meritzFromEnv(env);
  let tqqqBars;
  let soxlBars;
  let holdings: Holding[] = [];
  let usd = 0;
  let priceNote: string | undefined;
  if (meritzConfig) {
    const client = new MeritzClient(meritzConfig);
    const from = new Date(Date.now() - 220 * 86400000).toISOString().slice(0, 10);
    tqqqBars = await meritzBars(client, "TQQQ", from, clock.date);
    soxlBars = await meritzBars(client, "SOXL", from, clock.date);
    holdings = await holdingsOf(client);
    usd = await usdCash(client);
  } else {
    tqqqBars = await localBars("TQQQ");
    soxlBars = await localBars("SOXL");
    priceNote = "메리츠 키가 없어 저장 시세로 계산했습니다.";
  }
  const series = align(tqqqBars, soxlBars);
  const index = series.dates.length - 1;
  if (index < SWITCH_LOOKBACK) throw new Error("63거래일 시세가 부족합니다.");
  const valued = (symbol: Symbol) => holdings.find((row) => row.symbol === symbol)?.qty ?? 0;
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
  const price = target === "TQQQ" ? series.tqqq[index] : series.soxl[index];
  const orders = planOrders({
    target,
    holdings,
    usd,
    price,
    buffer: Number(env.BUY_CASH_BUFFER ?? 0.02),
    seed: state.seed,
  });
  return {
    asOf: series.dates[index] ?? clock.date,
    held: sleeveSymbol(inferred),
    target,
    tReturn,
    sReturn,
    usd,
    holdings,
    orders,
    priceNote,
  };
}

export function liveStatusReply(
  state: BotState,
  context: CommandContext,
  snap: LiveSnapshot
): string {
  const ordering = ordersAllowed(state, context.ordersEnv);
  const clock = etClock();
  const kind =
    context.closed === true
      ? "holiday"
      : context.closed === false
        ? "open"
        : sessionKind(clock.date, clock.weekday);
  const seedCap = state.seed != null && state.seed > 0 ? state.seed : null;
  const seedBudget = seedCap != null ? Math.min(snap.usd, seedCap) : snap.usd;
  const holdLines = [
    `상태 기준 ${snap.held}`,
    ...snap.holdings
      .filter((row) => row.qty > 0)
      .map((row) => `${row.symbol} ${row.qty}주`),
  ];
  if (holdLines.length === 1) holdLines.push("계좌 보유 없음 · 상태 파일 기준");
  const orderLines =
    snap.orders.length === 0
      ? ["바꿀 주문 없음"]
      : snap.orders.map(
          (order) => `${order.side === "buy" ? "매수" : "매도"} ${order.symbol} ${order.qty}주`
        );
  if (snap.orders.some((order) => order.side === "sell") && snap.orders.some((order) => order.side === "buy")) {
    orderLines.push("매도 대금이 당일 매수에 안 잡히면 매수는 다음 실행");
  }
  return blocks([
    {
      title: "수익률",
      lines: [
        `기준일 ${snap.asOf}`,
        `TQQQ 63일 ${formatPct(snap.tReturn)}`,
        `SOXL 63일 ${formatPct(snap.sReturn)}`,
        `차이 ${formatPct(snap.sReturn - snap.tReturn)} · 교체 ${formatPct(SWITCH_BAND)}`,
        ...(snap.priceNote ? [snap.priceNote] : []),
      ],
    },
    { title: "보유", lines: holdLines },
    {
      title: "다음 주문",
      lines: [
        `목표 ${snap.target}`,
        ...orderLines,
        seedCap != null
          ? `시드 ${formatUsd(seedCap)}달러 · 매수예산 ${formatUsd(seedBudget)}달러`
          : "시드 제한 없음",
        `현금 ${formatUsd(snap.usd)}달러`,
      ],
    },
    { title: "점검", lines: checkLines(kind, context.mocStart, context.mocEnd) },
    {
      title: "주문",
      lines: [
        ordering ? "주문 허용" : "주문 꺼짐",
        context.readOnly ? "조회 전용" : "주문 전송 가능",
      ],
    },
    { title: "분할·병합", lines: SPLIT_LINES },
  ]);
}
