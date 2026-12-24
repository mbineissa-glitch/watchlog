/* Kashta Pro Max: the setup planner. A top-down camp you can rearrange by dragging.
   Everyone can look at every saved layout; each person keeps one, saved under their name.
   Looking never blocks scrolling: things only move once you tap "Rearrange". */
(() => {
  'use strict';
  const A = window.KPM_APP, K = window.KPM;
  const host = document.getElementById('layBody');
  if (!A || !K.layout || !host) return;
  const { S, $, esc, t, L, nick, avatar, toast, store, MEMBER } = A;
  const LY = K.layout, [W, H] = LY.size, TY = LY.types;
  const MAX = 80, MIN_HIT = 46, SNAP = 5, DRAFT = 'kpm-lay-draft';
  const TRAY = ['chair', 'sofa', 'car', 'lantern', 'rug', 'fire', 'wind', 'izbah', 'grill', 'table', 'ice', 'box', 'lamp', 'torch'];
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const rad = d => d * Math.PI / 180;

  // Whatever comes back from the database is treated as untrusted: known things only, numbers only, sane ranges.
  function clean(list) {
    if (!Array.isArray(list)) return [];
    const count = {};
    return list.slice(0, MAX).map(o => {
      if (!o || !Object.prototype.hasOwnProperty.call(TY, o.t)) return null;
      const x = Number(o.x), y = Number(o.y);
      if (!isFinite(x) || !isFinite(y)) return null;
      count[o.t] = (count[o.t] || 0) + 1;
      if (count[o.t] > TY[o.t].max) return null;
      return { t: o.t, x: clamp(Math.round(x), 0, W), y: clamp(Math.round(y), 0, H), r: ((Math.round((Number(o.r) || 0) / 45) * 45) % 360 + 360) % 360, v: clamp(Math.round(Number(o.v) || 0), 0, 9) };
    }).filter(Boolean);
  }
  const PRE = { orig: clean(LY.original), claude: clean(LY.claude) }; // the two layouts that ship with the page
  const ORIG = PRE.orig;
  const copy = items => items.map(o => ({ ...o }));

  const U = { view: 'orig', picked: false, edit: false, items: [], sel: -1, hist: [], saved: new Map(), sig: null, busy: false, drag: null, me: S.me };
  const current = () => (U.edit ? U.items : PRE[U.view] || (U.saved.get(U.view) || {}).items || ORIG);

  /* ---------- Drawings: everything seen from above, facing up ---------- */
  const CAR = [['#f4f3ef', '#dcdad3'], ['#aeb3b9', '#8f949b'], ['#3a3d43', '#2a2c30']];
  const CHAIR = [['#ead9b4', '#c9b488'], ['#303034', '#17171a']];
  const draw = {
    rug: () => '<rect x="-150" y="-150" width="300" height="300" rx="8" fill="#3b3633"/><rect x="-150" y="-150" width="300" height="300" rx="8" fill="url(#lp-rug)"/><rect x="-141" y="-141" width="282" height="282" rx="4" fill="none" stroke="#cdb999" stroke-width="2.5" opacity=".5"/>',
    wind: () => '<rect x="-140" y="-7" width="280" height="14" rx="5" fill="#a5322d"/><rect x="-140" y="-7" width="280" height="14" rx="5" fill="url(#lp-stripe)"/>' +
      [-140, 0, 140].map(x => `<circle cx="${x}" r="9" fill="#d09a58" stroke="#70491f" stroke-width="2.5"/>`).join(''),
    sofa: () => '<rect x="-100" y="-44" width="200" height="88" rx="13" fill="#8f2a2a"/><rect x="-100" y="-44" width="200" height="88" rx="13" fill="url(#lp-sadu)"/>' +
      '<rect x="-100" y="-44" width="200" height="28" rx="11" fill="#b53c36"/><rect x="-100" y="-18" width="24" height="62" rx="9" fill="#b53c36"/><rect x="76" y="-18" width="24" height="62" rx="9" fill="#b53c36"/>' +
      '<path d="M0-14V42" stroke="#5c181a" stroke-width="2.5"/>',
    chair: v => {
      const c = CHAIR[v % 2], edge = v % 2 ? 'rgba(255,255,255,.3)' : c[1];
      return `<rect x="-30" y="-25" width="60" height="52" rx="13" fill="${c[1]}" stroke="${edge}" stroke-width="2"/><rect x="-21" y="-21" width="42" height="36" rx="9" fill="${c[0]}"/>` +
        `<rect x="-27" y="13" width="54" height="15" rx="7.5" fill="${c[0]}" stroke="${edge}" stroke-width="2"/>`;
    },
    fire: () => '<rect x="-48" y="-48" width="96" height="96" rx="13" fill="#19191b" stroke="#54545a" stroke-width="2.5"/><rect x="-33" y="-33" width="66" height="66" rx="9" fill="url(#lp-ember)"/>' +
      '<path d="M-33-11h66M-33 11h66M-11-33v66M11-33v66" stroke="#19191b" stroke-width="3.5" opacity=".7"/>',
    car: v => {
      const c = CAR[v % 3];
      return `<rect x="-40" y="-88" width="80" height="176" rx="24" fill="${c[0]}"/><rect x="-34" y="-52" width="68" height="100" rx="16" fill="#14171b"/><rect x="-29" y="-30" width="58" height="62" rx="9" fill="${c[1]}"/>` +
        `<rect x="-46" y="-44" width="9" height="13" rx="3" fill="${c[0]}"/><rect x="37" y="-44" width="9" height="13" rx="3" fill="${c[0]}"/>` +
        '<rect x="-33" y="-87" width="17" height="6" rx="3" fill="#ffe7a8"/><rect x="16" y="-87" width="17" height="6" rx="3" fill="#ffe7a8"/>' +
        '<rect x="-33" y="81" width="15" height="5" rx="2" fill="#e5483d"/><rect x="18" y="81" width="15" height="5" rx="2" fill="#e5483d"/>';
    },
    izbah: () => '<rect x="-65" y="-31" width="130" height="62" rx="8" fill="#b9824a"/><path d="M-65-10h130M-65 11h130" stroke="#8e5f31" stroke-width="2" opacity=".6"/>' +
      '<path d="M-38-13l-7-10" stroke="#e0b04a" stroke-width="6" stroke-linecap="round"/><circle cx="-38" cy="2" r="15" fill="#e0b04a" stroke="#9a6f1f" stroke-width="2.5"/>' +
      '<circle cx="2" cy="-2" r="13" fill="#f4f1ea" stroke="#3d6db3" stroke-width="2.5"/><circle cx="2" cy="-2" r="4" fill="#3d6db3"/>' +
      '<circle cx="34" cy="-13" r="6" fill="#f4f1ea"/><circle cx="48" cy="2" r="6" fill="#f4f1ea"/><circle cx="33" cy="14" r="6" fill="#f4f1ea"/>',
    grill: () => '<rect x="-55" y="-31" width="110" height="62" rx="9" fill="#9fa4ab"/><rect x="-46" y="-22" width="92" height="44" rx="5" fill="#222427"/><rect x="-32" y="-9" width="64" height="18" rx="9" fill="#ff7a2a" opacity=".45"/>' +
      '<path d="M-36-22v44M-24-22v44M-12-22v44M0-22v44M12-22v44M24-22v44M36-22v44" stroke="#8b9097" stroke-width="2.5"/>',
    table: () => '<rect x="-55" y="-31" width="110" height="62" rx="8" fill="#d3a56e"/><path d="M-55-10h110M-55 11h110" stroke="#a77a45" stroke-width="2" opacity=".6"/>' +
      '<rect x="-43" y="-19" width="40" height="38" rx="5" fill="#efe0c2"/><rect x="9" y="-19" width="16" height="16" rx="4" fill="#a8adb3"/><rect x="30" y="-19" width="16" height="16" rx="4" fill="#a8adb3"/><rect x="9" y="3" width="37" height="15" rx="4" fill="#7d8c5a"/>',
    ice: () => '<rect x="-42" y="-27" width="84" height="54" rx="10" fill="#e9dcc0"/><rect x="-34" y="-19" width="68" height="38" rx="6" fill="#f7efdb"/><rect x="-11" y="-4" width="22" height="8" rx="4" fill="#c9b78f"/>',
    box: () => '<rect x="-55" y="-35" width="110" height="70" rx="9" fill="#202124" stroke="rgba(255,255,255,.28)" stroke-width="2"/><rect x="-46" y="-26" width="56" height="52" rx="5" fill="#33353a"/>' +
      '<circle cx="31" cy="0" r="17" fill="#4d93d6"/><circle cx="31" cy="0" r="7" fill="#eaf3fc"/>',
    lamp: () => '<path d="M0 0V-50M0 0L43 25M0 0L-43 25" stroke="#c9cdd2" stroke-width="5" stroke-linecap="round"/><circle r="14" fill="#f7f1e2" stroke="#8d9299" stroke-width="2.5"/><circle r="6.5" fill="#fff8dc"/>',
    torch: () => '<circle r="12" fill="#33251a" stroke="#9a784e" stroke-width="2.5"/><circle r="6.5" fill="#ffc35c"/>',
    lantern: () => '<circle r="10.5" fill="#2a2018" stroke="#e0b04a" stroke-width="2.5"/><circle r="4.8" fill="#ffe09a"/>'
  };

  const BG = `<defs>
      <radialGradient id="lp-sand" cx="50%" cy="54%" r="72%"><stop offset="0" stop-color="#c79b6b"/><stop offset=".5" stop-color="#a47850"/><stop offset="1" stop-color="#5d412b"/></radialGradient>
      <radialGradient id="lp-glow"><stop offset="0" stop-color="#ffbe73" stop-opacity=".5"/><stop offset=".42" stop-color="#ff9a3c" stop-opacity=".2"/><stop offset="1" stop-color="#ff9a3c" stop-opacity="0"/></radialGradient>
      <radialGradient id="lp-ember"><stop offset="0" stop-color="#fff2bd"/><stop offset=".35" stop-color="#ffb347"/><stop offset=".75" stop-color="#ff6a1f"/><stop offset="1" stop-color="#7a2408"/></radialGradient>
      <pattern id="lp-sadu" width="26" height="26" patternUnits="userSpaceOnUse"><path d="M13 3l10 10-10 10L3 13z" fill="none" stroke="#f3dfc8" stroke-width="1.8" opacity=".75"/><circle cx="13" cy="13" r="2.2" fill="#f3dfc8" opacity=".75"/></pattern>
      <pattern id="lp-stripe" width="18" height="18" patternUnits="userSpaceOnUse"><rect width="6" height="18" fill="#5e1719"/><rect x="12" width="3" height="18" fill="#e0b45c"/></pattern>
      <pattern id="lp-rug" width="22" height="22" patternUnits="userSpaceOnUse"><rect width="11" height="22" fill="#4d4642"/><rect x="11" width="3" height="22" fill="#6a5f55"/></pattern>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#lp-sand)"/>
    <g fill="none" stroke="#3f2a1a" stroke-linecap="round" opacity=".3">
      <rect x="22" y="16" width="${W - 44}" height="${H - 32}" rx="150" stroke-width="5" stroke-dasharray="2 13"/>
      <rect x="34" y="28" width="${W - 68}" height="${H - 56}" rx="140" stroke-width="5" stroke-dasharray="2 13"/>
      <path d="M190 742c60-14 130-14 200 0M770 760c70-16 150-14 230 2M880 96c50-10 110-10 170 0M150 108c40-9 90-9 130 0" stroke-width="3" opacity=".7"/>
    </g>`;
  const ICON = {
    rot: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
    dup: '<rect x="9" y="9" width="11" height="11" rx="3"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>',
    del: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    undo: '<path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>'
  };
  const icon = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
  const SPARK = '<span class="lay-star lay-ai" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 3.5v17M3.5 12h17M6 6l12 12M18 6 6 18"/></svg></span>';

  const order = items => items.map((_, i) => i).sort((a, b) => (TY[items[a].t].z - TY[items[b].t].z) || a - b);
  const place = it => `translate(${it.x} ${it.y}) rotate(${it.r})`;
  function itemG(it, i) {
    const T = TY[it.t];
    // the shadow keeps falling the same way however the thing is turned
    const shade = T.z && !T.glow ? `<g transform="rotate(${-it.r}) translate(6 9) rotate(${it.r})" opacity=".3"><rect x="${-T.w / 2}" y="${-T.h / 2}" width="${T.w}" height="${T.h}" rx="${Math.min(T.w, T.h) * .22}"/></g>` : '';
    return `<g data-i="${i}" transform="${place(it)}">${shade}${draw[it.t](it.v || 0)}</g>`;
  }
  function drawItems() {
    const items = current(), a = $('#layItems'), g = $('#layGlows');
    if (!a) return;
    a.innerHTML = order(items).map(i => itemG(items[i], i)).join('');
    g.innerHTML = items.map((it, i) => (TY[it.t].glow ? `<circle data-g="${i}" cx="${it.x}" cy="${it.y}" r="${TY[it.t].glow}" fill="url(#lp-glow)"/>` : '')).join('');
    ring();
  }
  function ring() {
    const r = $('#layRing'), it = U.edit ? U.items[U.sel] : null;
    if (!r) return;
    if (!it) return r.setAttribute('visibility', 'hidden');
    const T = TY[it.t], w = Math.max(T.w, 44) + 22, h = Math.max(T.h, 44) + 22;
    r.setAttribute('x', -w / 2); r.setAttribute('y', -h / 2); r.setAttribute('width', w); r.setAttribute('height', h);
    r.setAttribute('transform', place(it)); r.setAttribute('visibility', 'visible');
  }

  /* ---------- Section ---------- */
  const viewBtn = () => (S.me && U.view === S.me && U.saved.has(S.me) ? 'lay.editMine' : 'lay.rearrange');

  function board() {
    const ids = [...U.saved.keys()].sort((a, b) => (b === S.me) - (a === S.me) || (U.saved.get(a).at < U.saved.get(b).at ? 1 : -1));
    const chip = (id, inner) => `<button type="button" class="lay-chip ${U.view === id ? 'is-on' : ''}" data-l="view" data-id="${id}" aria-pressed="${U.view === id}">${inner}</button>`;
    return `<div class="lay-board">${chip('orig', `<span class="lay-star" aria-hidden="true">★</span>${esc(t('lay.orig'))}`)}${chip('claude', SPARK + esc(t('lay.ai')))}${
      ids.map(id => chip(id, `${avatar(MEMBER[id])}${esc(id === S.me ? t('lay.yours') : nick(MEMBER[id]))}`)).join('')}</div>`;
  }

  function caption() {
    const el = $('#layCap'), items = current();
    if (!el) return;
    const seats = items.reduce((n, o) => n + (TY[o.t].seats || 0), 0), cars = items.filter(o => o.t === 'car').length, m = K.members.length;
    let who;
    let say = verdict(items);
    if (U.edit) who = `${S.me ? avatar(MEMBER[S.me]) : ''}<b>${esc(t('lay.mine'))}</b><span class="chip-s is-hot">${esc(t('lay.unsaved'))}</span>`;
    else if (U.view === 'claude') { who = `${SPARK}<b>${esc(t('lay.aiBy'))}</b><span class="chip-s is-hot">${esc(t('lay.aiTag'))}</span>`; say = t('lay.v.claude'); }
    else if (U.view === 'orig') {
      say = t('lay.v.orig');
      const by = MEMBER[LY.originalBy];
      who = `${by ? avatar(by) : ''}<b>${esc(by ? t('lay.origBy', { name: nick(by) }) : t('lay.orig'))}</b><span class="chip-s">${esc(t('lay.orig'))}</span>`;
    } else {
      const by = MEMBER[U.view];
      who = `${avatar(by)}<b>${esc(t('lay.by', { name: nick(by) }))}</b>${U.view === S.me ? `<span class="chip-s is-ok">${esc(t('lay.yours'))}</span>` : ''}`;
    }
    el.innerHTML = `${who}<span class="lay-stats">${esc(t('lay.stats', { c: cars, s: seats, m }))}</span><span class="lay-verdict">${esc(say)}</span>`;
  }

  // One line of judgement on whatever is on the board. The first rule that fits wins.
  function verdict(items) {
    const of = k => items.filter(o => o.t === k), far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const fires = of('fire'), cars = of('car'), rugs = of('rug'), sit = items.filter(o => TY[o.t].seats), m = K.members.length;
    if (!fires.length) return t('lay.v.nofire');
    if (cars.some(c => rugs.some(r => Math.abs(c.x - r.x) < 150 && Math.abs(c.y - r.y) < 150))) return t('lay.v.rugcar');
    if (!cars.length) return t('lay.v.nocars');
    if (cars.length >= 8) return t('lay.v.dealer', { c: cars.length, m });
    if (!of('izbah').length) return t('lay.v.noizbah');
    if (sit.reduce((n, o) => n + TY[o.t].seats, 0) < m) return t('lay.v.standing');
    if (of('chair').some(c => fires.every(f => far(c, f) > 430) && sit.every(s => s === c || far(c, s) > 210))) return t('lay.v.lonely');
    return t('lay.v.ok');
  }

  function selBar() {
    const el = $('#laySel'), it = U.items[U.sel];
    if (!el) return;
    const btn = (a, k, cls = '') => `<button type="button" class="lay-ic ${cls}" data-l="${a}" aria-label="${esc(t('lay.' + k))}" title="${esc(t('lay.' + k))}">${icon(a)}</button>`;
    const undo = `<button type="button" class="lay-ic" data-l="undo" aria-label="${esc(t('lay.undo'))}" title="${esc(t('lay.undo'))}" ${U.hist.length ? '' : 'disabled'}>${icon('undo')}</button>`;
    el.className = 'lay-sel' + (it ? '' : ' is-empty');
    el.innerHTML = it ? `<b>${esc(L(TY[it.t].name))}</b>${btn('rot', 'rotate')}${btn('dup', 'dup')}${btn('del', 'del', 'is-del')}${undo}` : `<span>${esc(t('lay.pick'))}</span>${undo}`;
  }

  function render() {
    const tools = U.edit
      ? `<div class="lay-sel" id="laySel"></div>
         <p class="lay-add-h">${esc(t('lay.add'))}</p>
         <div class="lay-tray">${TRAY.map(k => { const s = Math.max(TY[k].w, TY[k].h) / 2 + 8;
           return `<button type="button" class="lay-add" data-l="add" data-t="${k}"><svg viewBox="${-s} ${-s} ${s * 2} ${s * 2}" aria-hidden="true">${draw[k](0)}</svg><span>${esc(L(TY[k].name))}</span></button>`; }).join('')}</div>
         <div class="lay-actions"><button type="button" class="pill" data-l="save">${esc(t('lay.save'))}</button><button type="button" class="pill pill-ghost" data-l="cancel">${esc(t('lay.cancel'))}</button></div>
         <p class="lay-restart"><button type="button" class="btn-text" data-l="restart">${esc(t('lay.restart'))}</button></p>`
      : `<div class="lay-actions"><button type="button" class="pill" data-l="edit">${esc(t(viewBtn()))}</button></div>`;
    host.innerHTML = `<div class="lay">${U.edit ? '' : board()}
      <div class="lay-stage ${U.edit ? 'is-edit' : ''}" id="layStage"${U.edit ? ' tabindex="0"' : ''}>
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('lay.title'))}">${BG}<g id="layItems"></g><g id="layGlows"></g>
          <rect id="layRing" rx="16" fill="none" stroke="#ff9a3c" stroke-width="2.5" stroke-dasharray="7 6" vector-effect="non-scaling-stroke" visibility="hidden"/></svg>
      </div>
      <div class="lay-cap" id="layCap"></div>${tools}</div>`;
    U.me = S.me;
    drawItems(); caption(); selBar();
    const on = host.querySelector('.lay-chip.is-on');
    if (on && on.scrollIntoView && on.offsetLeft > host.clientWidth * .6) on.parentNode.scrollLeft = on.offsetLeft - 40;
  }
  // The page calls this whenever the answers change. Only who you are matters here.
  function live() { if (U.me !== S.me && !U.edit) render(); else if (U.me !== S.me) { U.me = S.me; caption(); } }

  /* ---------- Changing things ---------- */
  const snap = () => JSON.stringify(U.items);
  function commit(before) {
    if (before !== undefined) { U.hist.push(before); if (U.hist.length > 40) U.hist.shift(); }
    store.set(DRAFT, JSON.stringify({ items: U.items }));
  }
  function fit(it) { // keep the whole thing on the board, however it's turned
    const T = TY[it.t], a = rad(it.r);
    const ex = Math.abs(T.w / 2 * Math.cos(a)) + Math.abs(T.h / 2 * Math.sin(a)), ey = Math.abs(T.w / 2 * Math.sin(a)) + Math.abs(T.h / 2 * Math.cos(a));
    it.x = clamp(it.x, Math.min(ex, W / 2), Math.max(W - ex, W / 2));
    it.y = clamp(it.y, Math.min(ey, H / 2), Math.max(H - ey, H / 2));
  }
  const redraw = () => { drawItems(); caption(); selBar(); };
  function startEdit(from) { U.items = copy(from); U.edit = true; U.sel = -1; U.hist = []; commit(); render(); }
  function stopEdit() { U.edit = false; U.sel = -1; U.hist = []; U.drag = null; store.del(DRAFT); }

  async function save(btn) {
    if (!S.me) return A.askWho();
    if (U.busy) return;
    U.busy = true; btn.disabled = true; btn.textContent = t('lay.saving');
    try {
      const items = clean(U.items);
      await A.saveLayout({ member_id: S.me, items });
      U.saved.set(S.me, { items, at: new Date().toISOString() });
      U.sig = null; U.view = S.me; U.picked = true;
      stopEdit(); render(); toast(t('lay.saved'));
    } catch (e) {
      console.error(e); toast(t('err.save'), true);
      btn.disabled = false; btn.textContent = t('lay.save');
    }
    U.busy = false;
  }

  function act(a, b) {
    if (a === 'view') { U.view = b.dataset.id; U.picked = true; return render(); }
    if (a === 'edit') return startEdit(current());
    if (!U.edit) return;
    if (a === 'save') return save(b);
    if (a === 'cancel') {
      if (U.hist.length && b.dataset.sure !== '1') { // changes to lose: the button asks, a second tap confirms
        b.dataset.sure = '1'; b.textContent = t('lay.cancelAsk'); b.classList.add('is-sure');
        setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = t('lay.cancel'); b.classList.remove('is-sure'); } }, 3500);
        return;
      }
      stopEdit(); return render();
    }
    const before = snap(), it = U.items[U.sel];
    if (a === 'restart') { U.items = copy(ORIG); U.sel = -1; }
    else if (a === 'undo') { if (!U.hist.length) return; U.items = clean(JSON.parse(U.hist.pop())); U.sel = -1; commit(); return redraw(); }
    else if (a === 'add' || a === 'dup') {
      const k = a === 'add' ? b.dataset.t : it && it.t;
      if (!k) return;
      if (U.items.length >= MAX) return toast(t('lay.full'));
      const n = U.items.filter(o => o.t === k).length;
      if (n >= TY[k].max) return toast(t('lay.max'));
      const fresh = a === 'dup' ? { ...it, x: it.x + 34, y: it.y + 34, v: (it.v || 0) + 1 } : { t: k, x: W / 2 + ((n % 5) - 2) * 30, y: H / 2 + 20 + (n % 3) * 26, r: 0, v: n };
      fit(fresh); U.items.push(fresh); U.sel = U.items.length - 1;
      const st = $('#layStage');
      if (a === 'add' && st && st.getBoundingClientRect().top < 60) st.scrollIntoView({ behavior: A.reduceMotion ? 'auto' : 'smooth', block: 'start' });
    }
    else if (!it) return;
    else if (a === 'rot') { it.r = (it.r + 45) % 360; fit(it); }
    else if (a === 'del') { U.items.splice(U.sel, 1); U.sel = -1; }
    else return;
    commit(before); redraw();
  }

  /* ---------- Finger and mouse ---------- */
  function point(src) {
    const r = host.querySelector('#layStage svg').getBoundingClientRect();
    return { x: (src.clientX - r.left) * W / r.width, y: (src.clientY - r.top) * H / r.height, k: r.width / W };
  }
  // What's under the finger. A real hit beats a near miss, and the smaller thing wins, so a chair on the rug is the chair.
  function hit(p) {
    const pad = MIN_HIT / p.k / 2;
    let best = -1, score = Infinity;
    U.items.forEach((it, i) => {
      const T = TY[it.t], a = rad(it.r), dx = p.x - it.x, dy = p.y - it.y;
      const lx = Math.abs(dx * Math.cos(a) + dy * Math.sin(a)), ly = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a));
      const hw = T.w / 2, hh = T.h / 2;
      if (lx > Math.max(hw, pad) || ly > Math.max(hh, pad)) return;
      const s = lx <= hw && ly <= hh ? T.w * T.h - T.z - i * 1e-3 : 1e9 + Math.hypot(dx, dy);
      if (s < score) { score = s; best = i; }
    });
    return best;
  }
  function down(e, touch) {
    if (!U.edit || U.drag || !e.target.closest || !e.target.closest('#layStage')) return;
    if (touch ? e.touches.length > 1 : e.button) return;
    const src = touch ? e.changedTouches[0] : e, p = point(src), i = hit(p);
    if (i < 0) return; // bare sand: the page scrolls as usual
    e.preventDefault();
    if (!touch) $('#layStage').focus({ preventScroll: true });
    if (U.sel !== i) { U.sel = i; ring(); selBar(); }
    const it = U.items[i];
    U.drag = { i, id: touch ? src.identifier : -1, ox: p.x - it.x, oy: p.y - it.y, sx: src.clientX, sy: src.clientY, moved: false, before: snap(),
      g: host.querySelector(`#layItems [data-i="${i}"]`), glow: host.querySelector(`#layGlows [data-g="${i}"]`) };
  }
  function move(e, touch) {
    const d = U.drag;
    if (!d) return;
    const src = touch ? [...e.changedTouches].find(x => x.identifier === d.id) : e;
    if (!src) return;
    if (e.cancelable) e.preventDefault();
    if (!d.moved && Math.hypot(src.clientX - d.sx, src.clientY - d.sy) < 5) return;
    if (!d.moved) { d.moved = true; $('#layStage').classList.add('is-drag'); }
    const p = point(src), it = U.items[d.i];
    it.x = p.x - d.ox; it.y = p.y - d.oy; fit(it);
    if (d.g) d.g.setAttribute('transform', `translate(${it.x.toFixed(1)} ${it.y.toFixed(1)}) rotate(${it.r})`);
    if (d.glow) { d.glow.setAttribute('cx', it.x.toFixed(1)); d.glow.setAttribute('cy', it.y.toFixed(1)); }
    ring();
  }
  function up(e) {
    const d = U.drag;
    if (!d) return;
    if (e && e.changedTouches && d.id >= 0 && ![...e.changedTouches].some(x => x.identifier === d.id)) return;
    U.drag = null;
    const st = $('#layStage');
    if (st) st.classList.remove('is-drag');
    if (!d.moved) return;
    const it = U.items[d.i];
    it.x = Math.round(it.x / SNAP) * SNAP; it.y = Math.round(it.y / SNAP) * SNAP; fit(it);
    commit(d.before); redraw();
  }

  host.addEventListener('touchstart', e => down(e, true), { passive: false });
  host.addEventListener('touchmove', e => move(e, true), { passive: false });
  host.addEventListener('touchend', up);
  host.addEventListener('touchcancel', up);
  host.addEventListener('mousedown', e => down(e, false));
  window.addEventListener('mousemove', e => move(e, false));
  window.addEventListener('mouseup', up);
  host.addEventListener('click', e => {
    const b = e.target.closest('[data-l]');
    if (b) return act(b.dataset.l, b);
    if (!e.target.closest('#layStage')) return;
    if (!U.edit) return toast(t('lay.viewHint', { btn: t(viewBtn()) }));
    if (U.sel >= 0 && hit(point(e)) < 0) { U.sel = -1; ring(); selBar(); }
  });
  host.addEventListener('keydown', e => {
    if (!U.edit || !e.target.closest('#layStage')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return act('undo'); }
    const it = U.items[U.sel], dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!it) return;
    if (dir) {
      e.preventDefault();
      const before = snap(), step = e.shiftKey ? 25 : 5;
      it.x += dir[0] * step; it.y += dir[1] * step; fit(it); commit(before); return redraw();
    }
    if (e.key === 'r' || e.key === 'R') return act('rot');
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return act('del'); }
    if (e.key === 'Escape') { U.sel = -1; ring(); selBar(); }
  });

  /* ---------- Saved layouts ---------- */
  async function refresh() {
    try {
      const rows = await A.layouts(), m = new Map();
      rows.forEach(r => {
        if (!MEMBER[r.member_id]) return;
        const items = clean(r.items);
        if (items.length) m.set(r.member_id, { items, at: String(r.updated_at || '') });
      });
      const sig = JSON.stringify([...m]);
      if (sig === U.sig) return;
      U.sig = sig; U.saved = m;
      if (!U.picked) U.view = S.me && m.has(S.me) ? S.me : 'orig'; // open on your own, if you have one
      if (!PRE[U.view] && !m.has(U.view)) U.view = 'orig';
      if (!U.edit) render();
    } catch (e) { console.error(e); }
  }

  /* ---------- Start ---------- */
  try { // back from a reload in the middle of rearranging: carry on where they were
    const d = JSON.parse(store.get(DRAFT) || 'null'), items = d && clean(d.items);
    if (items && items.length) { U.items = items; U.edit = true; }
  } catch { /* no draft */ }
  window.KPM_LAYOUT_UI = { render, live };
  render();
  refresh();
  A.listenLayouts(() => refresh());
  setInterval(() => { if (!document.hidden) refresh(); }, 45000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
