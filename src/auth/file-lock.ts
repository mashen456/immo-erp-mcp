/**
 * Cross-process lock file for session.json (refresh tokens rotate, so two processes must never
 * refresh or log in at the same time).
 *
 * The lock records "<pid>@<hostname>". A lock whose owner is gone is taken over at once:
 *   - same host and the PID no longer exists  -> stale immediately (e.g. the owner was SIGKILLed,
 *     which MCP clients do with short-lived probe processes)
 *   - other host or unknown format (shared/network folder, container vs. host) -> stale after
 *     `staleMs` since the PID cannot be checked there
 * On SIGINT/SIGTERM the server releases held locks synchronously (releaseHeldLocksSync).
 */
import { readFileSync, rmSync } from 'node:fs';
import { mkdir, open, readFile, rm, stat } from 'node:fs/promises';
import { hostname } from 'node:os';

export interface LockOptions {
  /** How long to wait for a live owner before giving up. */
  waitMs?: number;
  /** Age after which a lock whose owner cannot be checked counts as stale. */
  staleMs?: number;
  /** Poll interval while waiting. */
  pollMs?: number;
}

const held = new Set<string>();
const ownerTag = () => `${process.pid}@${hostname()}`;

/** true = owner alive, false = owner gone, undefined = cannot tell (other host, old format). */
export function lockOwnerAlive(content: string): boolean | undefined {
  const m = content.trim().match(/^(\d+)@(.+)$/);
  if (!m || m[2] !== hostname()) return undefined;
  const pid = Number(m[1]);
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: the process exists but belongs to another user
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export async function withFileLock<T>(dir: string, lock: string, fn: () => Promise<T>, opts: LockOptions = {}): Promise<T> {
  const waitMs = opts.waitMs ?? 30_000;
  const staleMs = opts.staleMs ?? 90_000;
  const pollMs = opts.pollMs ?? 150;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const h = await open(lock, 'wx', 0o600);
      held.add(lock);
      try {
        await h.writeFile(ownerTag());
      } finally {
        await h.close();
      }
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const content = await readFile(lock, 'utf8').catch(() => undefined);
      const st = await stat(lock).catch(() => undefined);
      if (content === undefined || !st) continue; // released meanwhile
      const alive = lockOwnerAlive(content);
      const stale = alive === false || (alive === undefined && Date.now() - st.mtimeMs > staleMs);
      if (stale) {
        // only remove what we inspected: another waiter may have replaced it in the meantime
        const again = await readFile(lock, 'utf8').catch(() => undefined);
        if (again === content) await rm(lock, { force: true });
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error(`${lock} ist blockiert (Prozess ${content.trim() || '?'} hält die Sitzung, läuft ein anderer wodis-mcp-Prozess?)`);
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
  try {
    return await fn();
  } finally {
    held.delete(lock);
    await rm(lock, { force: true });
  }
}

/** For signal handlers: drop locks this process holds (async finally blocks never run after process.exit). */
export function releaseHeldLocksSync(): void {
  for (const lock of held) {
    try {
      if (readFileSync(lock, 'utf8') === ownerTag()) rmSync(lock, { force: true });
    } catch {
      /* already gone */
    }
  }
  held.clear();
}
