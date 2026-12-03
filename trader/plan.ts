export type Symbol = "TQQQ" | "SOXL";

export type Holding = {
  symbol: Symbol;
  qty: number;
  sellable: number;
};

export type PlannedOrder = {
  side: "buy" | "sell";
  symbol: Symbol;
  qty: number;
};

export function planOrders(input: {
  target: Symbol;
  holdings: Holding[];
  usd: number;
  price: number;
  buffer?: number;
  seed?: number;
}): PlannedOrder[] {
  const buffer = input.buffer ?? 0.02;
  const orders: PlannedOrder[] = [];
  const other: Symbol = input.target === "TQQQ" ? "SOXL" : "TQQQ";
  const unwanted = input.holdings.find((h) => h.symbol === other);
  const sellQty = Math.floor(unwanted?.sellable ?? 0);
  if (sellQty > 0) {
    orders.push({ side: "sell", symbol: other, qty: sellQty });
  }
  const budget =
    input.seed != null && input.seed > 0 ? Math.min(input.usd, input.seed) : input.usd;
  const spend = Math.max(0, budget * (1 - buffer));
  const buyQty =
    input.price > 0 ? Math.floor(spend / input.price) : 0;
  const already = input.holdings.find((h) => h.symbol === input.target);
  const heldQty = already?.qty ?? 0;
  if (buyQty > 0 && (heldQty <= 0 || sellQty > 0)) {
    orders.push({ side: "buy", symbol: input.target, qty: buyQty });
  }
  return orders;
}
