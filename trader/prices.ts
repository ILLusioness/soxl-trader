import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { MeritzClient } from "./meritz";

export type Bar = { date: string; close: number };

const HERE = dirname(fileURLToPath(import.meta.url));

export async function localBars(symbol: "TQQQ" | "SOXL"): Promise<Bar[]> {
  const file = join(HERE, "..", "data", `${symbol.toLowerCase()}.json`);
  const raw = JSON.parse(await readFile(file, "utf8")) as {
    bars: { date: string; adjClose: number }[];
  };
  return raw.bars.map((bar) => ({ date: bar.date, close: bar.adjClose }));
}

export async function meritzBars(
  client: MeritzClient,
  symbol: "TQQQ" | "SOXL",
  from: string,
  to: string
): Promise<Bar[]> {
  const bars: Bar[] = [];
  let cont = "";
  let key = "";
  for (let page = 0; page < 20; page++) {
    const payload = await client.get("/market/v1/overseas/candles/days", {
      mrkt_div_code: "OV",
      mrkt_cls_code: "OQ",
      iscd: symbol,
      dely_rltm_cls_code: "0",
      mod_stpr_cls_code: "0",
      from: from.replaceAll("-", ""),
      to: to.replaceAll("-", ""),
      tr_cont: cont,
      tr_cont_key: key,
    });
    const rows = (payload.data as { date?: string; prpr?: string }[] | undefined) ?? [];
    for (const row of rows) {
      if (!row.date || row.prpr == null) continue;
      const date = `${row.date.slice(0, 4)}-${row.date.slice(4, 6)}-${row.date.slice(6, 8)}`;
      bars.push({ date, close: Number(row.prpr) });
    }
    if (payload.tr_cont !== "1" || typeof payload.tr_cont_key !== "string") break;
    cont = "1";
    key = payload.tr_cont_key;
  }
  const byDate = new Map<string, number>();
  for (const bar of bars) byDate.set(bar.date, bar.close);
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, close]) => ({ date, close }));
}

export function align(tqqq: Bar[], soxl: Bar[]): { dates: string[]; tqqq: number[]; soxl: number[] } {
  const soxlMap = new Map(soxl.map((bar) => [bar.date, bar.close]));
  const dates: string[] = [];
  const tPrices: number[] = [];
  const sPrices: number[] = [];
  for (const bar of tqqq) {
    const close = soxlMap.get(bar.date);
    if (close == null) continue;
    dates.push(bar.date);
    tPrices.push(bar.close);
    sPrices.push(close);
  }
  return { dates, tqqq: tPrices, soxl: sPrices };
}
