// Seller toolkit server: serves the pages, signs members in by emailed link, syncs audits, and runs the admin view.
// Accounts switch on when it has a database (DATABASE_URL) and an email sender (RESEND_API_KEY + EMAIL_FROM).
// Without them the pages still work, saving in each browser only. On a local machine it uses a JSON file and
// shows the sign-in link on screen instead of emailing it.
import http from 'node:http';
import crypto from 'node:crypto';
import {readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const E = process.env;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(E.PORT) || 3000;
const ON_HOST = !!(E.RAILWAY_ENVIRONMENT_NAME || E.RAILWAY_ENVIRONMENT || E.NODE_ENV === 'production');
const norm = s => String(s || '').trim().toLowerCase();
const isEmail = s => /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z]{2,}$/i.test(s) && s.length <= 254;
const ADMINS = (E.ADMIN_EMAILS || '').split(/[,\s]+/).map(norm).filter(isEmail);
const AUTH_REQUIRED = /^(1|true|yes|on)$/i.test(E.AUTH_REQUIRED || '');
const PROGRAM_URL = /^https:\/\//.test(E.PROGRAM_URL || '') ? E.PROGRAM_URL : '';
const APP_NAME = (E.APP_NAME || 'Seller toolkit').slice(0, 60);
const TOKEN_MIN = 15, SESSION_DAYS = 30, MAX_AUDIT = 300_000, MAX_AUDITS = 1000;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rand = () => crypto.randomBytes(32).toString('base64url');

const SCHEMA = `
create table if not exists members(email text primary key, role text not null default 'student', active boolean not null default true, added timestamptz not null default now(), last_seen timestamptz);
create table if not exists login_tokens(hash text primary key, email text not null, expires timestamptz not null, used boolean not null default false);
create table if not exists sessions(hash text primary key, email text not null, expires timestamptz not null, created timestamptz not null default now());
create table if not exists audits(email text not null, id text not null, data jsonb not null, updated bigint not null, deleted boolean not null default false, primary key(email, id));`;

async function pgStore(url) {
  const {default: pg} = await import('pg');
  const pool = new pg.Pool({connectionString: url, max: 5});
  await pool.query(SCHEMA);
  const q = (t, v) => pool.query(t, v).then(r => r.rows);
  const one = async (t, v) => (await q(t, v))[0] || null;
  return {
    kind: 'postgres',
    getMember: e => one('select email, role, active from members where email=$1', [e]),
    listMembers: () => q(`select m.email, m.role, m.active, m.added, m.last_seen,
        count(a.id) filter (where not a.deleted)::int as audits, max(a.updated) filter (where not a.deleted) as last_audit
      from members m left join audits a on a.email = m.email group by m.email order by m.active desc, m.role, m.email`)
      .then(rs => rs.map(r => ({...r, last_audit: r.last_audit == null ? null : Number(r.last_audit)}))),
    addMember: (e, role) => q(`insert into members(email, role, active) values($1, $2, true)
      on conflict(email) do update set active = true, role = excluded.role`, [e, role]),
    updateMember: (e, active, role) => q('update members set active = coalesce($2, active), role = coalesce($3, role) where email = $1', [e, active, role]),
    touch: e => q('update members set last_seen = now() where email = $1', [e]),
    addToken: (h, e) => q(`insert into login_tokens(hash, email, expires) values($1, $2, now() + interval '${TOKEN_MIN} minutes')`, [h, e]),
    useToken: async h => (await one('update login_tokens set used = true where hash = $1 and not used and expires > now() returning email', [h]))?.email || null,
    addSession: (h, e) => q(`insert into sessions(hash, email, expires) values($1, $2, now() + interval '${SESSION_DAYS} days')`, [h, e]),
    getSession: async h => (await one('select email from sessions where hash = $1 and expires > now()', [h]))?.email || null,
    dropSession: h => q('delete from sessions where hash = $1', [h]),
    dropSessionsFor: e => q('delete from sessions where email = $1', [e]),
    listAudits: e => q('select id, data, updated, deleted from audits where email = $1', [e])
      .then(rs => rs.map(r => ({...r, updated: Number(r.updated)}))),
    countAudits: async e => (await one('select count(*)::int as n from audits where email = $1 and not deleted', [e])).n,
    putAudit: async (e, id, data, updated) => !!(await one(`insert into audits(email, id, data, updated, deleted) values($1, $2, $3, $4, false)
      on conflict(email, id) do update set data = excluded.data, updated = excluded.updated, deleted = false
      where audits.updated < excluded.updated returning id`, [e, id, data, updated])),
    deleteAudit: (e, id, updated) => q(`insert into audits(email, id, data, updated, deleted) values($1, $2, '{}', $3, true)
      on conflict(email, id) do update set data = '{}', deleted = true, updated = excluded.updated where audits.updated < excluded.updated`, [e, id, updated]),
    cleanup: () => q('delete from login_tokens where expires < now(); ').then(() => q('delete from sessions where expires < now()')),
  };
}

