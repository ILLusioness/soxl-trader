export const SWITCH_LOOKBACK = 63;
export const SWITCH_BAND = 0.05;

export type Sleeve = "t" | "s";

export function trailingReturn(
  prices: number[],
  index: number,
  lookback: number
): number | null {
  if (index < lookback || prices[index - lookback] <= 0) return null;
  return prices[index] / prices[index - lookback] - 1;
}

/** Stay with the current sleeve until the other leads by more than `band`. */
export function decideHold(
  hold: Sleeve,
  tqqq: number[],
  soxl: number[],
  index: number,
  lookback = SWITCH_LOOKBACK,
  band = SWITCH_BAND
): Sleeve {
  const tqqqReturn = trailingReturn(tqqq, index, lookback);
  const soxlReturn = trailingReturn(soxl, index, lookback);
  if (tqqqReturn == null || soxlReturn == null) return hold;
  if (hold === "t" && soxlReturn > tqqqReturn + band) return "s";
  if (hold === "s" && tqqqReturn > soxlReturn + band) return "t";
  return hold;
}
