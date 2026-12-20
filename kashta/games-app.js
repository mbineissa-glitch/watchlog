/* Kashta Pro Max: the after-dark games (spin the wheel, the knockout).
   Locked behind a countdown until 9 pm on kashta day. Everyone sees them open; only the host
   (the organizer, signed in with the PIN) can spin or score. Everything is kept on the host's phone. */
(() => {
  'use strict';
  const A = window.KPM_APP;
  if (!A) return;
  const { S, K, $, esc, t, L, nick, avatar, store, params, DEMO, reduceMotion, SLOTS, MEMBER, weekday, dayMonth } = A;
  const G = K.games;
  const SEG = 360 / G.wheel.length;
  const CATS = G.quiz;
  const rand = n => Math.floor(Math.random() * n);
  const shuffle = arr => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const load = (k, d) => { try { return JSON.parse(store.get(k)) || d; } catch { return d; } };
  const keep = (k, v) => store.set(k, JSON.stringify(v));

  // UI state. W and KO are saved on this phone so a reload at the fire loses nothing.
  const U = { tab: 'wheel', sel: null, armed: false, tap: { id: null, at: 0 }, last: null, busy: false, reveal: false, openShown: null, timer: 0 };
  let W = load('kpm-wheel', { rot: 0, order: [], res: {} });
  let KO = load('kpm-ko', null);
  const saveW = () => keep('kpm-wheel', W);
  const saveKO = () => (KO ? keep('kpm-ko', KO) : store.del('kpm-ko'));

  /* ---------- When do the games open ---------- */
  const isHost = () => !!S.pin;
  const day = () => { const s = S.state && S.state.lock_start && SLOTS.find(x => x.id === S.state.lock_start); return s ? s.day.date : G.defaultDay; };
  const openAt = () => Date.parse(`${day()}T${String(G.openHour).padStart(2, '0')}:00:00+03:00`);
  const preview = () => isHost() && store.get('kpm-gprev') === '1';
  const isOpen = () => Date.now() >= openAt() || preview() || (DEMO && params.has('games'));

  /* ---------- Drawings ---------- */
  function wheelSvg(used = new Set()) {
    const r = 150, pt = a => [Math.sin(a * Math.PI / 180) * r, -Math.cos(a * Math.PI / 180) * r];
    const slices = G.wheel.map((w, i) => {
      const a0 = i * SEG, a1 = a0 + SEG, [x0, y0] = pt(a0), [x1, y1] = pt(a1), mid = a0 + SEG / 2;
      const tone = w.good ? (i % 4 === 1 ? '#e2c89c' : '#cdb084') : (i % 4 === 0 ? '#2a2a2d' : '#1f1f22');
      return `<g class="w-slice ${used.has(w.id) ? 'is-used' : ''}">
        <path d="M0 0L${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}Z" fill="${tone}"/>
        <text transform="rotate(${mid - 90}) translate(92 0)${mid > 180 ? ' rotate(180)' : ''}" text-anchor="middle" dominant-baseline="central" fill="${w.good ? '#2a1a08' : '#f5f5f7'}">${esc(L(w.short))}</text>
      </g>`;
    }).join('');
    return `<svg viewBox="-160 -160 320 320" aria-hidden="true"><circle r="156" fill="#0b0b0c"/>${slices}<circle r="150" fill="none" stroke="rgba(255,255,255,.08)"/></svg>`;
  }
  const bracketSvg = `<svg viewBox="0 0 320 240" aria-hidden="true" fill="none" stroke="#d6bd94" stroke-width="3" stroke-linecap="round">
    ${[30, 80, 140, 190].map(y => `<rect x="20" y="${y - 14}" width="80" height="28" rx="8" fill="#4a4237" stroke="none"/>`).join('')}
    ${[55, 165].map(y => `<rect x="130" y="${y - 14}" width="80" height="28" rx="8" fill="#5c5141" stroke="none"/>`).join('')}
    <rect x="236" y="96" width="70" height="28" rx="8" fill="#ff9a3c" stroke="none"/>
    <path d="M100 30h12v50h-12M112 55h18M100 140h12v50h-12M112 165h18M210 55h12v110h-12M222 110h14"/></svg>`;

  /* ---------- Section ---------- */
  function render() {
    const el = $('#gamesBody');
    if (!el || U.busy) return;
    U.openShown = isOpen(); U.dayShown = day();
    clearInterval(U.timer);
    el.innerHTML = (U.openShown ? openView() : lockedView()) + hostBar();
    if (!U.openShown) { tickCount(); U.timer = setInterval(tickCount, 1000); }
    else if (U.tab === 'wheel') paintWheel();
  }
  // Called when the answers or the organizer's choices change: only redraw if the opening time moved past us.
  function live() { if (U.openShown !== null && (isOpen() !== U.openShown || (!U.openShown && day() !== U.dayShown))) render(); }

  function lockedView() {
    const d = day();
    const unit = k => `<div><b id="gc-${k}">00</b><span>${esc(t('games.' + k))}</span></div>`;
    const card = (art, k) => `<article class="g-card"><div class="g-art">${art}</div>
      <span class="g-lock">${A.lock}<span>${esc(t('games.locked'))}</span></span>
      <div class="g-copy"><h3>${esc(t('games.' + k))}</h3><p>${esc(t('games.' + k + '.d'))}</p></div></article>`;
    return `<div class="g-count">
        <p class="g-tease">${esc(t('games.tease'))}</p>
        <div class="g-digits" dir="ltr">${unit('d')}${unit('h')}${unit('m')}${unit('s')}</div>
        <p class="g-opens">${esc(t('games.opens', { day: `${weekday(d)} ${dayMonth(d)}` }))}</p>
      </div>
      <div class="g-cards">${card(wheelSvg(), 'wheel')}${card(bracketSvg, 'ko')}</div>`;
  }
  function tickCount() {
    const left = Math.max(0, openAt() - Date.now());
    if (!left) { render(); return; }
    const s = Math.floor(left / 1000), v = { d: Math.floor(s / 86400), h: Math.floor(s / 3600) % 24, m: Math.floor(s / 60) % 60, s: s % 60 };
    Object.entries(v).forEach(([k, n]) => { const b = $('#gc-' + k); if (b) b.textContent = String(n).padStart(2, '0'); });
  }

  function hostBar() {
    if (!isHost()) return '';
    const early = Date.now() < openAt();
    return `<div class="g-host"><span>${esc(t('games.hostOn'))}</span>
      ${early ? `<button type="button" data-g="preview">${esc(t(preview() ? 'games.relock' : 'games.preview'))}</button>` : ''}
      <button type="button" data-g="hostoff">${esc(t('games.hostOff'))}</button></div>`;
  }

  function openView() {
    const tab = (k, label) => `<button type="button" role="tab" aria-selected="${U.tab === k}" data-g="tab" data-k="${k}"><b>${esc(t(label))}</b></button>`;
    return `<div class="seg g-tabs" role="tablist">${tab('wheel', 'games.wheel')}${tab('ko', 'games.ko')}</div>
      <div id="gPane">${U.tab === 'wheel' ? wheelView() : koView()}</div>`;
  }
  const paneOnly = () => { const p = $('#gPane'); if (!p) return render(); p.innerHTML = U.tab === 'wheel' ? wheelView() : koView(); if (U.tab === 'wheel') paintWheel(); };

  /* ---------- Spin the wheel ---------- */
  const usedSlots = () => new Set(Object.values(W.res));
  const slotById = id => G.wheel.find(w => w.id === id);

  function wheelView() {
    const used = usedSlots(), host = isHost();
    const people = K.members, left = G.wheel.filter(w => !used.has(w.id)).length;
    const allDone = people.every(m => W.res[m.id]) || !left;
    let h = `<div class="wheel-box">
        <div class="wheel"><div class="wheel-disc" id="wDisc" style="transform:rotate(${W.rot}deg)">${wheelSvg(used)}</div>
        <span class="wheel-pin" aria-hidden="true"></span><span class="wheel-hub ${U.armed ? 'is-armed' : ''}" id="wHub" aria-hidden="true"></span></div>
      </div>`;
    if (!host) return h + `<p class="g-note">${esc(t('games.watch.wheel'))}</p>`;
    if (!allDone) {
      h += `<div class="who g-who"><h3>${esc(t('wheel.who'))}</h3><p class="who-hint">${esc(t('wheel.pick'))}</p>
        <div class="who-faces">${people.map(m => `<button type="button" class="face-btn g-face ${U.sel === m.id ? 'is-sel' : ''} ${W.res[m.id] ? 'is-done' : ''}"
          data-g="wpick" data-id="${m.id}" ${W.res[m.id] ? 'disabled' : ''}>${avatar(m)}<span>${esc(nick(m))}</span></button>`).join('')}</div></div>
        <button type="button" class="pill g-spin" data-g="spin" ${U.sel ? '' : 'disabled'}>${esc(t('wheel.spin'))}</button>`;
    }
    if (U.last) h += resultCard(U.last.id, U.last.slot);
    if (allDone) h += `<p class="g-note g-done">${esc(t('wheel.done'))}</p>`;
    if (W.order.length) {
      h += `<div class="g-list"><h3>${esc(t('wheel.results'))}</h3>${W.order.map(id => {
        const w = slotById(W.res[id]);
        return w ? `<div class="g-row">${avatar(MEMBER[id])}<div class="grow"><b>${esc(nick(MEMBER[id]))}</b><span>${esc(L(w.text))}</span></div>
          <span class="chip-s ${w.good ? 'is-ok' : 'is-no'}">${esc(t(w.good ? 'wheel.good' : 'wheel.bad'))}</span></div>` : '';
      }).join('')}</div>
      <p class="g-reset"><button type="button" class="btn-text" data-g="wreset">${esc(t('wheel.reset'))}</button></p>`;
    }
    return h;
  }
  function resultCard(id, slot) {
    const m = MEMBER[id], w = slotById(slot);
    if (!m || !w) return '';
    return `<div class="w-result ${w.good ? 'is-good' : 'is-bad'}" id="wResult">
      <div class="wr-top">${avatar(m, 'av av-lg')}<div><b>${esc(L(m.name))}</b>
        <span class="chip-s ${w.good ? 'is-ok' : 'is-no'}">${esc(t(w.good ? 'wheel.good' : 'wheel.bad'))}</span></div></div>
      <p class="wr-text">${esc(L(w.text))}</p></div>`;
  }
  function paintWheel() { const hub = $('#wHub'); if (hub) hub.classList.toggle('is-armed', U.armed); }

  function spin() {
    const id = U.sel;
    if (!id || W.res[id] || U.busy) return;
    const used = usedSlots(), left = G.wheel.filter(w => !used.has(w.id));
    if (!left.length) return;
    let pool;
    if (U.armed && id === G.cheatTarget) {
      const bad = left.filter(w => !w.good);
      pool = bad.length ? bad : left;
    } else {
      const good = left.filter(w => w.good), bad = left.filter(w => !w.good);
      pool = good.length && bad.length ? (Math.random() < 0.5 ? good : bad) : left; // a fair 50/50 while both are left
    }
    const pick = pool[rand(pool.length)], i = G.wheel.indexOf(pick);
    const jitter = (Math.random() - 0.5) * SEG * 0.6;
    const want = ((360 - (i + 0.5) * SEG + jitter) % 360 + 360) % 360;
    const from = W.rot, delta = ((want - (from % 360)) % 360 + 360) % 360;
    const to = from + 360 * (reduceMotion ? 1 : 6) + delta, ms = reduceMotion ? 700 : 5400;

    U.busy = true; U.last = null;
    const disc = $('#wDisc'), btn = $('[data-g="spin"]');
    $$g('.g-face').forEach(b => (b.disabled = true));
    if (btn) { btn.disabled = true; btn.textContent = t('wheel.spinning'); }
    const old = $('#wResult'); if (old) old.remove();
    disc.style.transition = `transform ${ms}ms cubic-bezier(.12,.64,.1,1)`;
    requestAnimationFrame(() => { disc.style.transform = `rotate(${to}deg)`; });
    setTimeout(() => {
      W.rot = to % 360; W.res[id] = pick.id; W.order.push(id); saveW();
      if (id === G.cheatTarget) U.armed = false;
      U.last = { id, slot: pick.id }; U.sel = null; U.busy = false;
      if (navigator.vibrate) navigator.vibrate(pick.good ? [20, 40, 20] : 60);
      paneOnly();
      const card = $('#wResult'); if (card) card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    }, ms + 120);
  }
  const $$g = s => [...document.querySelectorAll(s)];

  /* ---------- The knockout ---------- */
  const roundName = n => (n === 2 ? t('ko.final') : n <= 4 ? t('ko.semi') : t('ko.round', { n: KO.rounds.length }));
  const freeIn = c => c.qs.map((_, i) => i).filter(i => !KO.used.includes(`${c.id}:${i}`));

  function newRound(players) {
    let list = shuffle(players), bye = null;
    if (list.length % 2) {
      const fresh = list.filter(id => !KO.hadBye.includes(id));
      bye = (fresh.length ? fresh : list)[rand((fresh.length ? fresh : list).length)];
      list = list.filter(id => id !== bye);
      KO.hadBye.push(bye);
    }
    const duels = [];
    for (let i = 0; i < list.length; i += 2) duels.push({ a: list[i], b: list[i + 1], w: null, d: null });
    KO.rounds.push({ size: players.length, duels, bye });
    KO.cur = null;
  }
  const round = () => KO.rounds[KO.rounds.length - 1];
  const duel = () => (KO.cur == null ? null : round().duels[KO.cur]);

  // Best of three, then sudden death: the first point after a 3-question tie wins.
  function outcome(hist) {
    let a = 0, b = 0;
    for (let k = 0; k < hist.length; k++) {
      if (hist[k] === 0) a++;
      if (hist[k] === 1) b++;
      if (k < 3) { if (Math.abs(a - b) > 2 - k) return { a, b, w: a > b ? 0 : 1 }; }
      else if (hist[k] !== -1) return { a, b, w: hist[k] };
    }
    return { a, b, w: null, sudden: hist.length >= 3 };
  }

  function pickCategory() {
    let ok = CATS.filter(c => freeIn(c).length >= 3);
    if (!ok.length) { KO.used = []; ok = CATS; }
    const fresh = ok.filter(c => c.id !== KO.lastCat);
    return (fresh.length ? fresh : ok)[rand((fresh.length ? fresh : ok).length)].id;
  }
  // Any unused question from the categories picked at the start; starts over if they all run out.
  function drawQuestion() {
    const picked = CATS.filter(c => (KO.cats || CATS.map(x => x.id)).includes(c.id));
    const pool = picked.flatMap(c => freeIn(c).map(i => [c, i]));
    if (!pool.length) { KO.used = KO.used.filter(u => !picked.some(c => u.startsWith(c.id + ':'))); return drawQuestion(); }
    const [c, i] = pool[rand(pool.length)];
    KO.used.push(`${c.id}:${i}`);
    return { c: c.id, i, o: shuffle([1, 2, 3, 4]) };
  }

  function koView() {
    const host = isHost();
    if (!host) return `<div class="ko-watch">${bracketSvg}<p class="g-note">${esc(t('games.watch.ko'))}</p>
      <div class="ko-cats">${CATS.map(c => `<span class="chip-s">${c.icon} ${esc(L(c.name))}</span>`).join('')}</div></div>`;
    // (guests don't see the host's picks: those live on the host's phone)
    if (!KO) return koSetup();
    if (KO.champ) return koChamp();
    if (duel()) return koDuel();
    return koBracket();
  }

  function koSetup() {
    const on = new Set(U.koPlayers || K.members.map(m => m.id));
    U.koPlayers = [...on];
    const cats = new Set(U.koCats || CATS.map(c => c.id));
    U.koCats = [...cats];
    return `<div class="who g-who"><h3>${esc(t('ko.players'))}</h3><p class="who-hint">${esc(t('ko.playersHint'))}</p>
      <div class="who-faces">${K.members.map(m => `<button type="button" class="face-btn g-face ${on.has(m.id) ? 'is-sel' : 'is-off'}" data-g="kplayer" data-id="${m.id}">${avatar(m)}<span>${esc(nick(m))}</span></button>`).join('')}</div></div>
      <div class="who g-who"><h3>${esc(t('ko.cats'))}</h3><p class="who-hint">${esc(t('ko.catsHint'))}</p>
        <div class="ko-pick">${CATS.map(c => `<button type="button" class="ko-catbtn ${cats.has(c.id) ? 'is-on' : ''}" data-g="kcatpick" data-id="${c.id}" aria-pressed="${cats.has(c.id)}">
          <span aria-hidden="true">${c.icon}</span>${esc(L(c.name))}<small>${c.qs.length}</small></button>`).join('')}</div></div>
      <button type="button" class="pill g-spin" data-g="kdraw" ${on.size >= 2 && cats.size ? '' : 'disabled'}>${esc(t('ko.draw'))}</button>
      ${on.size < 2 ? `<p class="g-note">${esc(t('ko.min'))}</p>` : !cats.size ? `<p class="g-note">${esc(t('ko.minCat'))}</p>` : ''}`;
  }

  const pname = id => esc(nick(MEMBER[id]));
  function duelRow(d, i, isCur) {
    const cls = id => (d.w ? (d.w === id ? 'is-win' : 'is-lose') : '');
    return `<div class="ko-duel ${d.w ? 'is-done' : ''} ${isCur ? 'is-next' : ''}">
      <span class="ko-side ${cls(d.a)}">${avatar(MEMBER[d.a])}<b>${pname(d.a)}</b></span>
      <span class="ko-mid">${d.w ? `${d.d ? `${d.d.score[0]}–${d.d.score[1]}` : ''}` : esc(t('ko.vs'))}</span>
      <span class="ko-side ko-right ${cls(d.b)}"><b>${pname(d.b)}</b>${avatar(MEMBER[d.b])}</span></div>`;
  }
  function koBracket() {
    const r = round(), next = r.duels.findIndex(d => !d.w);
    let h = `<div class="ko-round"><h3>${esc(roundName(r.size))}</h3>
      ${r.duels.map((d, i) => duelRow(d, i, i === next)).join('')}
      ${r.bye ? `<p class="ko-bye">${avatar(MEMBER[r.bye])}<span>${esc(t('ko.bye', { name: nick(MEMBER[r.bye]) }))}</span></p>` : ''}</div>`;
    if (next >= 0) {
      const d = r.duels[next];
      h += `<button type="button" class="pill g-spin" data-g="kplay" data-i="${next}">${esc(t('ko.play', { a: nick(MEMBER[d.a]), b: nick(MEMBER[d.b]) }))}</button>`;
    } else {
      h += `<button type="button" class="pill g-spin" data-g="knext">${esc(t('ko.next'))}</button>`;
    }
    if (KO.rounds.length > 1) {
      h += `<div class="ko-earlier"><h4>${esc(t('ko.earlier'))}</h4>${KO.rounds.slice(0, -1).reverse().map(rr => `<div class="ko-round is-past"><h3>${esc(roundName(rr.size))}</h3>
        ${rr.duels.map((d, i) => duelRow(d, i, false)).join('')}${rr.bye ? `<p class="ko-bye">${avatar(MEMBER[rr.bye])}<span>${esc(t('ko.bye', { name: nick(MEMBER[rr.bye]) }))}</span></p>` : ''}</div>`).join('')}</div>`;
    }
    return h + `<p class="g-reset"><button type="button" class="btn-text" data-g="knew">${esc(t('ko.new'))}</button></p>`;
  }

  function koDuel() {
    const d = duel(), st = d.d, o = outcome(st.hist);
    const cat = st.cat && CATS.find(c => c.id === st.cat);
    const side = (id, sc, win) => `<div class="ko-p ${win === true ? 'is-win' : win === false ? 'is-lose' : ''}">${avatar(MEMBER[id], 'av av-xl')}<b>${pname(id)}</b><span class="ko-score">${sc}</span></div>`;
    let h = `<div class="ko-vs">${side(d.a, o.a, o.w == null ? null : o.w === 0)}<span class="ko-vs-word">${esc(t('ko.vs'))}</span>${side(d.b, o.b, o.w == null ? null : o.w === 1)}</div>`;

    if (!st.go) {
      h += `<div class="ko-roul ${st.cat ? 'is-set' : ''}" id="kRoul"><span class="ko-roul-k">${esc(t('ko.cat'))}</span>
        <b id="kRoulName">${cat ? `${cat.icon} ${esc(L(cat.name))}` : '?'}</b></div>
        ${st.cat ? `<button type="button" class="pill g-spin" data-g="kgo">${esc(t('ko.start'))}</button>`
                 : `<button type="button" class="pill g-spin" data-g="kcat">${esc(t('ko.spinCat'))}</button>`}`;
      return h;
    }
    if (o.w != null) {
      const w = o.w === 0 ? d.a : d.b;
      return h + `<div class="w-result is-good ko-through"><div class="wr-top">${avatar(MEMBER[w], 'av av-lg')}<div><b>${esc(t('ko.through', { name: nick(MEMBER[w]) }))}</b>
          <span class="chip-s is-ok">${o.a}–${o.b}</span></div></div></div>
        <button type="button" class="pill g-spin" data-g="kback">${esc(t('ko.back'))}</button>
        <p class="g-reset"><button type="button" class="btn-text" data-g="kundo">${esc(t('ko.undo'))}</button></p>`;
    }
    const n = st.hist.length;
    if (!st.qs[n]) { st.qs[n] = drawQuestion(); saveKO(); }
    const q = st.qs[n], qc = CATS.find(c => c.id === q.c), Q = qc.qs[q.i];
    h += `<div class="ko-q">
        <p class="ko-qn">${esc(o.sudden ? t('ko.sudden') : t('ko.q', { n: n + 1 }))} <span class="chip-s ${o.sudden ? 'is-no' : 'is-hot'}">${qc.icon} ${esc(L(qc.name))}</span></p>
        <div dir="ltr" lang="en"><h3>${esc(Q[0])}</h3>
        <ol class="ko-opts ${U.reveal ? 'is-shown' : ''}">${q.o.map((k, j) => `<li class="${k === 1 ? 'is-right' : ''}"><i>${'ABCD'[j]}</i>${esc(Q[k])}</li>`).join('')}</ol></div>
        <p class="g-reset"><button type="button" class="btn-text" data-g="kshow">${esc(t(U.reveal ? 'ko.hide' : 'ko.show'))}</button></p>
      </div>
      <div class="ko-btns">
        <button type="button" class="pill" data-g="kgot" data-w="0">${esc(t('ko.got', { name: nick(MEMBER[d.a]) }))}</button>
        <button type="button" class="pill" data-g="kgot" data-w="1">${esc(t('ko.got', { name: nick(MEMBER[d.b]) }))}</button>
        <button type="button" class="pill pill-ghost ko-none" data-g="kgot" data-w="-1">${esc(t('ko.nobody'))}</button>
      </div>
      ${n ? `<p class="g-reset"><button type="button" class="btn-text" data-g="kundo">${esc(t('ko.undo'))}</button></p>` : ''}`;
    return h;
  }

  function koChamp() {
    const m = MEMBER[KO.champ];
    return `<div class="ko-champ"><span class="ko-trophy" aria-hidden="true">🏆</span>
      ${avatar(m, 'av av-champ')}<p class="ko-champ-k">${esc(t('ko.champ'))}</p><h3>${esc(L(m.name))}</h3></div>
      <p class="g-reset"><button type="button" class="btn-text" data-g="knew">${esc(t('ko.new'))}</button></p>`;
  }

  function rollCategory() {
    const st = duel().d, pick = pickCategory(), name = $('#kRoulName'), box = $('#kRoul');
    const show = c => { if (name) name.textContent = `${c.icon} ${L(c.name)}`; };
    U.busy = true;
    if (box) box.classList.add('is-rolling');
    const btn = $('[data-g="kcat"]'); if (btn) btn.disabled = true;
    const steps = reduceMotion ? 1 : 16;
    let k = 0, j = rand(CATS.length);
    const step = () => {
      k++;
      if (k >= steps) {
        st.cat = pick; KO.lastCat = pick; saveKO(); U.busy = false;
        if (navigator.vibrate) navigator.vibrate(30);
        paneOnly(); return;
      }
      j = (j + 1) % CATS.length; show(CATS[j]);
      setTimeout(step, 60 + k * k * 1.6);
    };
    step();
  }

  /* ---------- Taps ---------- */
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-g]');
    if (!b || U.busy) return;
    const g = b.dataset.g, id = b.dataset.id;
    if (g === 'tab') { U.tab = b.dataset.k; render(); return; }
    if (g === 'preview') { store.get('kpm-gprev') === '1' ? store.del('kpm-gprev') : store.set('kpm-gprev', '1'); render(); return; }
    if (g === 'hostoff') { S.pin = null; store.del('kpm-host'); store.del('kpm-gprev'); U.armed = false; render(); return; }
    if (!isHost()) return;

    if (g === 'wpick') {
      const now = Date.now();
      // The cheat: a double tap on the target's face arms (or disarms) the wheel. The only sign is the warmer hub.
      if (id === G.cheatTarget && U.tap.id === id && now - U.tap.at < 420) {
        U.armed = !U.armed; U.tap = { id: null, at: 0 };
        if (navigator.vibrate) navigator.vibrate(8);
      } else U.tap = { id, at: now };
      U.sel = id;
      $$g('.g-face').forEach(f => f.classList.toggle('is-sel', f.dataset.id === id));
      const sb = $('[data-g="spin"]'); if (sb) sb.disabled = false;
      paintWheel();
      return;
    }
    if (g === 'spin') return spin();
    if (g === 'wreset') {
      if (!confirm(t('wheel.resetAsk'))) return;
      W = { rot: W.rot, order: [], res: {} }; U.last = null; U.sel = null; U.armed = false; saveW(); paneOnly(); return;
    }

    if (g === 'kplayer') {
      const on = new Set(U.koPlayers); on.has(id) ? on.delete(id) : on.add(id);
      U.koPlayers = K.members.map(m => m.id).filter(x => on.has(x)); paneOnly(); return;
    }
    if (g === 'kcatpick') {
      const on = new Set(U.koCats); on.has(id) ? on.delete(id) : on.add(id);
      U.koCats = CATS.map(c => c.id).filter(x => on.has(x)); paneOnly(); return;
    }
    if (g === 'kdraw') {
      KO = { players: [...U.koPlayers], cats: [...U.koCats], rounds: [], hadBye: [], used: [], lastCat: null, cur: null, champ: null };
      newRound(KO.players); saveKO(); paneOnly(); return;
    }
    if (g === 'kplay') {
      KO.cur = Number(b.dataset.i);
      const d = duel(); if (!d.d) d.d = { cat: null, go: true, qs: [], hist: [], score: [0, 0] };
      U.reveal = false; saveKO(); paneOnly(); scrollPane(); return;
    }
    if (g === 'kcat') return rollCategory();
    if (g === 'kgo') { duel().d.go = true; U.reveal = false; saveKO(); paneOnly(); return; }
    if (g === 'kshow') { U.reveal = !U.reveal; const ol = $('.ko-opts'); if (ol) ol.classList.toggle('is-shown', U.reveal); b.textContent = t(U.reveal ? 'ko.hide' : 'ko.show'); return; }
    if (g === 'kgot' || g === 'kundo') {
      const d = duel(), st = d.d;
      if (g === 'kgot') st.hist.push(Number(b.dataset.w)); else st.hist.pop();
      const o = outcome(st.hist);
      st.score = [o.a, o.b];
      d.w = o.w == null ? null : (o.w === 0 ? d.a : d.b);
      U.reveal = false; saveKO(); paneOnly();
      if (d.w && navigator.vibrate) navigator.vibrate([20, 40, 20]);
      return;
    }
    if (g === 'kback') { KO.cur = null; saveKO(); paneOnly(); scrollPane(); return; }
    if (g === 'knext') {
      const r = round(), winners = r.duels.map(d => d.w).concat(r.bye ? [r.bye] : []);
      if (winners.length === 1) KO.champ = winners[0]; else newRound(winners);
      saveKO(); paneOnly(); scrollPane(); return;
    }
    if (g === 'knew') {
      if (!confirm(t('ko.newAsk'))) return;
      KO = null; saveKO(); paneOnly(); return;
    }
  });
  const scrollPane = () => { const p = $('#gPane'); if (p) p.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }); };

  /* ---------- Start ---------- */
  window.KPM_GAMES_UI = { render, live };
  render();
  // Back on the host's phone: check the remembered PIN quietly, so host mode survives a reload at the fire.
  const saved = store.get('kpm-host');
  if (saved && !S.pin) {
    A.rpc('kashta_admin_check', { p_pin: saved }).then(res => {
      if (res === 'ok') { S.pin = saved; render(); } else if (res === 'no' || res === 'unset') store.del('kpm-host');
    }).catch(() => {});
  }
})();
