import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.js';
import { parseCredentials, SecretSource, SecretSourceError, totp } from '../src/auth/secret-source.js';

// RFC 6238 appendix B: ASCII seed "12345678901234567890" (SHA1), 8 digits
const RFC_SEED_B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('totp: RFC 6238 test vectors (SHA1)', () => {
  const uri = (digits: number) => `otpauth://totp/x?secret=${RFC_SEED_B32}&digits=${digits}`;
  assert.equal(totp(uri(8), 59_000), '94287082');
  assert.equal(totp(uri(8), 1111111109_000), '07081804');
  assert.equal(totp(uri(8), 1234567890_000), '89005924');
  assert.equal(totp(uri(8), 20000000000_000), '65353130');
  assert.equal(totp(RFC_SEED_B32, 59_000), '287082'); // default 6 digits = last 6 of the 8-digit code
});

test('totp: tolerates lowercase, spaces and padding in the seed', () => {
  assert.equal(totp('gezd gnbv gy3t qojq gezd gnbv gy3t qojq==', 59_000), '287082');
});

test('totp: invalid seed is rejected', () => {
  assert.throws(() => totp('not base32 !!'), SecretSourceError);
});

test('parseCredentials: JSON with different key spellings', () => {
  const c = parseCredentials('{"username":"u@x.de","password":"p w","WODIS_SESSION_KEY":"k","totp":"otpauth://totp/a?secret=ABC"}');
  assert.deepEqual(c, { username: 'u@x.de', password: 'p w', sessionKey: 'k', totpSecret: 'otpauth://totp/a?secret=ABC' });
});

test('parseCredentials: dotenv lines, quotes, export, comments', () => {
  const c = parseCredentials('# comment\nexport WODIS_USERNAME=u\nWODIS_PASSWORD="a=b c"\nWODIS_DATABASE=\'X_PRD\'\nIGNORED=1\n');
  assert.deepEqual(c, { username: 'u', password: 'a=b c', database: 'X_PRD' });
});

test('parseCredentials: a bare number under "totp" is a code', () => {
  assert.deepEqual(parseCredentials('{"totp":"123456"}'), { otp: '123456' });
});

test('parseCredentials: broken JSON gives a message without the content', () => {
  assert.throws(() => parseCredentials('{"password":"secret"'), (e: Error) => e instanceof SecretSourceError && !e.message.includes('secret"'));
});

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(old)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
}

test('config: autoLogin is on with a source and can be switched off', () => {
  assert.equal(withEnv({ WODIS_CREDENTIALS_COMMAND: undefined, WODIS_BITWARDEN_ITEM: undefined }, loadConfig).autoLogin, false);
  assert.equal(withEnv({ WODIS_CREDENTIALS_COMMAND: 'true', WODIS_AUTO_LOGIN: undefined }, loadConfig).autoLogin, true);
  assert.equal(withEnv({ WODIS_CREDENTIALS_COMMAND: 'true', WODIS_AUTO_LOGIN: '0' }, loadConfig).autoLogin, false);
});

test('config: bw-master in WODIS_MCP_HOME is the default password file', () => {
  const home = mkdtempSync(join(tmpdir(), 'wodis-home-'));
  const vars = { WODIS_MCP_HOME: home, WODIS_BITWARDEN_PASSWORD_FILE: undefined };
  assert.equal(withEnv(vars, loadConfig).bitwardenPasswordFile, undefined);
  writeFileSync(join(home, 'bw-master'), 'x', { mode: 0o600 });
  assert.equal(withEnv(vars, loadConfig).bitwardenPasswordFile, join(home, 'bw-master'));
  assert.equal(withEnv({ ...vars, WODIS_BITWARDEN_PASSWORD_FILE: '/explicit' }, loadConfig).bitwardenPasswordFile, '/explicit');
});

test('SecretSource: credentials and OTP via commands', async () => {
  const cfg = withEnv(
    {
      WODIS_BITWARDEN_ITEM: undefined,
      WODIS_CREDENTIALS_COMMAND: `printf 'WODIS_USERNAME=u\\nWODIS_PASSWORD=p\\nWODIS_TOTP_SECRET=${RFC_SEED_B32}\\n'`,
      WODIS_OTP_COMMAND: 'echo "Code: 654321"',
    },
    loadConfig,
  );
  const src = new SecretSource(cfg);
  assert.equal(src.describe(), 'command');
  const c = await src.credentials();
  assert.equal(c.username, 'u');
  assert.equal(c.password, 'p');
  assert.equal(await src.otp(c), '654321'); // the OTP command wins over the seed
  assert.match((await new SecretSource({ ...cfg, otpCommand: undefined }).otp(c)) ?? '', /^\d{6}$/);
});

test('SecretSource: failing command reports exit code but no output', async () => {
  const cfg = withEnv({ WODIS_BITWARDEN_ITEM: undefined, WODIS_CREDENTIALS_COMMAND: 'echo topsecret; echo topsecret >&2; exit 3' }, loadConfig);
  await assert.rejects(new SecretSource(cfg).credentials(), (e: Error) => /Exit-Code 3/.test(e.message) && !e.message.includes('topsecret'));
});

test('SecretSource: missing bw binary gives a clear error', async () => {
  const cfg = withEnv(
    { WODIS_BITWARDEN_ITEM: 'wodis', WODIS_BITWARDEN_BIN: '/nonexistent/bw', BW_SESSION: 'x', WODIS_CREDENTIALS_COMMAND: undefined },
    loadConfig,
  );
  await assert.rejects(new SecretSource(cfg).credentials(), /nicht gefunden/);
});
