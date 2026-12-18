// Audit storage shared by the companion and the presentation.
// Signed out (or on a host with no server, such as Go High Level): audits stay in this browser.
// Signed in: audits are kept in this browser and synced to the member's account, so they open on any device.
(function () {
  const ANON = 'hz-call-companion-v1', CUR = 'hz-present-current';
  let me = null, cfg = {accounts: false, authRequired: false, programUrl: ''}, key = ANON;
  const timers = {}, subs = [];
  let state = 'local', dirty = new Set();

  const read = k => { try { return JSON.parse(localStorage.getItem(k) || '{}') || {} } catch (e) { return {} } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch (e) { return false } };
  const emit = (s, extra) => { state = s; for (const f of subs) f(s, extra) };

  async function api(path, opt = {}) {
    const r = await fetch(path, {credentials: 'same-origin', ...opt, headers: {'content-type': 'application/json', ...(opt.headers || {})}});
    if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), {status: r.status});
    return r.status === 204 ? null : r.json();
  }

  async function init() {
    try {
      const r = await fetch('/api/me', {credentials: 'same-origin', cache: 'no-store'});
      if (r.ok && (r.headers.get('content-type') || '').includes('json')) { const j = await r.json(); cfg = {...cfg, ...(j.config || {})}; me = j.user || null }
    } catch (e) { /* no server: this browser only */ }
    if (cfg.authRequired && !me) {
      location.href = '/signin?next=' + encodeURIComponent(location.pathname + location.search);
      return new Promise(() => {});
    }
    if (me) {
      key = 'hz-audits:' + me.email;
      await migrate();
      await sync();
      addEventListener('online', flush);
      setInterval(() => { if (dirty.size) flush() }, 30000);
    } else emit('local');
    addEventListener('storage', e => { if (e.key === key) emit(state, {external: true}) });
    return {me, cfg};
  }

  // First sign-in on a device: audits made while signed out move into the account.
  async function migrate() {
    const anon = read(ANON), ids = Object.keys(anon);
    if (!ids.length) return;
    const mine = read(key);
    for (const id of ids) if (!mine[id] || (anon[id].updated || 0) > (mine[id].updated || 0)) mine[id] = anon[id];
    write(key, mine);
    try { localStorage.removeItem(ANON) } catch (e) {}
    for (const id of ids) dirty.add(id);
    emit('saving', {moved: ids.length});
  }

  async function sync() {
    let rows;
    try { rows = await api('/api/audits') } catch (e) { emit(e.status === 401 ? 'signedout' : 'offline'); return }
    const mine = read(key), server = {};
    for (const r of rows) {
      server[r.id] = r;
      const l = mine[r.id];
      if (r.deleted) { if (l && (l.updated || 0) <= r.updated) delete mine[r.id] }
      else if (!l || r.updated > (l.updated || 0)) mine[r.id] = r.data;
    }
    for (const [id, a] of Object.entries(mine)) if (!server[id] || (a.updated || 0) > server[id].updated) dirty.add(id);
    write(key, mine);
    if (dirty.size) await flush(); else emit('synced');
  }

  async function flush() {
    if (!me) return;
    emit('saving');
    const mine = read(key);
    for (const id of [...dirty]) {
      const a = mine[id];
      try {
        if (a) await api('/api/audits/' + encodeURIComponent(id), {method: 'PUT', body: JSON.stringify({updated: a.updated || Date.now(), data: a})});
        dirty.delete(id);
      } catch (e) {
        if (e.status === 401) return emit('signedout');
        if (e.status === 413 || e.status === 400) { dirty.delete(id); return emit('rejected') }
        return emit('offline');
      }
    }
    emit('synced');
  }

  const HZStore = {
    init,
    get me() { return me }, get config() { return cfg }, get state() { return state },
    on(f) { subs.push(f) },
    all() { return read(key) },
    get(id) { return read(key)[id] || null },
    list() { return Object.values(read(key)).sort((a, b) => (b.updated || 0) - (a.updated || 0)) },
    current() { try { return localStorage.getItem(CUR) } catch (e) { return null } },
    setCurrent(id) { try { localStorage.setItem(CUR, id) } catch (e) {} },
    // Saves one audit. Other audits on the device are re-read first, so two open tabs don't overwrite each other.
    put(a) {
      const mine = read(key); mine[a.id] = a;
      const ok = write(key, mine);
      this.setCurrent(a.id);
      if (!me) { emit(ok ? 'local' : 'full'); return }
      dirty.add(a.id);
      clearTimeout(timers.put); timers.put = setTimeout(flush, 800);
      emit('pending');
    },
    async remove(id) {
      const mine = read(key); delete mine[id]; write(key, mine); dirty.delete(id);
      if (me) { try { await api('/api/audits/' + encodeURIComponent(id), {method: 'DELETE', body: JSON.stringify({updated: Date.now()})}) } catch (e) { emit('offline') } }
    },
    async signOut() {
      if (dirty.size) await flush();
      try { await api('/api/auth/logout', {method: 'POST', body: '{}'}) } catch (e) {}
      // Remove this member's copies from a possibly shared computer. They stay in the account.
      try { localStorage.removeItem(key); localStorage.removeItem(CUR) } catch (e) {}
      location.href = '/signin';
    }
  };
  window.HZStore = HZStore;
})();