// Local development only: one JSON file. Not used on a host.
function fileStore(file) {
  const d = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {members: {}, tokens: {}, sessions: {}, audits: {}};
  const save = () => { mkdirSync(path.dirname(file), {recursive: true}); writeFileSync(file, JSON.stringify(d, null, 1)) };
  const now = () => Date.now(), iso = () => new Date().toISOString();
  const box = e => d.audits[e] || (d.audits[e] = {});
  return {
    kind: 'file',
    getMember: async e => d.members[e] ? {email: e, ...d.members[e]} : null,
    listMembers: async () => Object.entries(d.members).map(([email, m]) => {
      const as = Object.values(box(email)).filter(a => !a.deleted);
      return {email, ...m, audits: as.length, last_audit: as.length ? Math.max(...as.map(a => a.updated)) : null};
    }).sort((a, b) => (b.active - a.active) || a.role.localeCompare(b.role) || a.email.localeCompare(b.email)),
    addMember: async (e, role) => { d.members[e] = {added: iso(), last_seen: null, ...d.members[e], role, active: true}; save() },
    updateMember: async (e, active, role) => { const m = d.members[e]; if (!m) return; if (active != null) m.active = active; if (role) m.role = role; save() },
    touch: async e => { if (d.members[e]) { d.members[e].last_seen = iso(); save() } },
    addToken: async (h, e) => { d.tokens[h] = {email: e, expires: now() + TOKEN_MIN * 60e3, used: false}; save() },
    useToken: async h => { const t = d.tokens[h]; if (!t || t.used || t.expires < now()) return null; t.used = true; save(); return t.email },
    addSession: async (h, e) => { d.sessions[h] = {email: e, expires: now() + SESSION_DAYS * 864e5}; save() },
    getSession: async h => { const s = d.sessions[h]; return s && s.expires > now() ? s.email : null },
    dropSession: async h => { delete d.sessions[h]; save() },
    dropSessionsFor: async e => { for (const [h, s] of Object.entries(d.sessions)) if (s.email === e) delete d.sessions[h]; save() },
    listAudits: async e => Object.entries(box(e)).map(([id, a]) => ({id, ...a})),
    countAudits: async e => Object.values(box(e)).filter(a => !a.deleted).length,
    putAudit: async (e, id, data, updated) => { const a = box(e)[id]; if (a && a.updated >= updated) return false; box(e)[id] = {data, updated, deleted: false}; save(); return true },
    deleteAudit: async (e, id, updated) => { const a = box(e)[id]; if (a && a.updated >= updated) return; box(e)[id] = {data: {}, updated, deleted: true}; save() },
    cleanup: async () => { for (const [h, t] of Object.entries(d.tokens)) if (t.expires < now()) delete d.tokens[h]; for (const [h, s] of Object.entries(d.sessions)) if (s.expires < now()) delete d.sessions[h]; save() },
  };
}

