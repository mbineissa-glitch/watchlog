/* Kashta Pro Max. No framework, no build step: content.js holds the data, this file draws it. */
(() => {
  'use strict';

  const K = window.KPM, C = K.config;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const params = new URLSearchParams(location.search);
  const DEMO = params.has('demo');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } }
  };

  const SLOTS = K.days.flatMap(d => d.parts.map(p => ({ id: `${d.id}-${p}`, day: d, part: p, w: d.w })));
  const SLOT_IX = Object.fromEntries(SLOTS.map((s, i) => [s.id, i]));
  const MEMBER = Object.fromEntries(K.members.map(m => [m.id, m]));

  const S = {
    lang: ['en', 'ar', 'kw'].includes(params.get('lang')) ? params.get('lang') : (store.get('kpm-lang') || 'en'),
    me: MEMBER[store.get('kpm-me')] ? store.get('kpm-me') : null,
    responses: new Map(),
    state: { costs: [] },
    weather: null,
    online: 0,
    weekend: 1,
    weekendPicked: false,
    pin: null,
    draft: null,
    loaded: false
  };

  /* ---------- Language ---------- */
  function t(key, vars) {
    const d = K.i18n;
    let s = d[S.lang] && d[S.lang][key];
    if (s == null && S.lang === 'kw') s = d.ar[key];
    if (s == null) s = d.en[key] ?? key;
    return vars ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '') : s;
  }
  const L = o => (o ? (o[S.lang] ?? (S.lang === 'kw' ? o.ar : null) ?? o.en) : '');
  const rtl = () => S.lang !== 'en';
  const locale = () => (S.lang === 'en' ? 'en-GB' : 'ar-KW-u-nu-latn');

  /* ---------- Dates ---------- */
  const dateOf = iso => new Date(iso + 'T12:00:00+03:00');
  const fmt = (iso, opts) => new Intl.DateTimeFormat(locale(), { timeZone: C.TZ, ...opts }).format(dateOf(iso));
  const weekday = iso => fmt(iso, { weekday: 'long' });
  const dayMonth = iso => fmt(iso, { day: 'numeric', month: 'short' });
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: C.TZ }).format(new Date());
  const daysUntil = iso => Math.round((dateOf(iso) - dateOf(todayIso())) / 864e5);

  /* ---------- Small pieces ---------- */
  function avatar(m, cls = 'av') {
    const name = esc(L(m.first));
    return m.face
      ? `<img class="${cls}" src="${m.face}" alt="${name}" title="${name}" loading="lazy">`
      : `<span class="${cls} av-mono" role="img" aria-label="${name}" title="${name}">${esc(L(m.first).slice(0, 1))}</span>`;
  }
  const stack = ids => (ids.length ? `<span class="stack">${ids.map(id => avatar(MEMBER[id])).join('')}</span>` : '');
  const check = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const cross = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const lock = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 9V7A5 5 0 0 0 7 7v2a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-7a3 3 0 0 0-3-3ZM9 7a3 3 0 0 1 6 0v2H9Z"/></svg>';
  const kd = n => n.toLocaleString('en', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

  let toastTimer;
  function toast(msg, bad) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.toggle('is-bad', !!bad);
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-on'), bad ? 3600 : 1500);
  }

  /* ---------- Reading the answers ---------- */
  const answerOf = id => S.responses.get(id);
  const hasAnswered = id => { const r = answerOf(id); return !!r && (r.is_out || (r.slots || []).length > 0); };

  function tally() {
    const by = {};
    SLOTS.forEach(s => (by[s.id] = []));
    K.members.forEach(m => {
      const r = answerOf(m.id);
      if (!r || r.is_out) return;
      (r.slots || []).forEach(id => by[id] && by[id].push(m.id));
    });
    return by;
  }

  // The plan: the organizer's lock if there is one, otherwise the busiest slot,
  // stretched over neighbouring slots that at least 60% of that crowd can also make (four slots at most).
  function computePlan(by = tally()) {
    const st = S.state || {};
    let a, b, locked = false;
    if (st.lock_start && SLOT_IX[st.lock_start] != null) {
      a = SLOT_IX[st.lock_start];
      b = SLOT_IX[st.lock_end] ?? a;
      if (b < a) [a, b] = [b, a];
      locked = true;
    } else {
      let max = 0, best = -1;
      SLOTS.forEach((s, i) => { const n = by[s.id].length; if (n > max) { max = n; best = i; } });
      if (best < 0) return null;
      const need = Math.max(1, Math.ceil(max * 0.6));
      const w = SLOTS[best].w;
      const ok = i => i >= 0 && i < SLOTS.length && SLOTS[i].w === w && by[SLOTS[i].id].length >= need;
      a = b = best;
      while (b - a < 3) {
        const left = ok(a - 1) ? by[SLOTS[a - 1].id].length : -1;
        const right = ok(b + 1) ? by[SLOTS[b + 1].id].length : -1;
        if (left < 0 && right < 0) break;
        if (right >= left) b++; else a--;
      }
    }
    const slots = SLOTS.slice(a, b + 1);
    const going = K.members.map(m => m.id).filter(id => slots.some(s => by[s.id].includes(id)));
    const meals = mealsFor(slots);
    return {
      slots, going, meals, locked,
      kind: slots.some(s => s.part === 'night') ? 'overnight' : 'day',
      first: slots[0], last: slots[slots.length - 1]
    };
  }

  function mealsFor(slots) {
    const meals = [];
    slots.forEach((s, i) => {
      if (s.part === 'am') meals.push('breakfast');
      if (s.part === 'pm') meals.push('lunch');
      if (s.part === 'eve') meals.push('dinner');
      if (s.part === 'night') { meals.push('snacks'); if (i === slots.length - 1) meals.push('breakfast'); }
    });
    return meals;
  }

  function foodVotes() {
    const by = {};
    K.foods.forEach(f => (by[f.id] = []));
    K.members.forEach(m => { const r = answerOf(m.id); if (r && !r.is_out && r.food && by[r.food]) by[r.food].push(m.id); });
    return by;
  }
  function foodWinner(by = foodVotes()) {
    if (S.state.food_lock) return S.state.food_lock;
    let best = null, max = 0;
    K.foods.forEach(f => { if (by[f.id].length > max) { max = by[f.id].length; best = f.id; } });
    return best;
  }

  /* ---------- Weather (Open-Meteo, no key needed) ---------- */
  async function loadWeather() {
    try {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${C.PLACE.lat}&longitude=${C.PLACE.lng}` +
        '&hourly=temperature_2m,weather_code,wind_speed_10m&timezone=Asia%2FKuwait&forecast_days=16';
      const j = await (await fetch(u)).json();
      const map = new Map();
      j.hourly.time.forEach((tm, i) => map.set(tm, { t: j.hourly.temperature_2m[i], code: j.hourly.weather_code[i], wind: j.hourly.wind_speed_10m[i] }));
      S.weather = map;
      renderLive();
    } catch (e) { console.warn('Weather unavailable', e); }
  }
  // Hours can run past 24 to reach into the next morning.
  function wx(dateIso, from, to) {
    if (!S.weather) return null;
    const pts = [];
    for (let h = from; h < to; h++) {
      const p = S.weather.get(`${addDays(dateIso, Math.floor(h / 24))}T${String(h % 24).padStart(2, '0')}:00`);
      if (p && p.t != null) pts.push({ ...p, h: h % 24 });
    }
    if (!pts.length) return null;
    const ts = pts.map(p => p.t), mid = pts[Math.floor(pts.length / 2)];
    return {
      min: Math.round(Math.min(...ts)), max: Math.round(Math.max(...ts)),
      avg: Math.round(ts.reduce((a, x) => a + x, 0) / ts.length),
      wind: Math.round(Math.max(...pts.map(p => p.wind || 0))),
      icon: wxIcon(mid.code, mid.h < 6 || mid.h >= 18)
    };
  }
  function wxIcon(code, night) {
    if (code === 0) return night ? '🌙' : '☀️';
    if (code <= 2) return night ? '☁️' : '🌤';
    if (code === 3) return '☁️';
    if (code <= 48) return '🌫';
    if (code <= 67 || (code >= 80 && code <= 82)) return '🌧';
    if (code <= 77 || code === 85 || code === 86) return '❄️';
    return '⛈';
  }
  const slotTemp = s => {
    const p = K.parts[s.part], w = wx(s.day.date, p.from, p.to);
    if (!w) return null;
    return s.part === 'night' ? w.min : s.part === 'eve' ? w.avg : w.max;
  };

  /* ---------- Backend ---------- */
  function supaBackend() {
    if (!window.supabase) { // the library didn't load: show the page, and say so when something needs the data
      const down = async () => { throw new Error('Supabase library not loaded'); };
      return { load: down, save: down, rpc: down, listen() {}, iAm() {} };
    }
    const client = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    let channel;
    return {
      async load() {
        const [r, s] = await Promise.all([
          client.from('kashta_responses').select('member_id,slots,is_out,food,updated_at'),
          client.from('kashta_state').select('lock_start,lock_end,food_lock,costs,note').eq('id', 1).maybeSingle()
        ]);
        if (r.error) throw r.error;
        if (s.error) throw s.error;
        return { responses: r.data, state: s.data || { costs: [] } };
      },
      async save(row) {
        const { error } = await client.from('kashta_responses').upsert(row, { onConflict: 'member_id' });
        if (error) throw error;
      },
      async rpc(fn, args) {
        const { data, error } = await client.rpc(fn, args);
        if (error) throw error;
        return data;
      },
      listen(onChange, onPresence) {
        channel = client.channel('kashta-live', { config: { presence: { key: Math.random().toString(36).slice(2) } } });
        channel
          .on('postgres_changes', { event: '*', schema: 'public', table: 'kashta_responses' }, onChange)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'kashta_state' }, onChange)
          .on('presence', { event: 'sync' }, () => onPresence(Object.keys(channel.presenceState()).length))
          .subscribe(status => { if (status === 'SUBSCRIBED') channel.track({ member: S.me }); });
      },
      iAm() { if (channel) channel.track({ member: S.me }); }
    };
  }

  // ?demo runs the page on made-up answers, with nothing sent anywhere. The PIN there is "demo".
  function demoBackend() {
    const rows = params.get('demo') === 'empty' ? [] : [
      { member_id: 'abdullah', slots: ['w1-fri-pm', 'w1-fri-eve', 'w1-fri-night'], is_out: false, food: 'mashawi' },
      { member_id: 'saoud', slots: ['w1-fri-eve', 'w1-fri-night', 'w1-sat-am'], is_out: false, food: 'mashawi' },
      { member_id: 'salim', slots: ['w1-fri-eve', 'w2-fri-eve'], is_out: false, food: 'burgers' }
    ];
    let state = { lock_start: null, lock_end: null, food_lock: null, costs: [], note: null };
    let changed = () => {};
    return {
      async load() { return { responses: rows.map(r => ({ ...r })), state: { ...state } }; },
      async save(row) { const i = rows.findIndex(r => r.member_id === row.member_id); if (i < 0) rows.push(row); else rows[i] = row; },
      async rpc(fn, a) {
        if (fn === 'kashta_admin_setup') return 'ok';
        if (a.p_pin !== 'demo') return 'no';
        if (fn === 'kashta_admin_save') state = { ...state, ...a.p_patch };
        if (fn === 'kashta_admin_clear') { if (a.p_member === '*') rows.length = 0; else { const i = rows.findIndex(r => r.member_id === a.p_member); if (i >= 0) rows.splice(i, 1); } }
        setTimeout(changed, 0);
        return 'ok';
      },
      listen(onChange, onPresence) { changed = onChange; onPresence(3); },
      iAm() {}
    };
  }

  const backend = DEMO ? demoBackend() : supaBackend();

  let loadFailed = false, lastSeen = '';
  async function load() {
    try {
      const d = await backend.load();
      const mine = saving || queued ? answerOf(S.me) : null; // don't let a refresh undo a tap that is still saving
      const seen = JSON.stringify([d.responses.map(r => [r.member_id, r.slots, r.is_out, r.food]).sort(), d.state]);
      if (S.loaded && !mine && seen === lastSeen) { loadFailed = false; return; } // nothing new: leave the page alone
      lastSeen = seen;
      S.responses = new Map(d.responses.map(r => [r.member_id, r]));
      if (mine) S.responses.set(S.me, mine);
      S.state = { costs: [], ...d.state };
      if (!Array.isArray(S.state.costs)) S.state.costs = [];
      S.loaded = true;
      if (!S.weekendPicked) { const p = computePlan(); if (p) S.weekend = p.first.w; }
      loadFailed = false;
      renderLive();
    } catch (e) {
      console.error(e);
      if (!loadFailed) toast(t('err.load'), true);
      loadFailed = true;
    }
  }
  let reloadTimer;
  const reloadSoon = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(load, 150); };

  /* ---------- Saving my answer: always send the latest, one request at a time ---------- */
  let saving = false, queued = false;
  async function flush() {
    if (saving) { queued = true; return; }
    saving = true;
    try {
      do {
        queued = false;
        const r = answerOf(S.me);
        await backend.save({ member_id: S.me, slots: r.slots, is_out: r.is_out, food: r.food });
      } while (queued);
      toast(t('saved'));
    } catch (e) {
      console.error(e);
      queued = false;
      toast(t('err.save'), true);
      saving = false;
      return load();
    }
    saving = false;
  }
  function setMine(change) {
    if (!S.me) return askWho();
    const cur = answerOf(S.me) || { member_id: S.me, slots: [], is_out: false, food: null };
    S.responses.set(S.me, { ...cur, ...change(cur) });
    renderLive();
    flush();
  }
  function askWho() {
    const el = $('#who');
    el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
    toast(t('who.first'));
  }

  /* ---------- Render: things that only change with the language ---------- */
  function renderStatic() {
    document.documentElement.lang = S.lang === 'en' ? 'en' : 'ar';
    document.documentElement.dir = rtl() ? 'rtl' : 'ltr';
    $$('[data-i18n]').forEach(el => (el.textContent = t(el.dataset.i18n)));
    $$('.lang button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === S.lang)));
    $('#mapsLink').href = C.PLACE.maps;

    $('#teamRail').innerHTML = K.members.map(m => `
      <article class="card">
        ${m.photo ? `<img src="${m.photo}" alt="${esc(L(m.name))}" loading="lazy">` : `<div class="card-mono" aria-hidden="true"><span>${esc(L(m.first).slice(0, 1))}</span></div>`}
        <div class="card-copy">
          <p class="card-role">${esc(L(m.role))}</p>
          <h3 class="card-name">${esc(L(m.name))}</h3>
          <p class="card-line">${esc(L(m.line))}</p>
        </div>
      </article>`).join('') + `
      <article class="card card-more">
        <span class="plus" aria-hidden="true">+</span>
        <h3 class="card-name">${esc(t('team.more'))}</h3>
        <p class="card-line">${esc(t('team.moreLine'))}</p>
      </article>`;

    $('#dressGrid').innerHTML = [
      { k: '1', ok: true, art: ART.classic },
      { k: '2', ok: true, art: ART.funny },
      { k: '3', ok: false, art: ART.flashy },
      { k: '4', ok: true, art: '<img src="img/salim.jpg" alt="" loading="lazy">' }
    ].map(d => `
      <article class="look ${d.ok ? '' : 'is-no'}">
        <div class="look-art"><span class="stamp">${esc(t(d.ok ? 'stamp.ok' : 'stamp.no'))}</span>${d.art}</div>
        <div class="look-copy"><h3>${esc(t('dress.' + d.k))}</h3><p>${esc(t('dress.' + d.k + '.d'))}</p></div>
      </article>`).join('');

    $('#rulesWords').innerHTML = K.rules.map(r => `
      <div class="rule" data-kind="${r.kind}">
        <p class="rule-text"><span>${esc(t(r.key))}</span></p>
        <p class="rule-verdict">${r.kind === 'ban' ? cross : check}${esc(t('rules.' + r.kind))}</p>
      </div>`).join('');
    $('#rulesDots').innerHTML = K.rules.map(() => '<i></i>').join('');
    updateRules();

    $('#lastRail').innerHTML = K.gallery.map(src => `<figure class="photo"><img src="${src}" alt="" loading="lazy"></figure>`).join('');

    renderLive();
    if ($('#adminSheet').open) renderAdmin();
  }

  /* ---------- Render: everything that follows the answers ---------- */
  function renderLive() {
    const by = tally(), plan = computePlan(by), fv = foodVotes(), win = foodWinner(fv);
    renderHero(plan);
    renderSpecs(plan);
    renderWho();
    renderSeg(by);
    renderDays(by, plan);
    renderOut();
    renderPlan(plan, win);
    renderFoods(fv, win);
    renderPack(plan, win);
    renderCost(plan);
    renderWx(plan);
    if ($('#adminSheet').open && S.pin) renderAdminAnswers();
  }

  function renderHero() {
    const done = K.members.filter(m => hasAnswered(m.id)).map(m => m.id);
    let h = `<span class="chip" style="--stack-bg:#161617">${stack(done)}<span>${esc(t('hero.answered', { a: done.length, n: K.members.length }))}</span></span>`;
    if (!done.length) h = `<span class="chip chip-plain">${esc(t('hero.answered', { a: 0, n: K.members.length }))}</span>`;
    if (S.online > 1) h += `<span class="chip chip-plain"><i class="dot"></i>${esc(t('hero.live', { n: S.online }))}</span>`;
    $('#heroStatus').innerHTML = S.loaded ? h : '';
  }

  function renderSpecs(plan) {
    const day = plan ? plan.first.day.date : K.days[1].date;
    const night = wx(day, 20, 31);
    const specs = [
      { n: K.members.length, l: t('spec.members') },
      { n: 0, l: t('spec.work') },
      night ? { n: night.min + '°', l: t('spec.low') } : { n: 2, l: t('spec.weekends') },
      { n: 1, l: t('spec.fire') }
    ];
    $('#specs').innerHTML = specs.map(s => `<div><p class="spec-n">${esc(s.n)}</p><p class="spec-l">${esc(s.l)}</p></div>`).join('');
  }

  function renderWho() {
    const el = $('#who');
    if (S.me) {
      const m = MEMBER[S.me];
      el.innerHTML = `<div class="who-me">${avatar(m)}<div><strong>${esc(t('who.as', { name: L(m.first) }))}</strong><button type="button" data-act="unwho">${esc(t('who.change'))}</button></div></div>`;
    } else {
      el.innerHTML = `<h3>${esc(t('who.title'))}</h3><p class="who-hint">${esc(t('who.hint'))}</p>
        <div class="who-faces">${K.members.map(m => `<button type="button" class="face-btn" data-act="who" data-id="${m.id}">${avatar(m)}<span>${esc(L(m.first))}</span></button>`).join('')}</div>`;
    }
  }

  function renderSeg(by) {
    $('#weekendSeg').innerHTML = [1, 2].map(w => {
      const ds = K.days.filter(d => d.w === w);
      const people = new Set(SLOTS.filter(s => s.w === w).flatMap(s => by[s.id])).size;
      return `<button type="button" role="tab" aria-selected="${S.weekend === w}" data-act="weekend" data-w="${w}">
        <b>${esc(t('wk.' + w))}${people ? `<i class="seg-n" style="font-style:normal">${people}</i>` : ''}</b>
        <span>${esc(ds[0].date.slice(0, 7) === ds[ds.length - 1].date.slice(0, 7) ? fmt(ds[0].date, { day: 'numeric' }) : dayMonth(ds[0].date))} ${esc(t('plan.to'))} ${esc(dayMonth(ds[ds.length - 1].date))}</span>
      </button>`;
    }).join('');
  }

  function renderDays(by, plan) {
    const mine = new Set((answerOf(S.me) || {}).slots || []);
    const inPlan = new Set(plan ? plan.slots.map(s => s.id) : []);
    $('#days').innerHTML = K.days.filter(d => d.w === S.weekend).map(d => `
      <div class="day">
        <div class="day-head"><span class="day-name">${esc(weekday(d.date))}</span><span class="day-date">${esc(dayMonth(d.date))}</span></div>
        ${d.parts.map(p => {
          const s = SLOTS[SLOT_IX[`${d.id}-${p}`]], ids = by[s.id], temp = slotTemp(s);
          const tag = inPlan.has(s.id) ? `<span class="tag ${plan.locked ? 'tag-quiet' : ''}">${esc(t(plan.locked ? 'slot.final' : 'slot.leading'))}</span>` : '';
          return `<button type="button" class="slot" aria-pressed="${mine.has(s.id)}" data-act="slot" data-id="${s.id}">
            <span class="slot-check">${check}</span>
            <span><span class="slot-name">${esc(t('part.' + p))}${tag}</span><span class="slot-time">${esc(t('time.' + p))}</span></span>
            <span class="slot-end">
              ${temp != null ? `<span class="slot-temp">${K.parts[p].icon} ${temp}°</span>` : ''}
              <span>${stack(ids)}${ids.length ? `<span class="slot-count">${ids.length}</span>` : ''}</span>
            </span>
          </button>`;
        }).join('')}
      </div>`).join('');
  }

  function renderOut() {
    const out = !!(answerOf(S.me) || {}).is_out;
    $('#outRow').innerHTML = `<button type="button" class="pill pill-ghost" aria-pressed="${out}" data-act="out">${esc(t('out.btn'))}</button>${out ? `<p>${esc(t('out.on'))}</p>` : ''}`;
  }

  function planWhen(plan) {
    const a = plan.first, b = plan.last;
    const date = `${weekday(a.day.date)} ${dayMonth(a.day.date)}`;
    const time = a === b ? `${t('part.' + a.part)}, ${t('time.' + a.part)}` : `${t('part.' + a.part)} ${t('plan.to')} ${t('part.' + b.part)}`;
    return { date, time };
  }

  function renderPlan(plan, win) {
    const el = $('#planCard');
    if (!plan) {
      el.innerHTML = `<div class="plan-empty"><h3>${esc(t('plan.empty'))}</h3><p>${esc(t('plan.emptySub'))}</p></div>`;
      return;
    }
    const when = planWhen(plan), d = daysUntil(plan.first.day.date);
    const sitDown = plan.meals.filter(m => m !== 'snacks').length;
    const going = new Set(plan.going);
    const out = K.members.filter(m => (answerOf(m.id) || {}).is_out);
    const waiting = K.members.filter(m => !hasAnswered(m.id));
    const other = K.members.filter(m => hasAnswered(m.id) && !going.has(m.id) && !(answerOf(m.id) || {}).is_out);
    const person = (m, dim) => `<span class="person ${dim ? 'is-dim' : ''}">${avatar(m)}${esc(L(m.first))}</span>`;
    const row = (label, list, dim) => (list.length ? `<div class="people-row"><dt>${esc(label)}</dt><dd>${list.map(m => person(m, dim)).join('')}</dd></div>` : '');
    const food = win ? K.foods.find(f => f.id === win) : null;
    el.innerHTML = `
      <p class="plan-state">${plan.locked ? lock : '<i class="dot"></i>'}${esc(t(plan.locked ? 'plan.locked' : 'plan.leading'))}</p>
      <h3 class="plan-date">${esc(when.date)}</h3>
      <p class="plan-time">${esc(when.time)}</p>
      <div class="plan-chips">
        <span class="plan-chip plan-chip-hot">${esc(t('kind.' + plan.kind))}</span>
        <span class="plan-chip">${esc(sitDown === 1 ? t('plan.meals.one') : t('plan.meals', { n: sitDown }))}: ${esc(plan.meals.filter(m => m !== 'snacks').map(m => t('meal.' + m)).join(rtl() ? '، ' : ', '))}</span>
        ${plan.meals.includes('snacks') ? `<span class="plan-chip">${esc(t('meal.snacks'))}</span>` : ''}
        ${food ? `<span class="plan-chip">${food.icon} ${esc(t('food.' + food.id))}</span>` : ''}
        <span class="plan-chip">${esc(t('plan.in', { n: plan.going.length }))}</span>
        ${d >= 0 ? `<span class="plan-chip">${esc(d === 0 ? t('plan.today') : d === 1 ? t('plan.tomorrow') : t('plan.days', { d }))}</span>` : ''}
      </div>
      ${S.state.note ? `<p class="plan-note">${esc(S.state.note)}</p>` : ''}
      <dl class="plan-people">
        ${row(t('plan.going'), K.members.filter(m => going.has(m.id)))}
        ${row(t('plan.other'), other, true)}
        ${row(t('plan.waiting'), waiting, true)}
        ${row(t('plan.out'), out, true)}
      </dl>`;
  }

  function renderFoods(fv, win) {
    const mine = (answerOf(S.me) || {}).food;
    const max = Math.max(1, ...K.foods.map(f => fv[f.id].length));
    const food = win ? K.foods.find(f => f.id === win) : null;
    $('#foods').innerHTML = K.foods.map(f => {
      const ids = fv[f.id], top = win === f.id;
      return `<button type="button" class="food ${top ? 'is-top' : ''}" aria-pressed="${mine === f.id}" data-act="food" data-id="${f.id}">
        <span class="food-icon" aria-hidden="true">${f.icon}</span>
        <span class="food-name">${esc(t('food.' + f.id))}
          ${top && S.state.food_lock ? `<span class="tag tag-quiet">${esc(t('food.locked'))}</span>` : top ? `<span class="tag">${esc(t('slot.leading'))}</span>` : ''}
          ${mine === f.id ? `<span class="tag tag-quiet">${esc(t('food.yours'))}</span>` : ''}</span>
        <span class="food-desc">${esc(t('food.' + f.id + '.d'))}</span>
        <span class="food-foot"><span class="food-bar"><i style="--pct:${Math.round(ids.length / max * 100)}%"></i></span>${stack(ids)}<span class="food-n">${ids.length}</span></span>
      </button>`;
    }).join('') + (food && food.places ? `<div class="places" style="grid-column:1/-1"><h3>${esc(t('food.places'))}</h3><ul>${food.places.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>` : '');
  }

  // Quantities scale with headcount, how long we stay, and whether we light the grill.
  function buildPack(n, slots, foodId) {
    const up = Math.ceil, parts = slots.map(s => s.part), cnt = p => parts.filter(x => x === p).length;
    const awake = parts.reduce((a, p) => a + K.parts[p].awake, 0);
    const meals = mealsFor(slots), sitDown = meals.filter(m => m !== 'snacks').length;
    const night = cnt('night') > 0, dark = night || cnt('eve') > 0;
    const food = K.foods.find(f => f.id === foodId);
    const groups = [];
    groups.push(['g.drinks', [
      ['i.water', up(n * Math.max(2, awake / 2.5) / 24)],
      ['i.soda', up(n * Math.max(1, sitDown) * 1.5 / 6) * 6],
      ['i.ice', up(n / 5) * up(slots.length / 2)],
      ['i.karak', up(n / 6) * (dark ? 2 : 1)]
    ]]);
    const fire = [['i.wood', Math.max(1, cnt('eve') * 3 + cnt('night') * 4 + cnt('am'))]];
    if (food && food.grill) fire.push(['i.coal', up(n / 6) + 1]);
    fire.push(['i.lighter', 2]);
    groups.push(['g.fire', fire]);
    const main = {
      burgers: [['i.patties', n * 2], ['i.buns', n * 2], ['i.slices', n * 2], ['i.veg', up(n / 6)], ['i.sauces', 3]],
      mashawi: [['i.kebab', n * 3], ['i.tikka', n * 3], ['i.sausage', n], ['i.khubz', up(n / 3)], ['i.hummus', up(n / 4)]],
      machboos: [['i.trays', up(n / 5)], ['i.daqoos', up(n / 5)], ['i.laban', n]],
      takeout: [['i.meals', n], ['i.sides', up(n / 2)]]
    }[foodId];
    if (main) groups.push(['g.main', main, food]);
    const snacks = [['i.chips', up(n * slots.length * 0.5)], ['i.seeds', up(n / 4)], ['i.choc', up(n / 3)]];
    if (dark) snacks.push(['i.marsh', up(n / 5)]);
    groups.push(['g.snacks', snacks]);
    if (meals.includes('breakfast')) groups.push(['g.breakfast', [['i.eggs', n * 3], ['i.bread', up(n / 4)], ['i.cheese', up(n / 5)], ['i.milk', up(n / 6)]]]);
    if (night) groups.push(['g.night', [['i.blankets', n], ['i.sleep', n]]]);
    const basics = [['i.plates', up(n * (sitDown + 1) / 25)], ['i.tissue', night ? 3 : 2], ['i.trash', night ? 2 : 1]];
    if (dark) basics.push(['i.lights', 3]);
    basics.push(['i.speaker', 1], ['i.chairs', n]);
    groups.push(['g.basics', basics]);
    return groups;
  }

  function renderPack(plan, win) {
    const n = plan && plan.going.length ? plan.going.length : K.members.length;
    const slots = plan ? plan.slots : [SLOTS[SLOT_IX['w1-fri-eve']]];
    $('#packFor').textContent = plan ? t('pack.for', { n, kind: t('kind.' + plan.kind) }) : t('pack.for.none', { n });
    $('#packList').innerHTML = buildPack(n, slots, win).map(([title, items, food]) => `
      <div class="pack-group"><h3>${esc(t(title))}${food ? `: ${esc(t('food.' + food.id))}` : ''}</h3>
        <ul>${items.map(([k, q]) => `<li><span>${esc(t(k))}</span><span class="pack-q">× ${q}</span></li>`).join('')}</ul>
      </div>`).join('');
  }

  const costLines = () => (S.state.costs || []).filter(c => c && Number(c.amount) > 0);
  const headcount = plan => (plan && plan.going.length) || K.members.filter(m => hasAnswered(m.id) && !answerOf(m.id).is_out).length || K.members.length;

  function renderCost(plan) {
    const lines = costLines(), el = $('#costCard');
    if (!lines.length) {
      el.innerHTML = `<p class="cost-pending">${esc(t('cost.pending'))}</p><p class="cost-per">${esc(t('cost.pendingSub'))}</p>`;
      return;
    }
    const total = lines.reduce((a, c) => a + Number(c.amount), 0), n = headcount(plan);
    el.innerHTML = `
      <p class="cost-big"><small>KD</small>${kd(total / n)}</p>
      <p class="cost-per">${esc(t('cost.per'))}</p>
      <ul class="cost-lines">
        ${lines.map(c => `<li><span>${esc(c.label)}</span><b>${kd(Number(c.amount))}</b></li>`).join('')}
        <li class="is-total"><span>${esc(t('cost.total'))}, ${esc(t('cost.split', { n }))}</span><b>${kd(total)}</b></li>
      </ul>`;
  }

  function renderWx(plan) {
    const el = $('#wx'), day = plan ? plan.first.day.date : K.days.find(d => d.w === S.weekend && d.parts.length === 4).date;
    const label = `${weekday(day)} ${dayMonth(day)}`;
    const cells = [['am', 7, 12], ['pm', 12, 17], ['eve', 17, 22], ['night', 22, 30]].map(([k, a, b]) => ({ k, w: wx(day, a, b) }));
    if (cells.every(c => !c.w)) {
      el.innerHTML = `<h3>${esc(t('wx.for', { day: label }))}</h3><p class="wx-note">${esc(t('wx.na'))}</p>`;
      return;
    }
    const wind = Math.max(...cells.map(c => (c.w ? c.w.wind : 0)));
    const coldest = Math.min(...cells.map(c => (c.w ? c.w.min : 99)));
    el.innerHTML = `<h3>${esc(t('wx.for', { day: label }))}</h3>
      <div class="wx-grid">${cells.map(c => `<div class="wx-cell"><span>${esc(t('wx.' + c.k))}</span><i>${c.w ? c.w.icon : ''}</i><b>${c.w ? (c.k === 'night' ? c.w.min : c.k === 'pm' ? c.w.max : c.w.avg) + '°' : ''}</b></div>`).join('')}</div>
      <p class="wx-note">${coldest < 13 ? `<strong>${esc(t('wx.cold'))}</strong> ` : ''}${esc(t('wx.wind', { n: wind }))}. ${daysUntil(day) > 6 ? esc(t('wx.early')) : ''}</p>`;
  }

  /* ---------- Taps ---------- */
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const { act, id } = b.dataset;
    if (act === 'who') { S.me = id; store.set('kpm-me', id); backend.iAm(); renderLive(); }
    if (act === 'unwho') { S.me = null; store.del('kpm-me'); backend.iAm(); renderLive(); }
    if (act === 'weekend') { S.weekend = Number(b.dataset.w); S.weekendPicked = true; renderLive(); }
    if (act === 'slot') setMine(r => { const s = new Set(r.slots); s.has(id) ? s.delete(id) : s.add(id); return { slots: [...s], is_out: false }; });
    if (act === 'out') setMine(r => (r.is_out ? { is_out: false } : { is_out: true, slots: [] }));
    if (act === 'food') setMine(r => ({ food: r.food === id ? null : id }));
  });

  $$('.lang button').forEach(b => b.addEventListener('click', () => { S.lang = b.dataset.lang; store.set('kpm-lang', S.lang); renderStatic(); }));

  const railStep = dir => { const r = $('#teamRail'), w = r.querySelector('.card').offsetWidth + 16; r.scrollBy({ left: dir * w * (rtl() ? -1 : 1), behavior: reduceMotion ? 'auto' : 'smooth' }); };
  $('#teamPrev').addEventListener('click', () => railStep(-1));
  $('#teamNext').addEventListener('click', () => railStep(1));

  $('#copyCoords').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(`${C.PLACE.lat}, ${C.PLACE.lng}`); toast(t('place.copied')); } catch { window.open(C.PLACE.maps, '_blank', 'noopener'); }
  });

  addEventListener('scroll', () => $('#nav').classList.toggle('is-scrolled', scrollY > 8), { passive: true });

  /* ---------- Rules: one line at a time, driven by scroll ---------- */
  function updateRules() {
    const sec = $('#rules'), track = $('#rulesTrack');
    if (sec.classList.contains('is-static')) return;
    const r = track.getBoundingClientRect(), total = r.height - innerHeight;
    if (total <= 0) return;
    const n = K.rules.length, x = Math.min(n - 1e-6, Math.max(0, -r.top / total) * n), i = Math.floor(x), q = x - i;
    $$('.rule', sec).forEach((el, k) => {
      el.classList.toggle('is-on', k === i);
      el.classList.toggle('is-past', k < i);
      el.classList.toggle('is-judged', k < i || (k === i && q > 0.4));
      el.style.setProperty('--strike', (k < i ? 100 : k === i ? Math.min(100, Math.max(0, (q - 0.14) / 0.26 * 100)) : 0) + '%');
    });
    $$('#rulesDots i').forEach((d, k) => d.classList.toggle('is-on', k === i));
    $('.rules-stage').style.setProperty('--glow', K.rules[i].kind === 'ban' ? 'rgba(255,69,58,.14)' : 'rgba(48,209,88,.13)');
  }
  function initRules() {
    if (reduceMotion || !CSS.supports('position', 'sticky')) { $('#rules').classList.add('is-static'); return; }
    let ticking = false;
    addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; updateRules(); }); } }, { passive: true });
    addEventListener('resize', updateRules);
  }

  /* ---------- Dress-code drawings ---------- */
  const ART = {
    classic: `<svg viewBox="0 0 200 216" aria-hidden="true">
      <defs><pattern id="shm" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="#f4efe6"/><rect width="4" height="4" fill="#c0392b"/><rect x="4" y="4" width="4" height="4" fill="#c0392b"/></pattern></defs>
      <ellipse cx="100" cy="212" rx="70" ry="8" fill="#000" opacity=".35"/>
      <path d="M46 108Q100 76 154 108L170 216H30Z" fill="#3a2a1c"/>
      <path d="M82 96h36l10 120H72Z" fill="#f3efe7"/>
      <path d="M82 96 72 216M118 96l10 120" stroke="#caa24a" stroke-width="3" fill="none"/>
      <path d="M100 100v64" stroke="#d9d3c7" stroke-width="2"/>
      <path d="M70 66Q68 30 100 30t30 36l8 46q-16-8-20-36H82q-4 28-20 36Z" fill="url(#shm)"/>
      <ellipse cx="100" cy="68" rx="17" ry="19" fill="#c79a72"/>
      <path d="M83 62q17-12 34 0v-6q-17-12-34 0Z" fill="url(#shm)"/>
      <path d="M74 46q26-14 52 0" stroke="#111" stroke-width="6" stroke-linecap="round" fill="none"/>
      <circle cx="93" cy="68" r="2.4" fill="#2b1b10"/><circle cx="107" cy="68" r="2.4" fill="#2b1b10"/>
      <path d="M90 78q10 9 20 0" stroke="#3b2618" stroke-width="5" stroke-linecap="round" fill="none"/>
    </svg>`,
    funny: `<svg viewBox="0 0 200 216" aria-hidden="true">
      <defs><pattern id="str" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="10" fill="#d6bd94"/><rect y="10" width="20" height="10" fill="#7a5a3a"/></pattern></defs>
      <ellipse cx="100" cy="212" rx="66" ry="8" fill="#000" opacity=".35"/>
      <path d="M54 116Q100 90 146 116l12 100H42Z" fill="url(#str)"/>
      <path d="M146 116q26-8 30-44" stroke="url(#str)" stroke-width="20" stroke-linecap="round" fill="none"/>
      <circle cx="177" cy="66" r="11" fill="#c79a72"/>
      <circle cx="100" cy="78" r="24" fill="#c79a72"/>
      <path d="M80 58 100 14l20 44Z" fill="#ff9a3c"/><circle cx="100" cy="13" r="7" fill="#f5f5f7"/>
      <circle cx="96" cy="40" r="3" fill="#1a0d02"/><circle cx="106" cy="50" r="3" fill="#1a0d02"/><circle cx="93" cy="52" r="2.5" fill="#1a0d02"/>
      <rect x="76" y="68" width="21" height="14" rx="6" fill="#0b0b0c"/><rect x="103" y="68" width="21" height="14" rx="6" fill="#0b0b0c"/><path d="M97 74h6" stroke="#0b0b0c" stroke-width="3"/>
      <path d="M84 92q8-7 16 0 8-7 16 0-8 8-16 2-8 6-16-2Z" fill="#2b1b10"/>
    </svg>`,
    flashy: `<svg viewBox="0 0 200 216" aria-hidden="true">
      <defs><linearGradient id="neo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d4ff00"/><stop offset=".5" stop-color="#ff2bd6"/><stop offset="1" stop-color="#00e5ff"/></linearGradient></defs>
      <g stroke="#ff2bd6" stroke-width="3" stroke-linecap="round" opacity=".7"><path d="M24 60l14 8M176 60l-14 8M14 120h16M186 120h-16M30 176l12-8M170 176l-12-8M100 8v14"/></g>
      <ellipse cx="100" cy="212" rx="66" ry="8" fill="#000" opacity=".35"/>
      <path d="M54 112Q100 88 146 112l12 104H42Z" fill="url(#neo)"/>
      <path d="M100 100v116" stroke="#fff" stroke-width="3" stroke-dasharray="3 7" opacity=".8"/>
      <circle cx="100" cy="72" r="24" fill="#c79a72"/>
      <path d="M76 62q24-16 48 0" stroke="#d4ff00" stroke-width="9" stroke-linecap="round" fill="none"/>
      <path d="M78 70h18l-3 12H81Zm26 0h18l-3 12h-12Z" fill="#00e5ff"/>
      <path d="M90 90q10 8 20 0" stroke="#3b2618" stroke-width="4" stroke-linecap="round" fill="none"/>
    </svg>`
  };

  /* ---------- Hero: night sky, dunes, one fire ---------- */
  function initSky() {
    const cv = $('#sky'), ctx = cv.getContext('2d');
    let W = 0, H = 0, stars = [], embers = [], raf = 0, visible = true, shoot = null, nextShoot = 3;
    const still = params.has('still') ? (Number(params.get('still')) || 2.4) : null; // ?still freezes one frame
    const rand = (a, b) => a + Math.random() * (b - a);

    function resize() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.min(340, Math.round(W * H / 4200));
      stars = Array.from({ length: n }, () => ({ x: rand(0, W), y: Math.pow(Math.random(), 1.5) * H * 0.8, r: rand(0.3, 1.25), p: rand(0, 6.28), s: rand(0.4, 1.8), warm: Math.random() < 0.2 }));
      if (reduceMotion || still != null) draw(still || 0);
    }
    const ridge = (x, base, amp, len, ph) => base + Math.sin(x / len + ph) * amp + Math.sin(x / (len * 0.37) + ph * 2.1) * amp * 0.3;
    function dune(base, amp, len, ph, top, bottom) {
      ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W + 8; x += 8) ctx.lineTo(x, ridge(x, base, amp, len, ph));
      ctx.lineTo(W, H); ctx.closePath();
      const g = ctx.createLinearGradient(0, base - amp, 0, H); g.addColorStop(0, top); g.addColorStop(1, bottom);
      ctx.fillStyle = g; ctx.fill();
    }
    function tongue(x, y, w, h, wob, c0, c1) {
      ctx.beginPath(); ctx.moveTo(x - w / 2, y);
      ctx.bezierCurveTo(x - w / 2, y - h * 0.5, x - w * 0.12 + wob, y - h * 0.66, x + wob * 1.6, y - h);
      ctx.bezierCurveTo(x + w * 0.22 + wob, y - h * 0.58, x + w / 2, y - h * 0.42, x + w / 2, y);
      ctx.closePath();
      const g = ctx.createLinearGradient(x, y, x, y - h); g.addColorStop(0, c0); g.addColorStop(1, c1);
      ctx.fillStyle = g; ctx.fill();
    }

    function draw(time) {
      const u = Math.max(1, Math.min(1.3, W / 900));
      ctx.clearRect(0, 0, W, H);
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#000'); sky.addColorStop(0.5, '#04050a'); sky.addColorStop(0.78, '#0b0a10'); sky.addColorStop(1, '#0b0705');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);

      for (const s of stars) {
        ctx.globalAlpha = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(time * s.s + s.p));
        ctx.fillStyle = s.warm ? '#ffdfb0' : '#fff';
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (!reduceMotion) {
        if (!shoot && time > nextShoot) shoot = { x: rand(W * 0.1, W * 0.7), y: rand(H * 0.05, H * 0.3), t: time };
        if (shoot) {
          const k = (time - shoot.t) / 0.9;
          if (k > 1) { shoot = null; nextShoot = time + rand(6, 13); }
          else {
            const x = shoot.x + k * 220 * u, y = shoot.y + k * 90 * u;
            const g = ctx.createLinearGradient(x, y, x - 90 * u, y - 37 * u);
            g.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - k)})`); g.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.strokeStyle = g; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 90 * u, y - 37 * u); ctx.stroke();
          }
        }
      }

      const horizon = H * 0.8, fx = W * 0.5;
      // Far city glow on the horizon, the way it sits in the old photos
      const city = ctx.createRadialGradient(W * 0.82, horizon, 0, W * 0.82, horizon, W * 0.5);
      city.addColorStop(0, 'rgba(255,170,90,.10)'); city.addColorStop(1, 'rgba(255,170,90,0)');
      ctx.save(); ctx.translate(0, horizon); ctx.scale(1, 0.32); ctx.translate(0, -horizon);
      ctx.fillStyle = city; ctx.fillRect(0, horizon - W * 0.5, W, W); ctx.restore();

      dune(horizon - 16 * u, 16 * u, 260 * u, 1.3, '#17110d', '#0b0806');

      const fy = ridge(fx, horizon + 26 * u, 12 * u, 340 * u, 4.1) + 6 * u;
      const flick = reduceMotion ? 1 : 1 + 0.05 * Math.sin(time * 9.1) + 0.035 * Math.sin(time * 14.7 + 1) + 0.02 * Math.sin(time * 23.3);
      const R = Math.min(W, H) * 0.56 * flick;
      const glow = ctx.createRadialGradient(fx, fy - 12 * u, 0, fx, fy - 12 * u, R);
      glow.addColorStop(0, 'rgba(255,150,60,.50)'); glow.addColorStop(0.18, 'rgba(255,110,30,.24)');
      glow.addColorStop(0.5, 'rgba(255,80,10,.07)'); glow.addColorStop(1, 'rgba(255,80,10,0)');
      ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

      dune(horizon + 26 * u, 12 * u, 340 * u, 4.1, '#2a1a0f', '#0a0604');
      // Firelight pooling on the sand
      const pool = ctx.createRadialGradient(fx, fy + 6 * u, 0, fx, fy + 6 * u, 230 * u * flick);
      pool.addColorStop(0, 'rgba(255,140,50,.42)'); pool.addColorStop(0.4, 'rgba(255,110,30,.14)'); pool.addColorStop(1, 'rgba(255,110,30,0)');
      ctx.save(); ctx.translate(0, fy + 6 * u); ctx.scale(1, 0.24); ctx.translate(0, -(fy + 6 * u));
      ctx.fillStyle = pool; ctx.fillRect(0, fy - 260 * u, W, 520 * u); ctx.restore();

      // Tent, lit on the side that faces the fire
      const tx = fx - 150 * u, ty = ridge(tx, horizon + 26 * u, 12 * u, 340 * u, 4.1) + 4 * u;
      ctx.beginPath(); ctx.moveTo(tx - 62 * u, ty); ctx.lineTo(tx - 34 * u, ty - 44 * u); ctx.lineTo(tx + 30 * u, ty - 50 * u); ctx.lineTo(tx + 58 * u, ty); ctx.closePath();
      const tg = ctx.createLinearGradient(tx - 62 * u, 0, tx + 58 * u, 0);
      tg.addColorStop(0, '#0d0907'); tg.addColorStop(0.6, '#2a1a10'); tg.addColorStop(1, `rgba(${Math.round(150 * flick)},78,30,1)`);
      ctx.fillStyle = tg; ctx.fill();
      ctx.beginPath(); ctx.moveTo(tx + 16 * u, ty); ctx.lineTo(tx + 26 * u, ty - 30 * u); ctx.lineTo(tx + 38 * u, ty); ctx.closePath();
      ctx.fillStyle = '#090605'; ctx.fill();

      // Logs
      ctx.lineCap = 'round'; ctx.strokeStyle = '#1c110b'; ctx.lineWidth = 7 * u;
      ctx.beginPath(); ctx.moveTo(fx - 22 * u, fy + 3 * u); ctx.lineTo(fx + 20 * u, fy - 5 * u); ctx.moveTo(fx - 20 * u, fy - 5 * u); ctx.lineTo(fx + 22 * u, fy + 3 * u); ctx.stroke();

      // Flames
      ctx.globalCompositeOperation = 'lighter';
      const w1 = reduceMotion ? 0 : Math.sin(time * 6.3) * 5 * u, w2 = reduceMotion ? 0 : Math.sin(time * 8.9 + 2) * 4 * u, w3 = reduceMotion ? 0 : Math.sin(time * 11.7 + 4) * 3 * u;
      tongue(fx, fy, 46 * u, 74 * u * flick, w1, 'rgba(255,80,10,.95)', 'rgba(255,60,0,0)');
      tongue(fx - 9 * u, fy, 26 * u, 50 * u * flick, w2, 'rgba(255,150,30,.95)', 'rgba(255,110,0,0)');
      tongue(fx + 10 * u, fy, 24 * u, 56 * u * flick, -w3, 'rgba(255,140,30,.9)', 'rgba(255,100,0,0)');
      tongue(fx, fy, 18 * u, 34 * u * flick, w3, 'rgba(255,240,190,.95)', 'rgba(255,200,90,0)');

      if (!reduceMotion) {
        if (embers.length < 46 && Math.random() < 0.5) embers.push({ x: fx + rand(-12, 12) * u, y: fy - rand(18, 46) * u, vx: rand(-9, 9) * u, vy: -rand(22, 60) * u, life: 0, max: rand(1.4, 3.4), r: rand(0.7, 1.8) * u });
        const dt = 1 / 60;
        embers = embers.filter(e => (e.life += dt) < e.max);
        for (const e of embers) {
          e.x += (e.vx + Math.sin(time * 2 + e.max * 9) * 9 * u) * dt; e.y += e.vy * dt;
          ctx.globalAlpha = Math.sin(Math.PI * Math.min(1, e.life / e.max)) * 0.9;
          ctx.fillStyle = '#ffb24a'; ctx.beginPath(); ctx.arc(e.x, e.y, e.r, 0, 6.283); ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      ctx.globalCompositeOperation = 'source-over';

      // Ground fades to black so the next section starts clean
      const fade = ctx.createLinearGradient(0, H * 0.9, 0, H);
      fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, 'rgba(0,0,0,.92)');
      ctx.fillStyle = fade; ctx.fillRect(0, H * 0.9, W, H * 0.1);
    }

    const t0 = performance.now();
    function loop(now) { if (still != null) return draw(still); draw((now - t0) / 1000); if (visible && !reduceMotion) raf = requestAnimationFrame(loop); }
    new ResizeObserver(resize).observe(cv);
    new IntersectionObserver(([en]) => {
      visible = en.isIntersecting; cancelAnimationFrame(raf);
      if (visible && !reduceMotion) raf = requestAnimationFrame(loop);
    }).observe(cv);
    document.addEventListener('visibilitychange', () => { cancelAnimationFrame(raf); if (!document.hidden && visible && !reduceMotion) raf = requestAnimationFrame(loop); });
    resize();
  }

  /* ---------- Organizer ---------- */
  const sheet = $('#adminSheet'), body = $('#adminBody');
  const slotLabel = s => `${fmt(s.day.date, { weekday: 'short', day: 'numeric', month: 'short' })}, ${t('part.' + s.part)}`;

  function openAdmin() { if (!sheet.open) sheet.showModal(); renderAdmin(); }
  $('#adminOpen').addEventListener('click', openAdmin);
  $('#adminClose').addEventListener('click', () => sheet.close());
  sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

  function renderAdmin() {
    const setupToken = params.get('setup');
    if (!S.pin && setupToken) {
      body.innerHTML = `<form id="aSetup" autocomplete="off">
        <h4 style="margin:0 0 6px;font-size:21px">${esc(t('admin.setup'))}</h4><p class="who-hint" style="margin-bottom:16px">${esc(t('admin.setupHint'))}</p>
        <label class="field"><span>${esc(t('admin.pin'))}</span><input class="input" name="a" type="password" inputmode="numeric" pattern="[0-9]*" minlength="4" maxlength="8" autocomplete="new-password" required></label>
        <label class="field"><span>${esc(t('admin.pin2'))}</span><input class="input" name="b" type="password" inputmode="numeric" pattern="[0-9]*" minlength="4" maxlength="8" autocomplete="new-password" required></label>
        <p class="a-msg" id="aMsg"></p><button class="pill" style="width:100%">${esc(t('admin.setupSave'))}</button></form>`;
      $('#aSetup').addEventListener('submit', async e => {
        e.preventDefault();
        const a = e.target.a.value.trim(), b = e.target.b.value.trim(), msg = $('#aMsg');
        if (!/^[0-9]{4,8}$/.test(a)) return (msg.textContent = t('admin.bad_pin'));
        if (a !== b) return (msg.textContent = t('admin.mismatch'));
        try {
          const res = await backend.rpc('kashta_admin_setup', { p_token: setupToken, p_pin: a });
          if (res !== 'ok') return (msg.textContent = t(res === 'bad_pin' ? 'admin.bad_pin' : res === 'locked' ? 'admin.locked' : 'admin.setupBad'));
          S.pin = a; params.delete('setup');
          history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
          renderAdmin();
        } catch (err) { console.error(err); msg.textContent = t('err.save'); }
      });
      return;
    }
    if (!S.pin) {
      body.innerHTML = `<form id="aPin" autocomplete="off">
        <label class="field"><span>${esc(t('admin.pin'))}</span><input class="input" name="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" required></label>
        <p class="a-msg" id="aMsg"></p><button class="pill" style="width:100%">${esc(t('admin.enter'))}</button></form>`;
      const f = $('#aPin'); f.pin.focus();
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const pin = f.pin.value.trim(), msg = $('#aMsg');
        try {
          const res = await backend.rpc('kashta_admin_check', { p_pin: pin });
          if (res !== 'ok') { f.pin.value = ''; return (msg.textContent = t('admin.' + (['no', 'locked', 'unset'].includes(res) ? res : 'no'))); }
          S.pin = pin; S.draft = null; renderAdmin();
        } catch (err) { console.error(err); msg.textContent = t('err.load'); }
      });
      return;
    }

    if (!S.draft) {
      const st = S.state;
      S.draft = {
        lock_start: st.lock_start || '', lock_end: st.lock_end || '', food_lock: st.food_lock || '', note: st.note || '',
        costs: (st.costs && st.costs.length ? st.costs : [t('g.main'), t('g.drinks'), t('g.fire'), t('g.snacks')].map(label => ({ label, amount: '' }))).map(c => ({ ...c }))
      };
    }
    const d = S.draft;
    const opts = sel => SLOTS.map(s => `<option value="${s.id}" ${sel === s.id ? 'selected' : ''}>${esc(slotLabel(s))}</option>`).join('');
    body.innerHTML = `
      <div class="a-block"><h4>${esc(t('admin.answers'))}</h4><div id="aAnswers"></div>
        <button type="button" class="btn-text btn-danger" data-a="clearall">${esc(t('admin.clearAll'))}</button></div>
      <div class="a-block"><h4>${esc(t('admin.time'))}</h4>
        <div class="a-two">
          <label class="field"><span>${esc(t('admin.from'))}</span><select id="aFrom"><option value="">${esc(t('admin.auto'))}</option>${opts(d.lock_start)}</select></label>
          <label class="field"><span>${esc(t('admin.until'))}</span><select id="aTo" ${d.lock_start ? '' : 'disabled'}>${opts(d.lock_end || d.lock_start)}</select></label>
        </div></div>
      <div class="a-block"><h4>${esc(t('admin.food'))}</h4>
        <select id="aFood"><option value="">${esc(t('admin.auto'))}</option>${K.foods.map(f => `<option value="${f.id}" ${d.food_lock === f.id ? 'selected' : ''}>${f.icon} ${esc(t('food.' + f.id))}</option>`).join('')}</select></div>
      <div class="a-block"><h4>${esc(t('admin.costs'))}</h4><div id="aCosts"></div>
        <button type="button" class="btn-text" data-a="addcost">${esc(t('admin.addLine'))}</button>
        <p class="a-sum"><span id="aSumL"></span><b id="aSum"></b></p></div>
      <div class="a-block"><label class="field" style="margin:0"><span>${esc(t('admin.note'))}</span><textarea id="aNote" maxlength="280" placeholder="${esc(t('admin.notePh'))}">${esc(d.note)}</textarea></label></div>
      <div class="a-actions">
        <button type="button" class="pill" data-a="save">${esc(t('admin.save'))}</button>
        <button type="button" class="pill pill-wa" data-a="share">${esc(t('admin.share'))}</button>
      </div>`;
    renderAdminAnswers(); renderAdminCosts();
    $('#aFrom').addEventListener('change', e => { d.lock_start = e.target.value; if (!d.lock_start) d.lock_end = ''; else if (!d.lock_end || SLOT_IX[d.lock_end] < SLOT_IX[d.lock_start]) d.lock_end = d.lock_start; renderAdmin(); });
    $('#aTo').addEventListener('change', e => { d.lock_end = e.target.value; });
    $('#aFood').addEventListener('change', e => { d.food_lock = e.target.value; });
    $('#aNote').addEventListener('input', e => { d.note = e.target.value; });
  }

  function renderAdminAnswers() {
    const el = $('#aAnswers'); if (!el) return;
    el.innerHTML = K.members.map(m => {
      const r = answerOf(m.id), n = r ? (r.slots || []).length : 0;
      const st = !hasAnswered(m.id) ? 'wait' : r.is_out ? 'out' : 'in';
      const food = r && r.food ? K.foods.find(f => f.id === r.food) : null;
      return `<div class="a-row">${avatar(m)}<div class="grow">${esc(L(m.name))}<small>${n ? n + ' ✓' : ''} ${food ? food.icon : ''}</small></div>
        <span class="st st-${st}">${esc(t('st.' + st))}</span>
        ${r ? `<button type="button" class="btn-text" data-a="clear" data-id="${m.id}">${esc(t('admin.clear'))}</button>` : ''}</div>`;
    }).join('');
  }
  function renderAdminCosts() {
    const el = $('#aCosts'); if (!el) return;
    el.innerHTML = S.draft.costs.map((c, i) => `<div class="a-cost">
      <input class="input" data-ci="${i}" data-cf="label" value="${esc(c.label)}" maxlength="40" placeholder="${esc(t('admin.what'))}" aria-label="${esc(t('admin.what'))}">
      <input class="input" data-ci="${i}" data-cf="amount" value="${esc(c.amount)}" inputmode="decimal" placeholder="0.000" aria-label="KD" dir="ltr">
      <button type="button" class="round round-sm" data-a="delcost" data-i="${i}" aria-label="${esc(t('admin.clear'))}">${cross}</button></div>`).join('');
    adminSum();
  }
  function adminSum() {
    const total = S.draft.costs.reduce((a, c) => a + (parseFloat(c.amount) || 0), 0), n = headcount(computePlan());
    $('#aSumL').textContent = `${t('cost.total')} KD ${kd(total)}, ${t('cost.split', { n })}`;
    $('#aSum').textContent = total ? `KD ${kd(total / n)}` : '';
  }
  body.addEventListener('input', e => {
    const i = e.target.dataset.ci; if (i == null) return;
    S.draft.costs[i][e.target.dataset.cf] = e.target.value; adminSum();
  });
  body.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a, d = S.draft;
    if (a === 'addcost') { d.costs.push({ label: '', amount: '' }); renderAdminCosts(); }
    if (a === 'delcost') { d.costs.splice(Number(b.dataset.i), 1); renderAdminCosts(); }
    if (a === 'clear' || a === 'clearall') {
      const id = a === 'clear' ? b.dataset.id : '*';
      if (!confirm(a === 'clear' ? t('admin.clearAsk', { name: L(MEMBER[id].first) }) : t('admin.clearAllAsk'))) return;
      await adminCall('kashta_admin_clear', { p_member: id });
    }
    if (a === 'save') {
      const costs = d.costs.map(c => ({ label: String(c.label || '').trim().slice(0, 40), amount: Math.round((parseFloat(c.amount) || 0) * 1000) / 1000 })).filter(c => c.label && c.amount > 0);
      const ok = await adminCall('kashta_admin_save', { p_patch: { lock_start: d.lock_start || null, lock_end: d.lock_start ? (d.lock_end || d.lock_start) : null, food_lock: d.food_lock || null, costs, note: d.note.trim() } });
      if (ok) toast(t('admin.saved'));
    }
    if (a === 'share') window.open('https://wa.me/?text=' + encodeURIComponent(summary()), '_blank', 'noopener');
  });
  async function adminCall(fn, args) {
    try {
      const res = await backend.rpc(fn, { p_pin: S.pin, ...args });
      if (res !== 'ok') { if (res === 'no' || res === 'locked') { S.pin = null; renderAdmin(); } toast(t('admin.' + (res === 'locked' ? 'locked' : 'no')), true); return false; }
      await load(); return true;
    } catch (err) { console.error(err); toast(t('err.save'), true); return false; }
  }

  function summary() {
    const plan = computePlan(), win = foodWinner(), sep = rtl() ? '، ' : ', ';
    const names = list => list.map(m => L(m.first)).join(sep);
    const waiting = K.members.filter(m => !hasAnswered(m.id));
    const lines = ['🏕 *Kashta Pro Max*', ''];
    if (plan) {
      const w = planWhen(plan);
      lines.push(`📅 ${t('wa.when')}: ${w.date}${sep}${w.time} (${t('kind.' + plan.kind)})`);
      lines.push(`✅ ${t('wa.in')} (${plan.going.length}): ${names(plan.going.map(id => MEMBER[id]))}`);
    } else lines.push(`📅 ${t('wa.when')}: ${t('wa.tbd')}`);
    if (waiting.length) lines.push(`⏳ ${t('wa.wait')}: ${names(waiting)}`);
    const food = K.foods.find(f => f.id === win);
    lines.push(`${food ? food.icon : '🍽'} ${t('wa.food')}: ${food ? t('food.' + food.id) : t('wa.tbd')}`);
    const costs = costLines();
    if (costs.length) lines.push(`💰 ${t('wa.cost')}: KD ${kd(costs.reduce((a, c) => a + Number(c.amount), 0) / headcount(plan))} ${t('cost.per')}`);
    if (S.state.note) lines.push(`📝 ${S.state.note}`);
    lines.push(`📍 ${t('wa.where')}: ${C.PLACE.maps}`, '', `👉 ${t('wa.link')}: ${C.SITE_URL}`);
    return lines.join('\n');
  }

  /* ---------- Go ---------- */
  renderStatic();
  initRules();
  initSky();
  requestAnimationFrame(() => document.body.classList.add('is-ready'));
  load();
  loadWeather();
  backend.listen(reloadSoon, n => { S.online = n; renderHero(); });
  setInterval(() => { if (!document.hidden) load(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  if (params.has('setup') || params.has('admin')) openAdmin();

  console.log('%cKashta Pro Max', 'font:700 28px -apple-system,system-ui;color:#d6bd94');
  console.log('Yes, the business guy built this. Found a bug? Bring it to the kashta. No work talk, though.');
})();
