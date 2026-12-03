const OK = new Set(["0000", "0001", "5762", "5766", "5820", "5822"]);

export type MeritzConfig = {
  appKey: string;
  appSecret: string;
  macAddress: string;
  baseUrl: string;
  readOnly: boolean;
};

type Token = { value: string; expiresAt: number };

export class MeritzClient {
  private token: Token | null = null;

  constructor(private readonly config: MeritzConfig) {}

  async get(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
    const url = new URL(this.config.baseUrl + path);
    for (const [key, value] of Object.entries(params)) {
      if (value !== "") url.searchParams.set(key, value);
    }
    return this.send("GET", url, undefined);
  }

  async post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (this.config.readOnly && path.includes("/orders/")) {
      throw new Error("MERITZ_READ_ONLY=1 이라 주문을 보내지 않습니다.");
    }
    const url = new URL(this.config.baseUrl + path);
    return this.send("POST", url, body);
  }

  private async send(
    method: "GET" | "POST",
    url: URL,
    body: Record<string, unknown> | undefined
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${await this.accessToken()}`,
      mac_address: this.config.macAddress,
    };
    const init: RequestInit = { method, headers };
    if (body) {
      headers["content-type"] = "application/json; charset=utf-8";
      init.body = JSON.stringify(body);
    }
    const response = await fetch(url, init);
    const payload = (await response.json()) as Record<string, unknown>;
    const code = String(payload.rsp_cd ?? "");
    if (!OK.has(code)) {
      throw new Error(
        `${code} ${payload.rsp_msg ?? ""} ${payload.rsp_sub_msg ?? ""}`.trim()
      );
    }
    return payload;
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return this.token.value;
    const response = await fetch(this.config.baseUrl + "/oauth2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.config.appKey,
        client_secret: this.config.appSecret,
        scope: "login",
      }),
    });
    const payload = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
      rsp_cd?: string;
      rsp_msg?: string;
    };
    if (!response.ok || !payload.access_token) {
      throw new Error(
        `토큰 발급 실패 ${payload.rsp_cd ?? response.status} ${payload.rsp_msg ?? ""}`.trim()
      );
    }
    const seconds = Number(payload.expires_in ?? 3600);
    this.token = {
      value: payload.access_token,
      expiresAt: Date.now() + Math.max(60, seconds - 60) * 1000,
    };
    return payload.access_token;
  }
}

export function meritzFromEnv(env: NodeJS.ProcessEnv): MeritzConfig | null {
  const appKey = env.MERITZ_APP_KEY ?? "";
  const appSecret = env.MERITZ_APP_SECRET ?? "";
  const macAddress = (env.MERITZ_MAC_ADDRESS ?? "").toUpperCase();
  if (!appKey || !appSecret || !macAddress) return null;
  if (!/^[0-9A-F]{12}$/.test(macAddress)) {
    throw new Error("MERITZ_MAC_ADDRESS 는 12자리 대문자 16진수여야 합니다.");
  }
  return {
    appKey,
    appSecret,
    macAddress,
    baseUrl: env.MERITZ_BASE_URL || "https://openapi.imeritz.com:9443",
    readOnly: env.MERITZ_READ_ONLY !== "0",
  };
}