async function resendMail(to, link) {
  const text = `Here is your sign-in link for ${APP_NAME}:\n\n${link}\n\nIt works once, for ${TOKEN_MIN} minutes. If you didn't ask for it, ignore this email.`;
  const html = `<p>Here is your sign-in link for ${APP_NAME}.</p><p><a href="${link}" style="display:inline-block;padding:12px 18px;background:#b02bd6;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Sign in</a></p><p style="color:#555">It works once, for ${TOKEN_MIN} minutes. If you didn't ask for it, ignore this email.</p>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {authorization: `Bearer ${E.RESEND_API_KEY}`, 'content-type': 'application/json'},
    body: JSON.stringify({from: E.EMAIL_FROM, to: [to], subject: `Your ${APP_NAME} sign-in link`, text, html}),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return {};
}
const devMail = async (to, link) => (console.log(`[dev] sign-in link for ${to}: ${link}`), {devLink: link});

let db = null, mail = null, off = '';
if (E.DATABASE_URL) db = await pgStore(E.DATABASE_URL);
else if (!ON_HOST) db = fileStore(path.join(ROOT, E.DATA_FILE || 'data/dev-db.json'));
else off = 'DATABASE_URL is not set';
if (E.RESEND_API_KEY && E.EMAIL_FROM) mail = resendMail;
else if (!ON_HOST) mail = devMail;
else off ||= 'RESEND_API_KEY and EMAIL_FROM are not set';
const ACCOUNTS = !!(db && mail);
if (ACCOUNTS) { for (const e of ADMINS) await db.addMember(e, 'admin'); setInterval(() => db.cleanup().catch(() => {}), 36e5) }
console.log(ACCOUNTS ? `Accounts on (${db.kind}${mail === devMail ? ', links shown on screen' : ', email via Resend'}). Admins from ADMIN_EMAILS: ${ADMINS.length}.`
  : `Accounts off: ${off}. Pages save in each browser only.`);
if (AUTH_REQUIRED && !ACCOUNTS) console.log('AUTH_REQUIRED is set but accounts are off, so every page asks visitors to sign in and sign-in is unavailable.');
const BASE = (E.PUBLIC_URL || (E.RAILWAY_PUBLIC_DOMAIN ? `https://${E.RAILWAY_PUBLIC_DOMAIN}` : '')).replace(/\/+$/, '');

// ---------- small helpers ----------
const PAGES = {'/': 'index.html', '/index.html': 'index.html', '/present': 'present.html', '/present.html': 'present.html',
  '/cards': 'cards.html', '/cards.html': 'cards.html', '/signin': 'signin.html', '/signin.html': 'signin.html',
  '/verify': 'verify.html', '/verify.html': 'verify.html', '/admin': 'admin.html', '/admin.html': 'admin.html',
  '/patterns.js': 'patterns.js', '/store.js': 'store.js'};
const MEMBERS_ONLY = new Set(['index.html', 'present.html', 'cards.html', 'patterns.js']);
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8'};
const cache = {};
const file = f => (ON_HOST && cache[f]) || (cache[f] = readFileSync(path.join(ROOT, f)));

function send(res, code, body, type = 'application/json; charset=utf-8', head = {}) {
  res.writeHead(code, {'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', ...head});
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const json = (res, code, obj, head) => send(res, code, obj, undefined, head);
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const secure = req => req.headers['x-forwarded-proto'] === 'https' || ON_HOST;
const cookie = (req, v, age) => `hz_s=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure(req) ? '; Secure' : ''}`;
function sameOrigin(req) {
  const o = req.headers.origin;
  try { return !!o && new URL(o).host === (req.headers['x-forwarded-host'] || req.headers.host) } catch (e) { return false }
}
function body(req, limit = MAX_AUDIT + 10_000) {
  return new Promise((ok, no) => {
    let n = 0; const parts = [];
    req.on('data', c => { n += c.length; if (n > limit) { no(Object.assign(new Error('too big'), {code: 413})); req.destroy() } else parts.push(c) });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')) } catch (e) { no(Object.assign(e, {code: 400})) } });
    req.on('error', no);
  });
}
const hits = new Map();
function limited(k, max, ms) {
  const t = Date.now(), arr = (hits.get(k) || []).filter(x => t - x < ms);
  arr.push(t); hits.set(k, arr);
  if (hits.size > 5000) for (const [kk, v] of hits) if (!v.some(x => t - x < ms)) hits.delete(kk);
  return arr.length > max;
}
const ip = req => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
function safeNext(n) {
  try { const u = new URL(String(n || '/'), 'http://h'); return u.origin === 'http://h' && PAGES[u.pathname] && !/signin|verify/.test(u.pathname) ? u.pathname + u.search : '/' } catch (e) { return '/' }
}
const roleOf = m => ADMINS.includes(m.email) ? 'admin' : m.role === 'admin' ? 'admin' : 'student';
const seen = new Map();
async function who(req) {
  if (!ACCOUNTS) return null;
  const t = cookies(req).hz_s; if (!t || t.length > 100) return null;
  const email = await db.getSession(sha(t)); if (!email) return null;
  const m = await db.getMember(email);
  if (!(m && m.active) && !ADMINS.includes(email)) return null;
  if (Date.now() - (seen.get(email) || 0) > 6e5) { seen.set(email, Date.now()); db.touch(email).catch(() => {}) }
  return {email, role: roleOf(m || {email, role: 'admin'})};
}

// ---------- API ----------
async function api(req, res, u) {
  const p = u.pathname, m = req.method;
  if (m !== 'GET' && !sameOrigin(req)) return json(res, 403, {error: 'origin'});
  const config = {accounts: ACCOUNTS, authRequired: AUTH_REQUIRED, programUrl: PROGRAM_URL, appName: APP_NAME};

  if (p === '/api/me' && m === 'GET') return json(res, 200, {user: await who(req), config});

  if (p === '/api/auth/start' && m === 'POST') {
    if (!ACCOUNTS) return json(res, 200, {status: 'off', config});
    const b = await body(req, 4000), email = norm(b.email);
    if (!isEmail(email)) return json(res, 400, {status: 'bad_email'});
    if (limited('ip:' + ip(req), 30, 9e5) || limited('em:' + email, 5, 9e5)) return json(res, 429, {status: 'slow'});
    const mem = await db.getMember(email);
    if (!(mem && mem.active) && !ADMINS.includes(email)) return json(res, 200, {status: 'not_member', programUrl: PROGRAM_URL});
    const t = rand(); await db.addToken(sha(t), email);
    const base = BASE || (ON_HOST ? '' : `http://${req.headers.host}`);
    if (!base) return json(res, 500, {status: 'mail_failed'});
    const next = safeNext(b.next);
    const link = `${base}/verify?t=${t}${next !== '/' ? '&next=' + encodeURIComponent(next) : ''}`;
    try { const r = await mail(email, link); return json(res, 200, {status: 'sent', ...r}) }
    catch (e) { console.error(e.message); return json(res, 502, {status: 'mail_failed'}) }
  }

  if (p === '/api/auth/verify' && m === 'POST') {
    if (!ACCOUNTS) return json(res, 200, {status: 'off'});
    if (limited('vf:' + ip(req), 60, 9e5)) return json(res, 429, {status: 'slow'});
    const b = await body(req, 2000), t = String(b.t || '');
    const email = t && t.length < 100 ? await db.useToken(sha(t)) : null;
    if (!email) return json(res, 400, {status: 'expired'});
    const mem = await db.getMember(email);
    if (!(mem && mem.active) && !ADMINS.includes(email)) return json(res, 403, {status: 'not_member', programUrl: PROGRAM_URL});
    const s = rand(); await db.addSession(sha(s), email); await db.touch(email);
    return json(res, 200, {status: 'ok', next: safeNext(b.next)}, {'set-cookie': cookie(req, s, SESSION_DAYS * 86400)});
  }

  if (p === '/api/auth/logout' && m === 'POST') {
    const t = cookies(req).hz_s; if (t && ACCOUNTS) await db.dropSession(sha(t));
    return json(res, 200, {ok: true}, {'set-cookie': cookie(req, '', 0)});
  }

  const me = await who(req);
  if (!me) return json(res, 401, {error: 'signin'});

  if (p === '/api/audits' && m === 'GET') return json(res, 200, await db.listAudits(me.email));
  const am = p.match(/^\/api\/audits\/([A-Za-z0-9-]{4,40})$/);
  if (am && m === 'PUT') {
    const b = await body(req), updated = Number(b.updated), data = b.data;
    if (!Number.isFinite(updated) || updated <= 0 || !data || typeof data !== 'object' || Array.isArray(data)) return json(res, 400, {error: 'shape'});
    if ((await db.countAudits(me.email)) >= MAX_AUDITS) return json(res, 413, {error: 'too many audits'});
    data.id = am[1];
    const saved = await db.putAudit(me.email, am[1], data, Math.round(updated));
    return json(res, 200, {ok: true, saved});
  }
  if (am && m === 'DELETE') {
    const b = await body(req, 2000); await db.deleteAudit(me.email, am[1], Math.round(Number(b.updated)) || Date.now());
    return json(res, 200, {ok: true});
  }

  if (p.startsWith('/api/admin/')) {
    if (me.role !== 'admin') return json(res, 403, {error: 'admins only'});
    if (p === '/api/admin/members' && m === 'GET') {
      const rows = await db.listMembers();
      return json(res, 200, rows.map(r => ({...r, role: roleOf(r), fixed: ADMINS.includes(r.email)})));
    }
    if (p === '/api/admin/members' && m === 'POST') {
      const b = await body(req, 100_000), role = b.role === 'admin' ? 'admin' : 'student';
      const list = [...new Set(String(b.emails || '').split(/[\s,;]+/).map(norm).filter(Boolean))];
      const good = list.filter(isEmail).slice(0, 500), bad = list.filter(e => !isEmail(e));
      for (const e of good) await db.addMember(e, role);
      return json(res, 200, {added: good.length, bad});
    }
    if (p === '/api/admin/member' && m === 'POST') {
      const b = await body(req, 2000), email = norm(b.email);
      if (!isEmail(email)) return json(res, 400, {error: 'email'});
      if ((email === me.email || ADMINS.includes(email)) && (b.active === false || b.role === 'student'))
        return json(res, 400, {error: ADMINS.includes(email) ? 'This admin is set in ADMIN_EMAILS on the server.' : "You can't remove your own admin access."});
      await db.updateMember(email, typeof b.active === 'boolean' ? b.active : null, ['admin', 'student'].includes(b.role) ? b.role : null);
      if (b.active === false) await db.dropSessionsFor(email);
      return json(res, 200, {ok: true});
    }
    if (p === '/api/admin/audits' && m === 'GET') {
      const email = norm(u.searchParams.get('email'));
      if (!isEmail(email)) return json(res, 400, {error: 'email'});
      return json(res, 200, (await db.listAudits(email)).filter(a => !a.deleted).sort((a, b) => b.updated - a.updated));
    }
  }
  return json(res, 404, {error: 'not found'});
}

// ---------- pages ----------
async function page(req, res, u) {
  const f = PAGES[u.pathname];
  if (!f || !['GET', 'HEAD'].includes(req.method)) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  const gated = f === 'admin.html' || (AUTH_REQUIRED && MEMBERS_ONLY.has(f));
  if (gated) {
    const me = await who(req);
    if (!me) {
      if (f.endsWith('.js')) return send(res, 401, '// sign in first', TYPES['.js']);
      return send(res, 302, '', 'text/plain', {location: '/signin?next=' + encodeURIComponent(u.pathname + u.search)});
    }
    if (f === 'admin.html' && me.role !== 'admin')
      return send(res, 403, '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admins only</title><body style="font:18px/1.5 system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 20px"><h1>Admins only</h1><p>This page is for the coaching team.</p><p><a href="/">Back to the call companion</a></p>', TYPES['.html']);
  }
  const head = f === 'verify.html' ? {'referrer-policy': 'no-referrer'} : {};
  if (f.endsWith('.js')) head['cache-control'] = 'no-cache';
  send(res, 200, req.method === 'HEAD' ? '' : file(f), TYPES[path.extname(f)], head);
}

http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://h');
    if (u.pathname.startsWith('/api/')) await api(req, res, u); else await page(req, res, u);
  } catch (e) {
    if (!res.headersSent) json(res, e.code === 413 ? 413 : e.code === 400 ? 400 : 500, {error: e.code === 413 ? 'too big' : e.code === 400 ? 'bad request' : 'server error'});
    if (!e.code) console.error(e);
  }
}).listen(PORT, '0.0.0.0', () => console.log(`Seller toolkit on port ${PORT}`));
