/**
 * Offline replay of the captured Keycloak login (global realm → customer realm → TOTP → "Auto Persist Tab ID"
 * → database selection → code exchange) against a stubbed network, including what happens when a TOTP code
 * is rejected or expires. No request leaves the machine.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KeycloakFlow, LoginError } from '../src/auth/keycloak.js';
import { SessionStore } from '../src/auth/session-store.js';
import { TokenManager } from '../src/auth/token-manager.js';
import { loadConfig } from '../src/config.js';

const A = 'https://auth.asw.aareon.com/realms';
const G = `${A}/global`;
const C = `${A}/1234567_FIRMA`;
const qs = '?session_code=SC&execution=E&client_id=X&tab_id=T11&client_data=CD';
const html = (title: string, body: string) => `<html><head><title>${title}</title></head><body>${body}</body></html>`;
const PAGES = {
  globalUser: html('Anmeldung bei global', `<form id="kc-form-login" action="${G}/login-actions/authenticate${qs}" method="post">
    <input name="username" type="text"><input name="rememberMe" type="checkbox"><input name="login" type="submit" value="Weiter"></form>`),
  custPw: html('Anmeldung bei 1234567_FIRMA', `<form id="kc-form-login" action="${C}/login-actions/authenticate${qs}" method="post">
    <input name="username" type="text"><input name="password" type="password"><input name="rememberMe" type="checkbox">
    <input type="hidden" name="credentialId" value=""><input name="login" type="submit" value="Anmelden"></form>`),
  otp: (err = '') => html('Anmeldung bei 1234567_FIRMA', `${err ? `<span id="input-error-otp-code">${err}</span>` : ''}
    <form id="kc-otp-login-form" action="${C}/login-actions/authenticate${qs}" method="post">
    <input name="otp" type="text"><input name="login" type="submit" value="Weiter"></form>`),
  autoPersist: html('Auto Persist Tab ID', `<form action="${G}/login-actions/post-broker-login${qs}" method="post"><input type="hidden" name="tab_id" value=""></form>`),
  selection: html('Anmeldung bei global', `<form id="kc-scope-selector-form" action="${G}/login-actions/post-broker-login${qs}" method="post">
    <select id="selectedValue" name="selectedValue"></select></form>
    <script>const selectOptions = "[&quot;yuneo_database:1234567_FIRMA_EDU&quot;,&quot;yuneo_database:1234567_FIRMA_PRD&quot;]";</script>`),
  expired: html('Anmeldung bei 1234567_FIRMA', '<div id="kc-error-message"><p class="instruction">Die Seite ist abgelaufen.</p></div>'),
};

type Behaviour = 'ok' | 'rerender' | 'restart-password' | 'expired-page';
interface Post {
  path: string;
  fields: Record<string, string>;
}

/** Stubbed Keycloak. `otpBehaviour` lists what happens on each OTP submission, in order. */
function makeFlow(otpBehaviour: Behaviour[]) {
  process.env.WODIS_DATABASE = '1234567_FIRMA_PRD';
  process.env.WODIS_IDP_HINT = '';
  process.env.WODIS_DEBUG = '';
  const cfg = loadConfig();
  const flow = new KeycloakFlow(cfg);
  const posts: Post[] = [];
  const resp = (status: number, opt: { location?: string; body?: string } = {}) =>
    new Response(opt.body ?? null, { status, headers: opt.location ? { location: opt.location } : {} });
  let otpN = 0;
  const fake = async (url: string, init?: { method: string; body: URLSearchParams }) => {
    const u = new URL(url);
    const p = u.pathname;
    if (init) posts.push({ path: p, fields: Object.fromEntries(init.body) });
    if (p === '/realms/global/protocol/openid-connect/auth') return resp(200, { body: PAGES.globalUser });
    if (p === '/realms/global/login-actions/authenticate') return resp(303, { location: `${G}/broker/1234567_FIRMA/login${qs}` });
    if (p === '/realms/global/broker/1234567_FIRMA/login') return resp(303, { location: `${C}/protocol/openid-connect/auth?client_id=GlobalRealm` });
    if (p === '/realms/1234567_FIRMA/protocol/openid-connect/auth') return resp(200, { body: PAGES.custPw });
    if (p === '/realms/1234567_FIRMA/login-actions/authenticate') {
      const f = Object.fromEntries(init!.body);
      if (!f.otp) return resp(200, { body: PAGES.otp() });
      const b = otpBehaviour[otpN++] ?? 'ok';
      if (b === 'rerender') return resp(200, { body: PAGES.otp('Ungültiger Authentifizierungscode.') });
      if (b === 'restart-password') return resp(200, { body: PAGES.custPw });
      if (b === 'expired-page') return resp(200, { body: PAGES.expired });
      return resp(302, { location: `${G}/broker/1234567_FIRMA/endpoint?code=c` });
    }
    if (p === '/realms/global/broker/1234567_FIRMA/endpoint') return resp(302, { location: `${G}/login-actions/post-broker-login?client_id=X` });
    if (p === '/realms/global/login-actions/post-broker-login' && !init) return resp(200, { body: PAGES.autoPersist });
    if (p === '/realms/global/login-actions/post-broker-login') {
      const f = Object.fromEntries(init.body);
      if ('tab_id' in f) return resp(200, { body: PAGES.selection });
      return resp(302, { location: `${G}/broker/after-post-broker-login?x=1` });
    }
    if (p === '/realms/global/broker/after-post-broker-login') {
      return resp(302, { location: `${cfg.redirectUri}#state=${(flow as unknown as { state: string }).state}&code=CODE` });
    }
    throw new Error(`unexpected ${init?.method ?? 'GET'} ${p}`);
  };
  (flow as unknown as { fetch: typeof fake }).fetch = fake;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: URLSearchParams }) => {
    posts.push({ path: new URL(url).pathname, fields: Object.fromEntries(init.body) });
    return new Response(JSON.stringify({ access_token: 'a.e30.c', expires_in: 43200, refresh_token: 'r', refresh_expires_in: 36000 }), { status: 200 });
  }) as typeof fetch;
  return { flow, posts, restore: () => (globalThis.fetch = realFetch) };
}

