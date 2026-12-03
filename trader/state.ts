export type TradeEvent = {
  date: string;
  summary: string;
};

export type DayLog = {
  date: string;
  line: string;
};

export type BotState = {
  hold: "t" | "s";
  lastTradeDate?: string;
  note?: string;
  /** USD principal cap used on the next run. Unset means the full cash balance. */
  seed?: number;
  /** Unset follows ORDERS. True or false overrides it on the next run. */
  ordersEnabled?: boolean;
  events?: TradeEvent[];
  /** One line per New York date, newest last. */
  journal?: DayLog[];
  updateOffset?: number;
};

export function rememberDay(journal: DayLog[] | undefined, date: string, line: string): DayLog[] {
  const kept = (journal ?? []).filter((item) => item.date !== date);
  return [...kept, { date, line }].slice(-30);
}

const EMPTY: BotState = { hold: "t" };

/** Listener writes seed, order switch, and the Telegram cursor. The daily job keeps the rest. */
export function overlayCommands(fresh: BotState, commanded: BotState): BotState {
  return {
    ...fresh,
    seed: commanded.seed,
    ordersEnabled: commanded.ordersEnabled,
    updateOffset: commanded.updateOffset,
  };
}

export async function loadState(locator: string): Promise<BotState> {
  try {
    if (locator.startsWith("gs://")) {
      const text = await gcs("GET", locator);
      return text ? (JSON.parse(text) as BotState) : EMPTY;
    }
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(locator, "utf8")) as BotState;
  } catch (error) {
    if (isMissing(error)) return EMPTY;
    throw error;
  }
}

export async function saveState(locator: string, state: BotState): Promise<void> {
  const body = JSON.stringify(state, null, 2);
  if (locator.startsWith("gs://")) {
    await gcs("PUT", locator, body);
    return;
  }
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  await mkdir(dirname(locator), { recursive: true });
  await writeFile(locator, body);
}

function isMissing(error: unknown): boolean {
  const code = (error as { code?: string; status?: number }).code;
  const status = (error as { status?: number }).status;
  return code === "ENOENT" || status === 404;
}

async function gcpToken(): Promise<string> {
  const response = await fetch(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { headers: { "Metadata-Flavor": "Google" } }
  );
  if (!response.ok) throw new Error("GCP 토큰을 받지 못했습니다.");
  const payload = (await response.json()) as { access_token: string };
  return payload.access_token;
}

function splitGs(locator: string): { bucket: string; object: string } {
  const rest = locator.slice("gs://".length);
  const slash = rest.indexOf("/");
  if (slash < 1) throw new Error("STATE_GCS_URI 형식은 gs://버킷/파일 입니다.");
  return { bucket: rest.slice(0, slash), object: rest.slice(slash + 1) };
}

async function gcs(method: "GET" | "PUT", locator: string, body?: string): Promise<string> {
  const { bucket, object } = splitGs(locator);
  const url = `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(object)}`;
  const token = await gcpToken();
  if (method === "GET") {
    const meta = await fetch(`${url}?alt=media`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (meta.status === 404) {
      const missing = new Error("missing") as Error & { status?: number };
      missing.status = 404;
      throw missing;
    }
    if (!meta.ok) throw new Error(`상태 파일 조회 실패 ${meta.status}`);
    return meta.text();
  }
  const response = await fetch(
    `https://storage.googleapis.com/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${encodeURIComponent(object)}`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body,
    }
  );
  if (!response.ok) throw new Error(`상태 파일 저장 실패 ${response.status}`);
  return "";
}
