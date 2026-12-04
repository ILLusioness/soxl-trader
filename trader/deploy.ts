import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type UpdateConfig = {
  repoDir: string;
  restart: boolean;
};

export function defaultRepoDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..");
}

export function updateConfigFromEnv(env: NodeJS.ProcessEnv = process.env): UpdateConfig {
  const repoDir = (env.REPO_DIR || defaultRepoDir()).trim();
  const restart = env.UPDATE_RESTART !== "0";
  return { repoDir, restart };
}

/** Pull latest GitHub main into the VM checkout (same idea as the VR bot). */
export async function gitPull(repoDir: string): Promise<string> {
  const { stdout, stderr } = await execFileAsync(
    "git",
    ["-C", repoDir, "pull", "--ff-only"],
    { timeout: 60_000, maxBuffer: 1024 * 1024 }
  );
  const text = `${stdout}\n${stderr}`.replace(/\s+/g, " ").trim();
  return text || "Already up to date.";
}

export function scheduleRestart(delayMs = 1200): void {
  setTimeout(() => {
    console.log("텔레그램 업데이트 후 프로세스를 재시작합니다.");
    process.exit(0);
  }, delayMs).unref();
}