import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { lockOwnerAlive, releaseHeldLocksSync, withFileLock } from '../src/auth/file-lock.js';

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'wodis-lock-'));
  return { dir, lock: join(dir, 'session.lock') };
};

/** PID of a process that has certainly exited. */
function deadPid(): number {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']);
  return Number(r.stdout.toString());
}

const quick = { waitMs: 400, pollMs: 20 };

test('lockOwnerAlive: own pid, dead pid, other host, old format', () => {
  assert.equal(lockOwnerAlive(`${process.pid}@${hostname()}`), true);
  assert.equal(lockOwnerAlive(`${deadPid()}@${hostname()}`), false);
  assert.equal(lockOwnerAlive(`${process.pid}@some-other-host`), undefined);
  assert.equal(lockOwnerAlive('12345'), undefined);
});

test('lock of a dead process on this host is taken over immediately', async () => {
  const { dir, lock } = fresh();
  writeFileSync(lock, `${deadPid()}@${hostname()}`);
  const t0 = Date.now();
  assert.equal(await withFileLock(dir, lock, async () => 'ran', quick), 'ran');
  assert.ok(Date.now() - t0 < 300, 'should not wait for the stale timeout');
  assert.equal(existsSync(lock), false, 'released afterwards');
});

test('lock of a live process is respected until the wait times out', async () => {
  const { dir, lock } = fresh();
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)']);
  try {
    writeFileSync(lock, `${child.pid}@${hostname()}`);
    await assert.rejects(withFileLock(dir, lock, async () => 'ran', quick), /blockiert/);
    assert.equal(readFileSync(lock, 'utf8'), `${child.pid}@${hostname()}`, 'foreign lock untouched');
  } finally {
    child.kill('SIGKILL');
  }
});

test('lock from another host / old format: fresh is respected, old is stale', async () => {
  for (const content of ['4242@other-host', '4242']) {
    const { dir, lock } = fresh();
    writeFileSync(lock, content);
    await assert.rejects(withFileLock(dir, lock, async () => 'ran', { ...quick, staleMs: 60_000 }), /blockiert/);
    const old = (Date.now() - 120_000) / 1000;
    utimesSync(lock, old, old);
    assert.equal(await withFileLock(dir, lock, async () => 'ran', { ...quick, staleMs: 60_000 }), 'ran');
  }
});

test('lock is written as pid@host and released even if fn throws', async () => {
  const { dir, lock } = fresh();
  await assert.rejects(
    withFileLock(dir, lock, async () => {
      assert.equal(readFileSync(lock, 'utf8'), `${process.pid}@${hostname()}`);
      throw new Error('boom');
    }),
    /boom/,
  );
  assert.equal(existsSync(lock), false);
});

test('releaseHeldLocksSync drops locks held by this process (signal handler path)', async () => {
  const { dir, lock } = fresh();
  let release!: () => void;
  const running = withFileLock(dir, lock, () => new Promise<void>((r) => (release = r)));
  while (!existsSync(lock)) await new Promise((r) => setTimeout(r, 5));
  releaseHeldLocksSync();
  assert.equal(existsSync(lock), false);
  release();
  await running;
});

test('SIGKILLed lock holder (MCP client killing a probe process) does not block the next process', async () => {
  const { dir, lock } = fresh();
  const holder = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      '-e',
      `import('${join(process.cwd(), 'src/auth/file-lock.ts').replace(/\\/g, '/')}').then(m => m.withFileLock(${JSON.stringify(dir)}, ${JSON.stringify(lock)}, () => { console.log('locked'); return new Promise(() => {}); }))`,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  await new Promise<void>((resolve, reject) => {
    holder.stdout!.on('data', (d) => String(d).includes('locked') && resolve());
    holder.on('exit', () => reject(new Error('holder exited early')));
  });
  holder.kill('SIGKILL');
  await new Promise((r) => holder.once('exit', r));
  assert.ok(existsSync(lock), 'SIGKILL leaves the lock file behind');
  const t0 = Date.now();
  assert.equal(await withFileLock(dir, lock, async () => 'ran', quick), 'ran');
  assert.ok(Date.now() - t0 < 300, `took ${Date.now() - t0} ms`);
});