const pwPosts = (posts: Post[]) => posts.filter((p) => 'password' in p.fields).length;

test('login: happy path posts exactly the captured browser fields', async () => {
  const { flow, posts, restore } = makeFlow(['ok']);
  try {
    assert.equal((await flow.start({ username: 'u@example.test', password: 'pw' })).kind, 'need_otp');
    assert.equal((await flow.submitOtp('123456')).kind, 'done');
    const keys = posts.map((p) => `${p.path.replace('/realms/', '')} ${Object.keys(p.fields).sort().join(',')}`);
    assert.deepEqual(keys, [
      'global/login-actions/authenticate rememberMe,username',
      '1234567_FIRMA/login-actions/authenticate credentialId,password,rememberMe,username',
      '1234567_FIRMA/login-actions/authenticate login,otp',
      'global/login-actions/post-broker-login tab_id',
      'global/login-actions/post-broker-login search_terms,selectedValue',
      'global/protocol/openid-connect/token client_id,code,code_verifier,grant_type,redirect_uri',
    ]);
  } finally {
    restore();
  }
});

test('login: rejected code keeps the code page, next (current) code succeeds', async () => {
  const { flow, posts, restore } = makeFlow(['rerender', 'ok']);
  try {
    await flow.start({ username: 'u@example.test', password: 'pw' });
    const r = await flow.submitOtp('111111');
    assert.equal(r.kind, 'need_otp');
    assert.match(r.kind === 'need_otp' ? r.message ?? '' : '', /aktuellen Code/);
    assert.equal((await flow.submitOtp('222222')).kind, 'done');
    assert.equal(pwPosts(posts), 1, 'password posted only once');
  } finally {
    restore();
  }
});

test('login: Keycloak restarts at the password page after an expired code → resumed automatically', async () => {
  const { flow, posts, restore } = makeFlow(['restart-password', 'ok']);
  try {
    await flow.start({ username: 'u@example.test', password: 'pw' });
    const r = await flow.submitOtp('111111');
    assert.equal(r.kind, 'need_otp', 'back on the code page instead of "password not accepted"');
    assert.match(r.kind === 'need_otp' ? r.message ?? '' : '', /aktuell angezeigten Code/);
    assert.equal((await flow.submitOtp('222222')).kind, 'done');
    assert.equal(pwPosts(posts), 2, 'password re-posted once by the server');
  } finally {
    restore();
  }
});

test('login: "page expired" error after the code → fresh authorize request, back to the code page', async () => {
  const { flow, posts, restore } = makeFlow(['expired-page', 'ok']);
  try {
    await flow.start({ username: 'u@example.test', password: 'pw' });
    const r = await flow.submitOtp('111111');
    assert.equal(r.kind, 'need_otp');
    assert.match(r.kind === 'need_otp' ? r.message ?? '' : '', /Seite ist abgelaufen/);
    assert.equal((await flow.submitOtp('222222')).kind, 'done');
    assert.equal(posts.filter((p) => p.path === '/realms/global/login-actions/authenticate').length, 2, 'username step repeated');
  } finally {
    restore();
  }
});

test('login: endless restarts are capped (no loop, clear error)', async () => {
  const { flow, restore } = makeFlow(['restart-password', 'restart-password', 'restart-password', 'restart-password']);
  try {
    await flow.start({ username: 'u@example.test', password: 'pw' });
    assert.equal((await flow.submitOtp('111111')).kind, 'need_otp');
    assert.equal((await flow.submitOtp('222222')).kind, 'need_otp');
    await assert.rejects(flow.submitOtp('333333'), LoginError);
  } finally {
    restore();
  }
});

test('token manager: a mistyped code (5 digits) keeps the pending login', async () => {
  const { flow, restore } = makeFlow(['ok']);
  try {
    const home = mkdtempSync(join(tmpdir(), 'wodis-test-'));
    process.env.WODIS_MCP_HOME = home;
    const tm = new TokenManager(loadConfig(), new SessionStore(home));
    await tm.init();
    await flow.start({ username: 'u@example.test', password: 'pw' });
    (tm as unknown as { flow: KeycloakFlow }).flow = flow; // inject the stubbed flow
    await assert.rejects(tm.submitOtp('12345'), /6–8 Ziffern/);
    assert.equal(tm.status().pendingLogin, 'otp', 'still waiting for a code');
    const ok = await tm.submitOtp('123456');
    assert.equal(ok.status, 'ok');
  } finally {
    restore();
  }
});
