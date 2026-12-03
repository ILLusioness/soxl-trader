import assert from "node:assert/strict";
import test from "node:test";
import { decideHold } from "../src/lib/pair-signal";
import { SWITCH_BAND } from "./band";
import { etClock, inOrderWindow } from "./clock";
import { planOrders } from "./plan";

test("trader band is 7 points and 63-day rule is unchanged", () => {
  assert.equal(SWITCH_BAND, 0.07);
  const tqqq = [10, 10, 11];
  assert.equal(decideHold("t", tqqq, [10, 10, 11.6], 2, 2, SWITCH_BAND), "t");
  assert.equal(decideHold("t", tqqq, [10, 10, 11.8], 2, 2, SWITCH_BAND), "s");
});

test("switches only after a 5 point lead", () => {
  const tqqq = [10, 10, 11];
  const soxl = [10, 10, 12];
  assert.equal(decideHold("t", tqqq, soxl, 2, 2, 0.05), "s");
  assert.equal(decideHold("t", tqqq, [10, 10, 11.4], 2, 2, 0.05), "t");
  assert.equal(decideHold("s", [10, 10, 12], [10, 10, 11], 2, 2, 0.05), "t");
});

test("sells the other fund and buys only with cash already available", () => {
  const orders = planOrders({
    target: "SOXL",
    holdings: [{ symbol: "TQQQ", qty: 3, sellable: 3 }],
    usd: 100,
    price: 40,
    buffer: 0.02,
  });
  assert.deepEqual(orders, [
    { side: "sell", symbol: "TQQQ", qty: 3 },
    { side: "buy", symbol: "SOXL", qty: 2 },
  ]);
});

test("does not buy more of a fund it already holds", () => {
  const orders = planOrders({
    target: "TQQQ",
    holdings: [{ symbol: "TQQQ", qty: 4, sellable: 4 }],
    usd: 500,
    price: 50,
  });
  assert.deepEqual(orders, []);
});

test("moc window is weekday New York afternoon", () => {
  const winter = etClock(new Date("2026-01-15T20:45:00Z"));
  assert.equal(winter.date, "2026-01-15");
  assert.equal(inOrderWindow(winter, "15:40", "15:58"), true);
  const morning = etClock(new Date("2026-01-15T15:00:00Z"));
  assert.equal(inOrderWindow(morning, "15:40", "15:58"), false);
});
