/**
 * External secret sources: credentials, TOTP and the session key come from a password manager
 * instead of plain environment variables or the chat.
 *
 *   WODIS_BITWARDEN_ITEM        built-in Bitwarden/Vaultwarden source via the `bw` CLI
 *   WODIS_CREDENTIALS_COMMAND   any command (pass, op, keepassxc-cli, sops, a script, ...) that prints
 *                               JSON or KEY=VALUE lines
 *   WODIS_OTP_COMMAND           optional: a command that prints the current 6-digit code
 *
 * Values are fetched on demand, never cached beyond the login that needs them and never logged.
 * stderr of helper commands is discarded because vault CLIs may print secret material there.
 */
import { exec, execFile } from 'node:child_process';
import { createHmac } from 'node:crypto';
import type { AppConfig } from '../config.js';

export interface Credentials {
  username?: string;
  password?: string;
  /** Passphrase for session.json (WODIS_SESSION_KEY). */
  sessionKey?: string;
  /** Preferred database (WODIS_DATABASE). */
  database?: string;
  /** Current one-time code, if the source prints one directly. */
  otp?: string;
  /** TOTP seed (base32) or otpauth:// URI; the code is computed at the moment it is needed. */
  totpSecret?: string;
}

export class SecretSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretSourceError';
  }
}

const MAX_OUTPUT = 1024 * 1024;

/** Accepted key spellings per field (JSON keys and KEY=VALUE names, case-insensitive). */
const KEYS: Record<keyof Credentials, string[]> = {
  username: ['username', 'user', 'login', 'wodis_username'],
  password: ['password', 'wodis_password'],
  sessionKey: ['sessionkey', 'session_key', 'wodis_session_key'],
  database: ['database', 'wodis_database'],
  otp: ['otp', 'code', 'totpcode', 'wodis_otp'],
  totpSecret: ['totp', 'totpsecret', 'totp_secret', 'otpauth', 'wodis_totp_secret'],
};

/** Parses helper output: a JSON object or dotenv-style KEY=VALUE lines. */
export function parseCredentials(output: string): Credentials {
  const raw: Record<string, string> = {};
  const trimmed = output.trim();
  if (trimmed.startsWith('{')) {
    let obj: unknown;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      throw new SecretSourceError('Ausgabe der Geheimnis-Quelle ist kein gültiges JSON.');
    }
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof v === 'string' || typeof v === 'number') raw[k.toLowerCase()] = String(v);
    }
  } else {
    for (const line of trimmed.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      raw[m[1].toLowerCase()] = v;
    }
  }
  const out: Credentials = {};
  for (const [field, names] of Object.entries(KEYS) as [keyof Credentials, string[]][]) {
    const v = names.map((n) => raw[n]).find((x) => x !== undefined && x.trim() !== '');
    if (v !== undefined) out[field] = v.trim();
  }
  if (out.totpSecret && /^\d{6,8}$/.test(out.totpSecret) && !out.otp) {
    // a bare number under "totp" is a code, not a seed
    out.otp = out.totpSecret;
    delete out.totpSecret;
  }
  return out;
}

// ---- TOTP (RFC 6238) ------------------------------------------------------------------

function base32Decode(s: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) throw new SecretSourceError('TOTP-Secret ist kein gültiges Base32.');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Current TOTP code for a base32 seed or an otpauth:// URI (algorithm, digits, period honoured). */
export function totp(secretOrUri: string, now = Date.now()): string {
  let secret = secretOrUri.trim();
  let algorithm = 'sha1';
  let digits = 6;
  let period = 30;
  if (/^otpauth:\/\//i.test(secret)) {
    const u = new URL(secret);
    secret = u.searchParams.get('secret') ?? '';
    algorithm = (u.searchParams.get('algorithm') ?? 'SHA1').toLowerCase();
    digits = Number(u.searchParams.get('digits') ?? 6);
    period = Number(u.searchParams.get('period') ?? 30);
  }
  if (!secret) throw new SecretSourceError('TOTP-Secret fehlt.');
  const counter = Math.floor(now / 1000 / period);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac(algorithm, base32Decode(secret)).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** Seconds until the current TOTP window ends. */
export function totpSecondsLeft(now = Date.now(), period = 30): number {
  return period - (Math.floor(now / 1000) % period);
}

// ---- command helpers ----------------------------------------------------------------------

/** Runs a user-configured shell command. Only the exit status ends up in errors, never output. */
function runShell(command: string, label: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    exec(command, { timeout: timeoutMs, maxBuffer: MAX_OUTPUT, windowsHide: true, env: process.env }, (err, stdout) => {
      if (err) {
        const why = err.killed ? `Timeout nach ${Math.round(timeoutMs / 1000)} s` : `Exit-Code ${err.code ?? '?'}`;
        reject(new SecretSourceError(`${label} fehlgeschlagen (${why}). Befehl im Terminal testen; stderr wird bewusst nicht angezeigt.`));
      } else resolve(stdout);
    });
  });
}

function runFile(file: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: MAX_OUTPUT, windowsHide: true, env }, (err, stdout) => {
      if (err) {
        const why = err.killed ? 'Timeout' : (err as NodeJS.ErrnoException).code === 'ENOENT' ? `"${file}" nicht gefunden` : `Exit-Code ${err.code ?? '?'}`;
        const cmd = args.slice(0, 2).filter((a) => !a.startsWith('-')).join(' ');
        reject(new SecretSourceError(`bw ${cmd} fehlgeschlagen (${why})`));
      } else resolve(stdout);
    });
  });
}

// ---- Bitwarden / Vaultwarden ---------------------------------------------------------------

interface BwItem {
  login?: { username?: string | null; password?: string | null; totp?: string | null };
  fields?: { name?: string | null; value?: string | null }[] | null;
}

/** Reads one item via the official `bw` CLI. Needs `bw config server` + `bw login` once on the machine. */
async function bitwardenCredentials(cfg: AppConfig): Promise<Credentials> {
  const bin = cfg.bitwardenBin;
  const t = cfg.secretTimeoutMs;
  const env: NodeJS.ProcessEnv = { ...process.env, BW_NOINTERACTION: 'true' };

  if (!env.BW_SESSION) {
    const status = JSON.parse(await runFile(bin, ['status'], env, t)) as { status?: string };
    if (status.status === 'unauthenticated') {
      if (!env.BW_CLIENTID || !env.BW_CLIENTSECRET) {
        throw new SecretSourceError('bw ist nicht angemeldet. Einmalig "bw login" ausführen oder BW_CLIENTID/BW_CLIENTSECRET setzen.');
      }
      await runFile(bin, ['login', '--apikey'], env, t);
    }
    const unlockArgs = cfg.bitwardenPasswordFile
      ? ['unlock', '--raw', '--passwordfile', cfg.bitwardenPasswordFile]
      : env.BW_PASSWORD
        ? ['unlock', '--raw', '--passwordenv', 'BW_PASSWORD']
        : undefined;
    if (!unlockArgs) {
      throw new SecretSourceError(
        `Bitwarden ist gesperrt: Master-Passwort in ${cfg.home}/bw-master ablegen (Rechte 0600) oder BW_SESSION, WODIS_BITWARDEN_PASSWORD_FILE bzw. BW_PASSWORD setzen.`,
      );
    }
    env.BW_SESSION = (await runFile(bin, unlockArgs, env, t)).trim();
  }
  await runFile(bin, ['sync'], env, t).catch(() => undefined); // best effort: pick up edits made in the web vault

  const item = JSON.parse(await runFile(bin, ['get', 'item', cfg.bitwardenItem!], env, t)) as BwItem;
  const fields = new Map((item.fields ?? []).map((f) => [(f.name ?? '').toUpperCase(), f.value ?? undefined]));
  const pick = (...names: string[]) => names.map((n) => fields.get(n)).find((v) => v && v.trim() !== '')?.trim();
  return {
    username: item.login?.username ?? undefined,
    password: item.login?.password ?? undefined,
    totpSecret: item.login?.totp ?? undefined,
    sessionKey: pick('WODIS_SESSION_KEY', 'SESSION_KEY', 'SESSIONKEY'),
    database: pick('WODIS_DATABASE', 'DATABASE'),
  };
}

// ---- public facade -------------------------------------------------------------------------------

export class SecretSource {
  constructor(private readonly cfg: AppConfig) {}

  /** A source for username/password is configured. */
  get configured(): boolean {
    return !!(this.cfg.bitwardenItem || this.cfg.credentialsCommand);
  }

  describe(): string | undefined {
    if (this.cfg.bitwardenItem) return 'bitwarden';
    if (this.cfg.credentialsCommand) return 'command';
    return undefined;
  }

  async credentials(): Promise<Credentials> {
    if (this.cfg.bitwardenItem) return bitwardenCredentials(this.cfg);
    if (this.cfg.credentialsCommand) {
      return parseCredentials(await runShell(this.cfg.credentialsCommand, 'WODIS_CREDENTIALS_COMMAND', this.cfg.secretTimeoutMs));
    }
    return {};
  }

  /** Current one-time code: WODIS_OTP_COMMAND, else a code/seed delivered with the credentials. */
  async otp(creds?: Credentials): Promise<string | undefined> {
    if (this.cfg.otpCommand) {
      const out = (await runShell(this.cfg.otpCommand, 'WODIS_OTP_COMMAND', this.cfg.secretTimeoutMs)).trim();
      const code = out.match(/\b\d{6,8}\b/)?.[0];
      if (!code) throw new SecretSourceError('WODIS_OTP_COMMAND hat keinen 6- bis 8-stelligen Code ausgegeben.');
      return code;
    }
    if (creds?.totpSecret) return totp(creds.totpSecret);
    return creds?.otp;
  }
}
