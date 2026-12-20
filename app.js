/* Watchlog: films, shows and anime tracker. Data from TMDB, lists stored in Supabase. */
(() => {
'use strict';
const C = window.WATCHLOG_CONFIG || {};
const TM = 'https://api.themoviedb.org/3', IMG = 'https://image.tmdb.org/t/p/';
const KIND = { film: 'Film', show: 'Show', anime: 'Anime' };
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let todayStr = '', todayAt = 0;
const today = () => { const n = Date.now(); if (n - todayAt > 20000) { todayStr = new Date(n).toISOString().slice(0, 10); todayAt = n; } return todayStr; };   // asked for thousands of times per redraw, so worked out once every few seconds
const fmtDate = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const hasTmdb = !!(C.TMDB_API_KEY || '').trim();
const hasSb = !!(C.SUPABASE_URL || '').trim() && !!(C.SUPABASE_KEY || '').trim() && !!window.supabase;
const sb = hasSb ? window.supabase.createClient(C.SUPABASE_URL.trim(), C.SUPABASE_KEY.trim()) : null;

let user = null, mine = {}, loaded = false;
/* Start-up: show the last list saved on this device at once, then swap in fresh data when it arrives. */
let authReady = !sb, cached = false, cachedUid = null, loadFailed = false;
const CACHE = 'wl-cache-v1';
const hasData = () => loaded || cached;      // there is a list to show
const isOut = () => authReady && !user;      // definitely signed out (not just still starting up)
function put(el, h) {   // skip redraws that change nothing; when something did change, keep the pictures that are already loaded so they never blink
  if (el.__h === h) return false; el.__h = h;
  const old = el.getElementsByTagName('img'); let keep = null;
  if (old.length && old.length <= 300) { keep = new Map(); for (const i of old) if (i.complete && i.naturalWidth) keep.set(i.getAttribute('src'), i); }
  el.innerHTML = h;
  if (keep && keep.size) for (const n of [...el.getElementsByTagName('img')]) { const src = n.getAttribute('src'), o = keep.get(src); if (o) { keep.delete(src); n.replaceWith(o); } }
  return true;
}
function writeCache() { if (!user || !loaded) return; try { localStorage.setItem(CACHE, JSON.stringify({ uid: user.id, mine })); } catch (err) { /* storage full or blocked */ } }
function dropCache() { cached = false; cachedUid = null; try { localStorage.removeItem(CACHE); } catch (err) { /* ignore */ } }
let cacheT; const cacheSoon = () => { clearTimeout(cacheT); cacheT = setTimeout(writeCache, 800); };
const waiters = [];
const settled = () => authReady && (!user || loaded || loadFailed);
const waitReady = () => settled() ? Promise.resolve() : new Promise(r => waiters.push(r));
function settle() { if (settled()) waiters.splice(0).forEach(r => r()); }
if (sb) { try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); if (c && c.uid && c.mine) { mine = c.mine; cachedUid = c.uid; cached = true; } } catch (err) { /* no saved copy */ } }
const SKELETON = '<p class="greet">&nbsp;</p><div class="sec"><div class="hline sk" style="height:58px"></div></div><div class="sec"><div class="clist">' + '<div class="crow sk" style="height:84px"></div>'.repeat(3) + '</div></div>';
let view = 'home', cur = null, authMode = null;
const disc = { k: 'film', sort: 'popular', page: 0, pages: 1, items: [], q: '', busy: false, token: 0 };
const RND = 'wl-rnd-v1', rndUsed = new Set(), RND_GUESS = { film: 60, show: 30, anime: 10, animefilm: 4 };   // Random order: how many pages each category has (learnt on first use), and the pages already drawn in this mix
let rndTotal = {}; try { rndTotal = JSON.parse(localStorage.getItem(RND) || '{}') || {}; } catch (err) { rndTotal = {}; }
const rndSeen = new Set();   // pages of the mixes before this one, so Shuffle brings different titles
function rndPage(cat) {
  const lim = Math.max(1, Math.min(500, rndTotal[cat] || RND_GUESS[cat] || 5)); let left = [];
  for (let p = 1; p <= lim; p++) if (!rndUsed.has(p) && !rndSeen.has(p)) left.push(p);
  if (!left.length && rndSeen.size) { rndSeen.clear(); for (let p = 1; p <= lim; p++) if (!rndUsed.has(p)) left.push(p); }
  return left.length ? left[Math.floor(Math.random() * left.length)] : 0;
}
function mixUp(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const lf = { k: 'all', st: 'all', sort: 'recent', q: '', g: '', list: '', ren: false, del: false };
const plain = t => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim();
const up = { loaded: false, film: [], show: [], anime: [] };
const lite = {};   // key -> light info from list results
const BDK = 'wl-bd-v1'; let bdrop = {}, bdT = 0;   // key -> wide backdrop picture, kept on this device only
try { bdrop = JSON.parse(localStorage.getItem(BDK) || '{}') || {}; } catch (err) { bdrop = {}; }
function setBd(key, path) {
  if (!/^\/[\w.-]+$/.test(path || '') || bdrop[key] === path) return;
  bdrop[key] = path; clearTimeout(bdT);
  bdT = setTimeout(() => { const ks = Object.keys(bdrop); if (ks.length > 700) ks.slice(0, ks.length - 700).forEach(k => delete bdrop[k]); try { localStorage.setItem(BDK, JSON.stringify(bdrop)); } catch (err) { /* storage full or blocked */ } }, 1500);
}
const metaCache = {}; // key -> full meta from details
const extra = {};  // key -> {overview, vote}
const seasons = {}; // key:season -> [{i, num, name, date, rt}]
const openS = new Set();
const range = c => Array.from({ length: c }, (_, i) => i + 1);
const aired = ep => !ep.date || ep.date <= today();

/* ---------- TMDB ---------- */
const tmCache = new Map();
function tm(path, params = {}) {
  const key = C.TMDB_API_KEY.trim(), bearer = key.length > 60;
  const u = new URL(TM + path);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  if (!bearer) u.searchParams.set('api_key', key);
  const url = u.toString();
  if (!tmCache.has(url)) {
    tmCache.set(url, fetch(url, bearer ? { headers: { Authorization: 'Bearer ' + key } } : undefined)
      .then(r => { if (!r.ok) throw new Error(r.status === 401 ? 'The TMDB key was rejected. Check it in config.js.' : 'TMDB did not answer (' + r.status + ').'); return r.json(); })
      .catch(e => { tmCache.delete(url); throw e; }));
  }
  return tmCache.get(url);
}
const kindOf = (media, gids, lang) => (gids || []).includes(16) && lang === 'ja' ? 'anime' : media === 'movie' ? 'film' : 'show';
const keyOf = (media, id) => media + '-' + id;
const brief = {};   // key -> { ov, gi }: summary and genre ids from list results
function toLite(r, media) {
  media = media || r.media_type;
  if (media !== 'movie' && media !== 'tv') return null;
  const date = r.release_date || r.first_air_date || '';
  const o = { media, id: r.id, t: r.title || r.name || 'Untitled', p: r.poster_path || '', date, y: Number(date.slice(0, 4)) || 0,
    k: kindOf(media, r.genre_ids, r.original_language), vote: r.vote_average || 0 };
  lite[keyOf(media, r.id)] = o; setBd(keyOf(media, r.id), r.backdrop_path);
  if (r.overview || (r.genre_ids && r.genre_ids.length)) brief[keyOf(media, r.id)] = { ov: r.overview || '', gi: r.genre_ids || [] };
  return o;
}
const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
const REGION = (() => {   // the country used for "where to watch": config.js REGION, else worked out from the device
  const c = String(C.REGION || '').trim().toUpperCase(); if (/^[A-Z]{2}$/.test(c)) return c;
  let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (err) { /* no time zone */ }
  const byTz = { 'Asia/Kuwait': 'KW', 'Asia/Riyadh': 'SA', 'Asia/Dubai': 'AE', 'Asia/Qatar': 'QA', 'Asia/Bahrain': 'BH', 'Asia/Muscat': 'OM', 'Africa/Cairo': 'EG', 'Asia/Amman': 'JO', 'Asia/Beirut': 'LB', 'Europe/London': 'GB' };
  if (byTz[tz]) return byTz[tz];
  const l = (navigator.language || '').split('-')[1] || ''; return /^[A-Z]{2}$/.test(l) ? l : 'US';
})();
let regionName = REGION; try { regionName = new Intl.DisplayNames(['en'], { type: 'region' }).of(REGION) || REGION; } catch (err) { /* keep the code */ }
function provOf(d) {
  const r = ((d['watch/providers'] || {}).results || {})[REGION]; if (!r) return null;
  const got = new Set(), pick = (...lists) => [].concat(...lists.map(a => a || [])).sort((x, y) => (x.display_priority || 0) - (y.display_priority || 0)).filter(p => p.provider_name && !got.has(p.provider_name) && got.add(p.provider_name)).map(p => ({ n: p.provider_name, l: p.logo_path || '' }));
  const stream = pick(r.flatrate, r.free, r.ads).slice(0, 6), rent = pick(r.rent, r.buy).slice(0, 4);
  return { link: /^https:\/\/www\.themoviedb\.org\//.test(r.link || '') ? r.link : '', stream, rent };
}
function trailersOf(d, oldest) {   // every trailer and teaser, best first: a trailer before a teaser, official before fan-made, then the newest (or the oldest, to avoid spoilers)
  const rank = x => (x.type === 'Trailer' ? 2 : 1) * 2 + (x.official ? 1 : 0), when = x => String(x.published_at || ''), seen = new Set();
  return ((d.videos || {}).results || []).filter(x => x.site === 'YouTube' && /^[\w-]{6,20}$/.test(x.key || '') && (x.type === 'Trailer' || x.type === 'Teaser'))
    .sort((a, b) => rank(b) - rank(a) || (oldest ? when(a).localeCompare(when(b)) : when(b).localeCompare(when(a))))
    .filter(x => !seen.has(x.key) && seen.add(x.key)).slice(0, 6).map(x => ({ k: x.key, n: String(x.name || '').slice(0, 80) }));
}
async function seasonTrailer(key, m) {   // shows: the trailer of the season you are on, or of the latest season if you have not started or have finished
  const x = extra[key] || (extra[key] = {}); if (x.yt !== undefined || !isSeries(m)) return;
  try { await loadExtras(key); } catch (err) { /* falls back below */ }
  if (x.yt !== undefined) return;
  const e = mine[key], watching = !!e && stateOf(e, m) === 'watching', p = watching ? nextPos(e, m) : null, n = p ? p.n : (m.s.length ? m.s[m.s.length - 1].n : 0);
  let sl = [], sn = 0;
  if (n && m.s.length > 1) { try { sl = trailersOf({ videos: await tm('/tv/' + split(key)[1] + '/season/' + n + '/videos') }); if (sl.length) sn = n; } catch (err) { /* use the show's own */ } }
  const have = new Set();   // that season's trailers first, then the show's own as spares for when one cannot be played
  x.yts = sl.concat((watching ? x.ytsOld : x.ytsNew) || []).filter(t => !have.has(t.k) && have.add(t.k)).slice(0, 6);
  x.yt = x.yts.length ? x.yts[0].k : ''; x.ytS = sn;
  if (cur === key) vSheet(true);
}
async function fetchMeta(media, id) {
  const d = await tm('/' + media + '/' + id, media === 'tv' ? { append_to_response: 'external_ids' } : {});
  const k = kindOf(media, (d.genres || []).map(g => g.id), d.original_language);
  setBd(keyOf(media, id), d.backdrop_path);
  const date = d.release_date || d.first_air_date || '';
  const m = { t: d.title || d.name || 'Untitled', p: d.poster_path || '', k, y: Number(date.slice(0, 4)) || 0, date,
    g: (d.genres || []).map(g => g.name).slice(0, 3), at: Date.now() };
  if (media === 'movie') m.min = d.runtime || 0;
  else {
    m.s = (d.seasons || []).filter(s => s.season_number > 0 && s.episode_count > 0).map(s => ({ n: s.season_number, c: s.episode_count, d: s.air_date || '' }));
    m.em = (d.episode_run_time && d.episode_run_time[0]) || (d.last_episode_to_air && d.last_episode_to_air.runtime) || (k === 'anime' ? 24 : 45);
    m.on = !!d.in_production || d.status === 'Returning Series';
    const n = d.next_episode_to_air;
    if (n && n.air_date) m.next = { d: n.air_date, s: n.season_number, e: n.episode_number };
  }
  const key = keyOf(media, id);
  const old = (metaCache[key] || (mine[key] && mine[key].m) || {}).s || [];
  (m.s || []).forEach(s => { const o = old.find(x => x.n === s.n); if (o && o.rt) s.rt = o.rt; });
  metaCache[key] = m;
  const bc = d.belongs_to_collection;
  extra[key] = { overview: d.overview || '', vote: d.vote_average || 0, imdb: d.imdb_id || (d.external_ids && d.external_ids.imdb_id) || '', col: bc && bc.id ? { id: bc.id, name: bc.name || 'Collection' } : null, wp: (extra[key] || {}).wp, yt: (extra[key] || {}).yt, wpErr: (extra[key] || {}).wpErr, ytS: (extra[key] || {}).ytS, yts: (extra[key] || {}).yts, ytsNew: (extra[key] || {}).ytsNew, ytsOld: (extra[key] || {}).ytsOld };
  return m;
}
const extrasP = {};   // key -> promise; streaming services and trailer, asked for only when a title is opened
function loadExtras(key) {
  if (extrasP[key]) return extrasP[key];
  const [media, id] = split(key), base = '/' + media + '/' + id;
  return (extrasP[key] = Promise.all([tm(base + '/watch/providers').catch(() => null), tm(base + '/videos').catch(() => null)]).then(([w, v]) => {
    const x = extra[key] || (extra[key] = {}); x.wp = w ? provOf({ 'watch/providers': w }) : null; if (media === 'tv') { x.ytsNew = v ? trailersOf({ videos: v }) : []; x.ytsOld = v ? trailersOf({ videos: v }, true) : []; } else { x.yts = v ? trailersOf({ videos: v }) : []; x.yt = x.yts.length ? x.yts[0].k : ''; } x.wpErr = !w;
    if (!w || !v) delete extrasP[key];   // try again the next time the title is opened
  }));
}
const collections = {}; // collection id -> films in release order
async function loadCollection(id) {
  if (collections[id]) return collections[id];
  const d = await tm('/collection/' + id);
  collections[id] = (d.parts || []).map(r => toLite(r, 'movie')).filter(Boolean).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  return collections[id];
}
const related = {}; // key -> similar titles from TMDB
async function loadRelated(key) {
  if (related[key]) return related[key];
  const [media, id] = split(key), d = await tm('/' + media + '/' + id + '/recommendations');
  related[key] = (d.results || []).map(r => toLite(r, media)).filter(Boolean).slice(0, 8);
  return related[key];
}
async function loadSeason(key, n) {
  const sk = key + ':' + n; if (seasons[sk]) return seasons[sk];
  const id = split(key)[1], d = await tm('/tv/' + id + '/season/' + n);
  const eps = (d.episodes || []).map((x, ix) => ({ i: ix + 1, num: x.episode_number, name: x.name || '', date: x.air_date || '', rt: x.runtime || 0, st: /^\/[\w.-]+$/.test(x.still_path || '') ? x.still_path : '' }));
  seasons[sk] = eps;
  const rts = eps.map(x => x.rt).filter(Boolean);
  if (rts.length) {
    const avg = Math.round(rts.reduce((a, b) => a + b, 0) / rts.length); let changed = false;
    [metaCache[key], mine[key] && mine[key].m].forEach(m => { const s = m && m.s && m.s.find(x => x.n === n); if (s && s.rt !== avg) { s.rt = avg; changed = true; } });
    if (changed && mine[key]) save(key);
  }
  return eps;
}
const metaOf = key => metaCache[key] || (mine[key] && mine[key].m) || null;

/* ---------- ratings: IMDb (through OMDb) when a key is set, otherwise TMDB's own score ---------- */
const hasOmdb = !!(C.OMDB_API_KEY || '').trim();
const SCORES = 'wl-scores-v1', DAY = 864e5;
let scores = {}, omdbOff = false, scoreT;   // scores[key] = [value, source, time, AniList id (0 = looked, no sure match), AniList seasons]; source 1 = IMDb, 0 = TMDB, 2 = TMDB because IMDb has no rating, 3 = AniList
try { scores = JSON.parse(localStorage.getItem(SCORES) || '{}') || {}; } catch (err) { scores = {}; }
const saveScores = () => { clearTimeout(scoreT); scoreT = setTimeout(() => { try { localStorage.setItem(SCORES, JSON.stringify(scores)); } catch (err) { /* storage full or blocked */ } }, 1000); };
const isAnimeKey = key => (lite[key] || metaOf(key) || {}).k === 'anime';
const scoreStale = (sc, key) => !sc || Date.now() - sc[2] > 7 * DAY || (hasOmdb && !omdbOff && sc[1] === 0) || (sc[3] === undefined && aniOk() && isAnimeKey(key));
const scoreInner = (v, al) => v ? '<i>★</i>' + v.toFixed(1) + (al ? '<b>AL</b>' : '') : '';
function scoreHTML(key, fallback) {
  const sc = scores[key], v = sc ? sc[0] : Math.round((Number(fallback) || 0) * 10) / 10;
  return `<span class="sc${v ? '' : ' off'}" data-sk="${key}">${scoreInner(v, sc && sc[1] === 3)}</span>`;
}
function scoreLine(key) {   // for the title sheet: says where the number comes from
  const sc = scores[key], x = extra[key] || {}, v = sc ? sc[0] : Math.round((x.vote || 0) * 10) / 10;
  return v ? ' · <i>★</i> ' + (sc && sc[1] === 3 ? 'AniList ' : sc && sc[1] === 1 ? 'IMDb ' : 'TMDB ') + v.toFixed(1) : '';
}
function showScore(key, val) {
  document.querySelectorAll('.sc[data-sk="' + key + '"]').forEach(el => { el.innerHTML = scoreInner(val, scores[key] && scores[key][1] === 3); el.classList.remove('off'); });
  document.querySelectorAll('.rs[data-sr="' + key + '"]').forEach(el => { el.innerHTML = scoreLine(key); });
}
async function fetchScore(key) {
  const [media, id] = split(key); let tried;
  if (isAnimeKey(key) && aniOk()) {   // anime: ask AniList first; anything else, or no sure match, uses the usual sources
    const a = await aniLookup(key);
    if (a && a.v) { scores[key] = [a.v, 3, Date.now(), a.id, a.cs]; saveScores(); showScore(key, a.v); if (cur === key && !authMode) vSheet(true); return; }
    if (a !== undefined) tried = 1;
  }
  await fetchMeta(media, id);   // gives TMDB's score and the IMDb id
  const x = extra[key] || {}; let val = Math.round((x.vote || 0) * 10) / 10, src = 0;
  if (hasOmdb && !omdbOff) {
    src = 2;
    if (x.imdb) try {
      const r = await fetch('https://www.omdbapi.com/?apikey=' + encodeURIComponent(C.OMDB_API_KEY.trim()) + '&i=' + encodeURIComponent(x.imdb));
      if (r.status === 401) { omdbOff = true; src = 0; }   // wrong key, or today's free lookups are used up
      else { const d = await r.json(), n = parseFloat(d.imdbRating); if (d.Response === 'True' && n > 0) { val = n; src = 1; } else if (d.Response !== 'True' && /limit|key/i.test(d.Error || '')) { omdbOff = true; src = 0; } }
    } catch (err) { src = 0; }
  }
  if (!val) return;
  scores[key] = tried ? [val, src, Date.now(), 0] : [val, src, Date.now()]; saveScores();
  showScore(key, val);
}
const scoreQ = [], scoreBusy = new Set(); let scoreActive = 0;
function pumpScores() {
  while (scoreActive < 4 && scoreQ.length) { const k = scoreQ.shift(); scoreActive++; fetchScore(k).catch(() => {}).then(() => { scoreActive--; scoreBusy.delete(k); pumpScores(); }); }
}
const scoreIO = hasTmdb && 'IntersectionObserver' in window ? new IntersectionObserver(list => list.forEach(en => {
  if (!en.isIntersecting) return;
  const el = en.target, key = el.dataset.sk; scoreIO.unobserve(el);
  if (!scoreStale(scores[key], key) || scoreBusy.has(key)) return;
  if ((!hasOmdb || omdbOff) && !el.classList.contains('off') && !(aniOk() && isAnimeKey(key))) return;   // TMDB's score is already showing and no IMDb lookup is possible
  scoreBusy.add(key); scoreQ.push(key); pumpScores();
}), { rootMargin: '300px' }) : null;
if (scoreIO) {   // look up ratings only for posters that come into view
  let pending = 0;
  const watch = () => { pending = 0; document.querySelectorAll('.sc[data-sk]:not([data-w])').forEach(el => { el.dataset.w = '1'; scoreIO.observe(el); }); };
  new MutationObserver(() => { if (!pending) pending = setTimeout(watch, 60); }).observe(document.body, { childList: true, subtree: true });
}

/* ---------- AniList: anime scores, this season's trending and anime picks.
   TMDB stays the only catalogue; AniList is only asked about titles, and its answers are mapped back to TMDB titles ---------- */
const ANI_URL = 'https://graphql.anilist.co', ANIMAP = 'wl-animap-v1', ANITREND = 'wl-anitrend-v1';
const ANI_F = 'id title{romaji english} synonyms format averageScore startDate{year month}';
let aniOffUntil = 0, aniChain = Promise.resolve(), aniMap = {}, aniMapT;
const aniTimes = [];
try { aniMap = JSON.parse(localStorage.getItem(ANIMAP) || '{}') || {}; } catch (err) { aniMap = {}; }
const aniOk = () => hasTmdb && Date.now() > aniOffUntil;
function ani(query, variables) {   // one request at a time, at most 24 a minute (AniList allows 30), and a pause whenever it says it is busy
  const run = async () => {
    if (!aniOk()) throw new Error('AniList is resting');
    const now = Date.now(); while (aniTimes.length && now - aniTimes[0] > 6e4) aniTimes.shift();
    const wait = aniTimes.length >= 24 ? 6e4 - (now - aniTimes[0]) + 200 : Math.max(0, 400 - (now - (aniTimes[aniTimes.length - 1] || 0)));
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    aniTimes.push(Date.now());
    let r;
    try { r = await fetch(ANI_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query, variables: variables || {} }) }); }
    catch (err) { aniOffUntil = Date.now() + 6e4; throw err; }
    if (r.status === 429) { aniOffUntil = Date.now() + (Number(r.headers.get('Retry-After')) || 60) * 1000 + 500; throw new Error('AniList is busy'); }
    if (!r.ok) { aniOffUntil = Date.now() + (r.status === 403 ? 30 : 5) * 6e4; throw new Error('AniList ' + r.status); }
    const d = await r.json(); if (!d || !d.data) throw new Error('AniList sent nothing'); return d.data;
  };
  const p = aniChain.then(run, run); aniChain = p.catch(() => {}); return p;
}
const aniNorm = t => String(t || '').replace(/×/g, 'x').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\(\d{4}\)/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const aniNames = c => [c.title && c.title.english, c.title && c.title.romaji].concat(c.synonyms || []).map(aniNorm).filter(Boolean);
function aniPick(cands, t, y, media) {   // the AniList entry for a TMDB title, or null when it is not sure
  const want = aniNorm(t), fmts = media === 'movie' ? ['MOVIE', 'SPECIAL', 'OVA', 'ONA'] : ['TV', 'TV_SHORT', 'ONA', 'OVA', 'SPECIAL']; let best = null, bs = 0;
  if (!want) return null;
  (cands || []).forEach((c, i) => {
    if (!c || !fmts.includes(c.format)) return;
    const names = aniNames(c), cy = c.startDate && c.startDate.year, dy = y && cy ? Math.abs(cy - y) : 9;
    const exact = names.includes(want), near = !exact && names.some(n => n.startsWith(want + ' ') || want.startsWith(n + ' '));
    let sc = exact && dy <= 1 ? 100 : exact && (!y || !cy) ? 60 : exact && c.format === fmts[0] && i === 0 ? 50 : near && dy === 0 ? 40 : 0;
    if (!sc) return; sc += (c.format === fmts[0] ? 5 : 0) - i - dy * 3;
    if (sc > bs) { bs = sc; best = c; }
  });
  return best;
}
const aniQ = [], aniWaiters = {}; let aniT;
function aniLookup(key) {   // resolves to { v: score out of 10, id, cs: seasons } | null (looked, not sure) | undefined (could not ask)
  return new Promise(res => { (aniWaiters[key] || (aniWaiters[key] = [])).push(res); if (!aniQ.includes(key)) aniQ.push(key); clearTimeout(aniT); aniT = setTimeout(aniFlush, 250); });
}
async function aniFlush() {   // several titles per request, so a wall of posters costs a few requests instead of dozens
  while (aniQ.length) {
    const keys = aniQ.splice(0, 4), info = keys.map(k => lite[k] || metaOf(k) || {}); let d = null;
    try { d = await ani('query(' + keys.map((_, i) => '$s' + i + ':String').join(',') + '){' + keys.map((_, i) => `a${i}:Page(perPage:8){media(search:$s${i},type:ANIME,isAdult:false){${ANI_F}}}`).join('') + '}',
      Object.fromEntries(info.map((o, i) => ['s' + i, o.t || '?']))); } catch (err) { /* these fall back to TMDB for now */ }
    keys.forEach((k, i) => {
      let out;
      if (d) { const cands = (d['a' + i] && d['a' + i].media) || [], o = info[i], c = aniPick(cands, o.t, o.y, split(k)[0]); out = null;
        if (c) { const base = aniNames(c);
          const cs = cands.filter(x => ['TV', 'ONA', 'TV_SHORT'].includes(x.format) && x.averageScore && x.startDate && x.startDate.year && aniNames(x).some(n => base.some(b => n === b || n.startsWith(b + ' ') || b.startsWith(n + ' '))))
            .map(x => [x.id, x.startDate.year, x.startDate.month || 0, x.averageScore]);
          out = { v: Math.round(c.averageScore || 0) / 10, id: c.id, cs }; } }
      (aniWaiters[k] || []).forEach(f => f(out)); delete aniWaiters[k];
    });
  }
}
function aniSeason(key, sn) {   // AniList's score for one TMDB season, matched by when the season started
  const sc = scores[key], cs = sc && sc[1] === 3 && sc[4]; if (!cs || !sn || !sn.d) return 0;
  const at = Number(sn.d.slice(0, 4)) * 12 + Number(sn.d.slice(5, 7)); let best = 0, bd = 3;
  cs.forEach(c => { if (!c[2]) return; const d = Math.abs(c[1] * 12 + c[2] - at); if (d < bd) { bd = d; best = c[3]; } });
  return best ? best / 10 : 0;
}
const aniSaveMap = () => { clearTimeout(aniMapT); aniMapT = setTimeout(() => { try { localStorage.setItem(ANIMAP, JSON.stringify(aniMap)); } catch (err) { /* storage full or blocked */ } }, 1500); };
const aniStrip = t => t.replace(/\s*[:\-–]?\s*(the\s+)?(final\s+season|season\s*\d+|\d+(st|nd|rd|th)\s+season|part\s*\d+|cour\s*\d+|\d+(st|nd|rd|th)\s+cour)\b.*$/i, '').trim();
async function aniFind(c) {   // the TMDB title for an AniList entry: a later season maps to its show. null when nothing fits
  const hit = aniMap[c.id];
  if (hit && Date.now() - hit[1] < (hit[0] ? 60 : 3) * DAY) { if (hit[0]) { const k = keyOf(hit[0].media, hit[0].id); if (!lite[k]) lite[k] = hit[0]; } return hit[0] || null; }
  const media = c.format === 'MOVIE' ? 'movie' : 'tv', names = [c.title && c.title.english, c.title && c.title.romaji].filter(Boolean), tries = names.slice();
  if (media === 'tv') names.forEach(n => { const a = aniStrip(n), b = n.split(/:\s| - /)[0].trim(); [a, b].forEach(x => { if (x && x.length > 2 && !tries.includes(x)) tries.push(x); }); });
  let found = null;
  for (const q of tries) {
    let d; try { d = await tm('/search/' + media, { query: q, include_adult: 'false' }); } catch (err) { return undefined; }
    const rs = (d.results || []).filter(r => (r.genre_ids || []).includes(16) && r.original_language === 'ja' && r.poster_path), want = aniNorm(q);
    const r = rs.find(x => [x.name, x.title, x.original_name, x.original_title].some(n => aniNorm(n) === want)) || (want.length > 3 ? rs[0] : null);
    if (r) { found = toLite(r, media); break; }
  }
  aniMap[c.id] = [found || 0, Date.now()]; aniSaveMap();
  return found;
}
async function aniToTmdb(list, max) {   // keeps AniList's order; two seasons of one show become one card
  const out = new Array(list.length).fill(null); let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (i < list.length) { const n = i++; out[n] = await aniFind(list[n]).catch(() => null); } }));
  const seen = new Set(), res = [];
  out.forEach((o, n) => { if (!o) return; const k = keyOf(o.media, o.id); if (seen.has(k)) return; seen.add(k); res.push(Object.assign({}, o, list[n].why ? { why: list[n].why } : {})); });
  return res.slice(0, max);
}
async function aniTrending() {   // what anime fans are watching this season
  try { const c = JSON.parse(localStorage.getItem(ANITREND) || 'null'); if (c && Date.now() - c.at < 12 * 36e5 && c.items && c.items.length) { c.items.forEach(o => { const k = keyOf(o.media, o.id); if (!lite[k]) lite[k] = o; }); return c.items; } } catch (err) { /* rebuild */ }
  const now = new Date(), season = ['WINTER', 'SPRING', 'SUMMER', 'FALL'][Math.floor(now.getMonth() / 3)];
  const d = await ani(`query($s:MediaSeason,$y:Int){Page(perPage:30){media(type:ANIME,season:$s,seasonYear:$y,sort:TRENDING_DESC,isAdult:false,format_in:[TV,ONA]){${ANI_F}}}}`, { s: season, y: now.getFullYear() });
  const items = (await aniToTmdb((d.Page && d.Page.media) || [], 30)).filter(o => o.k === 'anime');
  if (items.length) try { localStorage.setItem(ANITREND, JSON.stringify({ at: Date.now(), items })); } catch (err) { /* storage full or blocked */ }
  return items;
}
async function aniPicks(seeds) {   // anime that fans of the anime you finished recommend
  const ids = (await Promise.all(seeds.map(async sd => { const sc = scores[sd.key]; if (sc && sc[1] === 3 && sc[3]) return { id: sc[3], t: sd.m.t };
    if (!lite[sd.key]) { const [media, id] = split(sd.key); lite[sd.key] = { media, id, t: sd.m.t, p: sd.m.p || '', k: sd.m.k, y: sd.m.y, date: sd.m.date || '' }; }
    const a = await aniLookup(sd.key); return a && a.id ? { id: a.id, t: sd.m.t } : null; }))).filter(Boolean);
  if (ids.length < 2) return [];
  const own = new Set(ids.map(x => x.id)), cand = {};
  for (let n = 0; n < ids.length; n += 3) {
    const part = ids.slice(n, n + 3);
    const d = await ani('{' + part.map((x, i) => `m${i}:Media(id:${Number(x.id)}){recommendations(sort:RATING_DESC,perPage:7){nodes{rating mediaRecommendation{${ANI_F} type isAdult}}}}`).join('') + '}');
    part.forEach((x, i) => (((d['m' + i] || {}).recommendations || {}).nodes || []).forEach((nd, rank) => {
      const c = nd.mediaRecommendation; if (!c || c.type !== 'ANIME' || c.isAdult || own.has(c.id) || !['TV', 'MOVIE', 'ONA'].includes(c.format)) return;
      const cd = cand[c.id] || (cand[c.id] = { c, base: 0, best: 0, why: '' }), w = (1 - rank / 10) * (nd.rating > 0 ? 1 : 0.4);
      cd.base += w; if (w > cd.best) { cd.best = w; cd.why = x.t; }
    }));
  }
  const top = Object.values(cand).map(cd => Object.assign({ why: cd.why, rank: cd.base * (0.5 + Math.max(0, Math.min(1, ((cd.c.averageScore || 60) - 55) / 35))) }, cd.c)).sort((a, b) => b.rank - a.rank).slice(0, 36);
  return (await aniToTmdb(top, 30)).filter(o => o.k === 'anime' && o.date && o.date <= today() && !mine[keyOf(o.media, o.id)]);
}

/* ---------- derived ---------- */
const isSeries = m => Array.isArray(m.s);
const outSeasons = m => m.s.filter(s => !s.d || s.d <= today());        // seasons that have started airing
const comingSeason = m => isSeries(m) ? (m.s.find(s => s.d && s.d > today()) || null) : null;   // a season announced with a future date
const totalEps = m => outSeasons(m).reduce((a, s) => a + s.c, 0);
const watchedSet = (e, n) => (e && e.s && e.s[n] && Array.isArray(e.s[n].w)) ? e.s[n].w : [];
const seasonEps = (e, n) => watchedSet(e, n).length;
function seen(e, m) { if (!isSeries(m)) return e && e.w ? 1 : 0; let n = 0; outSeasons(m).forEach(s => { n += Math.min(s.c, seasonEps(e, s.n)); }); return n; }
function prog(e, m) { if (!isSeries(m)) return seen(e, m); const t = totalEps(m); return t ? seen(e, m) / t : 0; }
function stateOf(e, m) { const p = prog(e, m); return p >= 1 ? 'done' : p > 0 ? 'watching' : 'none'; }
const IDLE_DAYS = 30;
const lastLog = e => (e && (e.lw || e.u)) || 0;   // when an episode was last logged (before that was recorded: the last change to the title)
function unfin(e, m) {   // '' | 'hold' (you stopped it yourself) | 'idle' (no episode logged for 30 days)
  if (!e || !isSeries(m) || stateOf(e, m) !== 'watching') return '';
  if (e.h) return 'hold';
  if (Date.now() - lastLog(e) <= IDLE_DAYS * DAY) return '';
  if (newSeason(e, m)) return '';   // a season that just came out still gets its turn in Continue watching
  const p = nextPos(e, m), nx = m.next;
  if (p && nx && nx.d >= today() && (p.n > nx.s || (p.n === nx.s && p.i >= nx.e))) return '';   // caught up: the next episode has not aired yet
  return 'idle';
}
const phase = (e, m) => { const st = stateOf(e, m); return st === 'watching' && unfin(e, m) ? 'unfinished' : st; };   // none | watching | unfinished | done
function lastSeen(e, m) {   // "S5 E13": the last episode before the first one you have not watched
  const p = nextPos(e, m), os = outSeasons(m); if (!p) return '';
  const lab = (n, i) => (m.s.length > 1 ? 'S' + n + ' ' : '') + 'E' + i;
  if (p.i > 1) return lab(p.n, p.i - 1);
  const ix = os.findIndex(x => x.n === p.n); return ix > 0 ? lab(os[ix - 1].n, os[ix - 1].c) : '';
}
const stoppedAt = (e, m) => { const l = lastSeen(e, m); return l ? 'Stopped at ' + l : seen(e, m) + ' / ' + totalEps(m) + ' eps'; };
const minutes = (e, m) => isSeries(m) ? outSeasons(m).reduce((a, s) => a + Math.min(s.c, seasonEps(e, s.n)) * (s.rt || m.em || 0), 0) : (e && e.w ? (m.min || 0) : 0);
function rating(e, m) {
  if (!e) return 0; if (!isSeries(m)) return Number(e.r) || 0;
  const rs = Object.values(e.s || {}).map(x => Number(x.r) || 0).filter(Boolean);
  return rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0;
}
const fmtR = r => r ? (Math.round(r * 10) / 10).toString() : '';
function fmtTime(m) { m = Math.round(m); const h = Math.floor(m / 60); if (h >= 48) return Math.floor(h / 24) + 'd ' + (h % 24) + 'h'; return h + 'h ' + (m % 60) + 'm'; }
function hue(s) { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
function newSeason(e, m) {   // a recent season you have not started, after finishing everything before it
  if (!isSeries(m)) return null;
  const os = outSeasons(m), p = nextPos(e, m); if (os.length < 2 || !p) return null;
  const sn = os.find(x => x.n === p.n);
  if (os.indexOf(sn) < 1 || watchedSet(e, p.n).length || !sn.d) return null;
  return sn.d >= new Date(Date.now() - 120 * DAY).toISOString().slice(0, 10) ? sn : null;
}
function nextPos(e, m) { for (const s of outSeasons(m)) { const w = watchedSet(e, s.n); if (w.length < s.c) { for (let i = 1; i <= s.c; i++) if (!w.includes(i)) return { n: s.n, i }; } } return null; }
const released = m => !m.date || m.date <= today();
function entries() { return Object.entries(mine).map(([key, e]) => ({ key, e, m: e.m })).filter(x => x.m && x.m.t); }
const split = key => { const i = key.indexOf('-'); return [key.slice(0, i), Number(key.slice(i + 1))]; };

/* ---------- pieces ---------- */
const imgSeen = {}, lowFirst = {};   // poster path -> largest size already put on screen (1 small, 2 large)
function poster(key, o, sm, eager) {
  const e = mine[key], m = metaOf(key), done = m && e && stateOf(e, m) === 'done';
  const low = !sm && o.p && (lowFirst[o.p] || (imgSeen[o.p] >= 1 && imgSeen[o.p] < 2)); if (low) lowFirst[o.p] = 1;
  if (o.p) imgSeen[o.p] = Math.max(imgSeen[o.p] || 0, sm ? 1 : 2);
  return `<div class="poster k-${o.k}${sm ? ' sm' : ''}" style="--h:${hue(o.t)}${low ? `;background-image:url(${IMG}w154${esc(o.p)});background-size:cover;background-position:center` : ''}">`
    + (o.p ? `<img src="${IMG}${sm ? 'w154' : 'w342'}${esc(o.p)}" alt=""${eager ? '' : ' loading="lazy"'}>` : `<span class="pt">${esc(o.t)}</span>`)
    + `<i class="kb">${KIND[o.k]}</i>` + (sm ? '' : scoreHTML(key, o.vote))
    + `<button class="fl${e && e.f ? ' on' : ''}" data-act="flag" data-key="${key}" aria-label="${e && e.f ? 'Remove flag from' : 'Flag'} ${esc(o.t)}" aria-pressed="${!!(e && e.f)}">⚑</button>`
    + (done ? '<span class="dn">Done</span>' : '') + '</div>';
}
function cardBtns(key, o, mode) {   // the "+ Add" and "Watched" buttons under a poster, always about MY list
  if (!mode) return '';
  const e = mine[key], m = metaOf(key), p = e && m ? prog(e, m) : 0;
  const lab = (long, short) => `<span class="tl">${long}</span><span class="ts">${short}</span>`;
  const soon = o.date && o.date > today();
  const watchBtn = soon ? `<button class="btn" disabled aria-label="${esc(o.t)} is not out yet">${lab('Not out yet', mode === 'w' ? 'Not out yet' : 'Soon')}</button>`
    : `<button class="btn${p >= 1 ? ' on' : ''}" data-act="cwatch" data-key="${key}" aria-pressed="${p >= 1}" aria-label="${p >= 1 ? 'Unmark' : 'Mark'} ${esc(o.t)} as watched">${p >= 1 ? lab('✓ Watched', '✓ Seen') : mode === 'w' ? lab('Mark watched', 'Mark as seen') : lab('Watched?', 'Seen?')}</button>`;
  return mode === 'w' ? `<div class="cbtn one">${watchBtn}</div>`
    : `<div class="cbtn"><button class="btn${e ? ' on' : ''}" data-act="add" data-key="${key}" aria-label="${e ? 'Open' : 'Add'} ${esc(o.t)}">${e ? lab('✓ In list', 'Added') : '+ Add'}</button>${watchBtn}</div>`;
}
function card(key, o, add) {
  const e = mine[key], m = metaOf(key);
  let p = 0, sub = o.date && o.date > today() ? 'Out ' + fmtDate(o.date) : o.sd && o.date ? fmtDate(o.date) : (o.y || '');
  if (e && m) {
    p = prog(e, m); const r = rating(e, m);
    if (isSeries(m) && p > 0 && p < 1) sub = unfin(e, m) ? stoppedAt(e, m) : seen(e, m) + ' / ' + totalEps(m) + ' eps';
    else if (r) sub = (o.y || '') + ' · ★ ' + fmtR(r);
  }
  const btns = cardBtns(key, o, add);
  return `<article class="card" data-act="open" data-key="${key}" tabindex="0" role="button" aria-label="Open ${esc(o.t)}">${poster(key, o)}`
    + `<div class="bar ${o.k}"><i style="width:${Math.round(p * 100)}%"></i></div><div class="ct">${esc(o.t)}</div><div class="cm">${esc(sub)}</div>${o.why ? `<div class="why">Like ${esc(o.why)}</div>` : ''}${btns}</article>`;
}
function rcard(key, m, rank, r) {
  return `<article class="card" data-act="open" data-key="${key}" tabindex="0" role="button" aria-label="Open ${esc(m.t)}, rated ${fmtR(r)}"><div class="poster k-${m.k}" style="--h:${hue(m.t)}">`
    + (m.p ? `<img src="${IMG}w342${esc(m.p)}" alt="" loading="lazy">` : `<span class="pt">${esc(m.t)}</span>`) + `<b class="rk">${rank}</b><span class="rt">★ ${fmtR(r)}</span></div><div class="ct">${esc(m.t)}</div></article>`;
}

/* ---------- for you: titles similar to the ones you finished, weighted by the genres you watch most ---------- */
const FY = 'wl-foryou-v1', fyOpen = {};
const fy = { status: 'idle', sig: '', at: 0, picks: { film: [], show: [], anime: [] } };
let genreNames = null;
const GENRES = 'wl-genres-v1';
try { const g = JSON.parse(localStorage.getItem(GENRES) || 'null'); if (g && g.movie && g.tv) genreNames = g; } catch (err) { /* fetched below */ }
const hash = str => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0; return h.toString(36); };
async function loadGenres() {
  if (genreNames) return genreNames;
  const [a, b] = await Promise.all([tm('/genre/movie/list'), tm('/genre/tv/list')]), names = { movie: {}, tv: {} };
  (a.genres || []).forEach(g => { names.movie[g.id] = g.name; }); (b.genres || []).forEach(g => { names.tv[g.id] = g.name; });
  try { localStorage.setItem(GENRES, JSON.stringify(names)); } catch (err) { /* storage full or blocked */ }
  return (genreNames = names);
}
function fySeeds() {   // up to 20 finished titles of each kind, most recent first
  const done = entries().filter(x => stateOf(x.e, x.m) === 'done'), out = [];
  ['film', 'show', 'anime'].forEach(k => out.push(...done.filter(x => x.m.k === k).sort((a, b) => (b.e.u || 0) - (a.e.u || 0)).slice(0, 20)));
  return out;
}
function fyAni(picks, seeds, sig, me) {   // runs after the TMDB picks are already on screen
  const as = seeds.filter(x => x.m.k === 'anime');
  if (as.length < 2 || !aniOk()) return;
  aniPicks(as).then(ap => {
    if (!user || user.id !== me || fy.sig !== sig || ap.length < 4) return;
    const got = new Set(ap.map(o => keyOf(o.media, o.id)));
    picks.anime = ap.concat((picks.anime || []).filter(o => !got.has(keyOf(o.media, o.id)))).slice(0, 30);
    fyAdopt(picks);
    try { localStorage.setItem(FY, JSON.stringify({ uid: me, sig, at: fy.at, picks, ani: 1 })); } catch (err) { /* storage full or blocked */ }
    repaintFy();
  }).catch(() => {});
}
function fyAdopt(picks) {
  ['film', 'show', 'anime'].forEach(k => (picks[k] || []).forEach(o => { const key = keyOf(o.media, o.id); if (!lite[key]) lite[key] = o; }));
  fy.picks = { film: picks.film || [], show: picks.show || [], anime: picks.anime || [] };
}
const fyList = k => fy.picks[k].filter(o => !mine[keyOf(o.media, o.id)]);   // hide anything that has since joined your list
function fyReset() { fy.status = 'idle'; fy.sig = ''; fy.at = 0; fy.picks = { film: [], show: [], anime: [] }; try { localStorage.removeItem(FY); } catch (err) { /* ignore */ } }
function repaintFy() { if (view === 'discover' && disc.k === 'foryou' && !disc.q.trim()) vDiscover(); }   // For you lives in Discover only
if (cached) { try { const c = JSON.parse(localStorage.getItem(FY) || 'null'); if (c && c.uid === cachedUid && c.picks) { fyAdopt(c.picks); fy.sig = c.sig; fy.at = c.at; fy.status = 'ready'; } } catch (err) { /* no saved picks */ } }
async function loadForYou(force) {
  if (!user || !loaded || !hasTmdb || fy.status === 'loading') return;
  const seeds = fySeeds(), me = user.id;
  if (seeds.length < 3) { fy.status = 'few'; repaintFy(); return; }
  const sig = hash(seeds.map(x => x.key).sort().join(','));
  const fresh = (s2, at) => s2 === sig ? Date.now() - at < 3 * DAY : Date.now() - at < 6 * 36e5;   // same history: keep 3 days; changed: at most every 6 hours
  if (!force) {
    if (fy.status === 'ready' && fresh(fy.sig, fy.at)) return;
    try { const c = JSON.parse(localStorage.getItem(FY) || 'null'); if (c && c.uid === me && c.picks && fresh(c.sig, c.at)) { fyAdopt(c.picks); fy.sig = c.sig; fy.at = c.at; fy.status = 'ready'; repaintFy(); if (!c.ani && c.sig === sig) fyAni(c.picks, seeds, sig, me); return; } } catch (err) { /* rebuild */ }
  }
  const had = fy.status === 'ready';
  if (!had) { fy.status = 'loading'; repaintFy(); }
  try {
    const names = await loadGenres(), time = {}; let tmax = 1;
    entries().forEach(({ e, m }) => { const x = minutes(e, m); (m.g || []).forEach(g => { time[g] = (time[g] || 0) + x; if (time[g] > tmax) tmax = time[g]; }); });
    const cand = {}; let i = 0, ok = 0;
    const work = async () => {
      while (i < seeds.length) {
        const sd = seeds[i++], [media, id] = split(sd.key); let d;
        try { d = await tm('/' + media + '/' + id + '/recommendations'); ok++; } catch (err) { continue; }
        (d.results || []).forEach((r, rank) => {
          const key = keyOf(media, r.id), date = r.release_date || r.first_air_date || '', kind = kindOf(media, r.genre_ids, r.original_language);
          if (!r.poster_path || !date || date > today() || (r.vote_count || 0) < (kind === 'anime' ? 30 : 80)) return;
          const cd = cand[key] || (cand[key] = { o: { media, id: r.id, t: r.title || r.name || 'Untitled', p: r.poster_path, date, y: Number(date.slice(0, 4)) || 0, k: kind, vote: r.vote_average || 0 },
            base: 0, best: 0, why: '', g: (r.genre_ids || []).map(g => names[media][g]).filter(Boolean) });
          const w = 1 - rank / 25; cd.base += w; if (w > cd.best) { cd.best = w; cd.why = sd.m.t; }
        });
      }
    };
    await Promise.all(Array.from({ length: 6 }, work));
    if (!user || user.id !== me) return;
    if (!ok) throw new Error('no answers');
    const picks = { film: [], show: [], anime: [] };
    Object.entries(cand).forEach(([key, cd]) => {
      if (mine[key]) return;
      const aff = cd.g.length ? cd.g.reduce((a, g) => a + (time[g] || 0) / tmax, 0) / cd.g.length : 0, q = Math.max(0, Math.min(1, (cd.o.vote - 5) / 4));
      picks[cd.o.k].push(Object.assign({ why: cd.why, rank: cd.base * (1 + aff) * (0.5 + q) }, cd.o));
    });
    ['film', 'show', 'anime'].forEach(k => { picks[k].sort((a, b) => b.rank - a.rank); picks[k] = picks[k].slice(0, 30).map(o => { delete o.rank; return o; }); });
    fyAdopt(picks); fy.sig = sig; fy.at = Date.now(); fy.status = 'ready';
    try { localStorage.setItem(FY, JSON.stringify({ uid: me, sig, at: fy.at, picks })); } catch (err) { /* storage full or blocked */ }
    fyAni(picks, seeds, sig, me);
  } catch (err) { if (!had) fy.status = 'error'; }
  repaintFy();
}
function fyHTML() {
  const span = h => `<div style="grid-column:1/-1">${h}</div>`;
  if (isOut()) return span('<p class="empty">Sign in and finish a few titles, and picks based on what you watched appear here.</p>');
  if (fy.status === 'few') return span('<p class="empty">Finish at least three titles and your picks appear here.</p>');
  if (fy.status === 'error') return span('<p class="empty">Couldn\u2019t build your picks.</p><div class="acts"><button class="btn" data-act="fyrefresh">Try again</button></div>');
  if (fy.status !== 'ready') return span('<p class="empty sk">Finding titles like the ones you finished…</p>');
  let h = '';
  [['film', 'Films'], ['show', 'Shows'], ['anime', 'Anime']].forEach(([k, name]) => {
    const l = fyList(k); if (!l.length) return;
    h += `<div class="h2" style="grid-column:1/-1;margin:${h ? '10px' : '0'} 0 -4px"><h2>${name} for you</h2><small>${l.length}</small></div>`
      + (fyOpen[k] ? l : l.slice(0, 9)).map(o => card(keyOf(o.media, o.id), o, true)).join('')
      + (l.length > 9 ? span(`<div class="more-row" style="margin-top:0"><button class="btn" data-act="fyall" data-k="${k}" aria-expanded="${!!fyOpen[k]}">${fyOpen[k] ? 'Show fewer' : 'View all ' + l.length}</button></div>`) : '');
  });
  if (!h) return span('<p class="empty">No picks right now. Finish or rate more titles, then refresh.</p><div class="acts"><button class="btn" data-act="fyrefresh">Refresh picks</button></div>');
  return h + span('<p class="fine" style="margin:6px 0 0">Based on titles you finished and the genres you watch most. Anything already in your list is left out.</p><div class="acts"><button class="btn" data-act="fyrefresh">Refresh picks</button></div>');
}

/* ---------- views ---------- */
function periodStats(list) {   // from the dates logged since this feature exists; older history has none
  const mon = {}, y = today().slice(0, 4), best = []; let finY = 0;
  list.forEach(({ e, m }) => {
    const sn = seen(e, m), ser = isSeries(m), per = ser ? (sn ? minutes(e, m) / sn : (m.em || 0)) : (m.min || 0);
    Object.entries(e.a || {}).forEach(([ym, n]) => { n = Number(n) || 0; if (!/^\d{4}-\d{2}$/.test(ym) || n <= 0) return; const o = mon[ym] || (mon[ym] = { min: 0, films: 0, eps: 0 }); o.min += n * per; if (ser) o.eps += n; else o.films += n; });
    if (typeof e.wd === 'string' && e.wd.slice(0, 4) === y) { finY++; const r = rating(e, m); if (r) best.push({ t: m.t, r }); }
  });
  return { mon, finY, best: best.sort((a, b) => b.r - a.r).slice(0, 3) };
}
function periodHTML(list) {
  const per = periodStats(list), ym = today().slice(0, 7), y = ym.slice(0, 4), zero = { min: 0, films: 0, eps: 0 }, tm0 = per.mon[ym] || zero;
  if (!Object.keys(per.mon).length && !per.finY) return `<div class="sec"><h2>This month</h2><p class="empty">Nothing logged with a date yet. From now on, episodes you tick off and films you mark as watched inside a title are counted by month and by year.</p></div>`;
  const yr = Object.entries(per.mon).filter(([k]) => k.startsWith(y)).reduce((a, [, o]) => ({ min: a.min + o.min, films: a.films + o.films, eps: a.eps + o.eps }), zero);
  const tiles = o => `<div class="tiles mini"><div class="tile"><b>${fmtTime(o.min)}</b><span>Watched</span></div><div class="tile"><b>${o.films}</b><span>Films</span></div><div class="tile"><b>${o.eps.toLocaleString()}</b><span>Episodes</span></div></div>`;
  const last = []; for (let i = 5; i >= 0; i--) { const d = new Date(Number(y), Number(ym.slice(5)) - 1 - i, 1); last.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); }
  const mx = Math.max(1, ...last.map(k => (per.mon[k] || zero).min));
  return `<div class="sec two">
    <div><div class="h2"><h2>This month</h2></div>${tiles(tm0)}<div class="h2" style="margin-top:14px"><h2>${y} so far</h2><small>${per.finY} finished</small></div>${tiles(yr)}
      ${per.best.length ? `<p class="fine" style="margin-top:8px">Best of ${y}: ${per.best.map(x => esc(x.t) + ' ★ ' + fmtR(x.r)).join(', ')}</p>` : ''}</div>
    <div><div class="h2"><h2>Last 6 months</h2></div><div class="bars">${last.map(k => { const o = per.mon[k] || zero; return `<div class="brow"><span>${new Date(k + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })}</span><div class="bar"><i style="width:${Math.round(o.min / mx * 100)}%"></i></div><span class="v">${fmtTime(o.min)}</span></div>`; }).join('')}</div>
      <p class="fine" style="margin-top:8px">Counts what you log from now on. Titles you mark from a poster or import have no date.</p></div>
  </div>`;
}
function vHome() {
  const el = $('#v-home');
  if (isOut()) {
    put(el, `<div class="sec"><h2>Your watch history, in one place</h2>
      <p class="empty">Sign in to keep your own list of films, shows and anime: what you watched, where you stopped, your ratings and your screen time. You can browse Discover and Upcoming without an account.</p>
      <div class="acts"><button class="btn pri" data-act="login">Sign in or create an account</button></div></div>`);
    return;
  }
  if (!hasData()) { put(el, SKELETON); return; }
  const list = entries();
  let min = 0, done = 0;
  for (const { e, m } of list) { min += minutes(e, m); if (stateOf(e, m) === 'done') done++; }
  const mon = (periodStats(list).mon[today().slice(0, 7)] || { min: 0 }).min;   // watch time logged this month
  const watching = list.filter(x => isSeries(x.m) && phase(x.e, x.m) === 'watching').sort((a, b) => (b.e.u || 0) - (a.e.u || 0));
  const unf = list.filter(x => phase(x.e, x.m) === 'unfinished').sort((a, b) => (b.e.u || 0) - (a.e.u || 0));
  const cont = watching.filter(x => newSeason(x.e, x.m)).concat(watching.filter(x => !newSeason(x.e, x.m)));   // a new season that is out goes first
  const soon = list.filter(x => isSeries(x.m) && stateOf(x.e, x.m) === 'done' && comingSeason(x.m)).sort((a, b) => comingSeason(a.m).d.localeCompare(comingSeason(b.m).d));
  const flagged = list.filter(x => x.e.f && stateOf(x.e, x.m) === 'none');
  const top = list.filter(x => rating(x.e, x.m)).sort((a, b) => rating(b.e, b.m) - rating(a.e, a.m) || (b.e.u || 0) - (a.e.u || 0)).slice(0, 10);
  const go = (st, sort) => `<a class="more" href="#list" data-act="goto" data-st="${st}" data-sort="${sort}">See all</a>`;
  const keep = {}; el.querySelectorAll('.rail[id]').forEach(r => { keep[r.id] = r.scrollLeft; });
  const hr = new Date().getHours(), first = profile && String(profile.display_name || '').trim().split(/\s+/)[0];
  const html = `<p class="greet">${hr < 5 ? 'Good evening' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening'}${first ? ', ' + esc(first) : ''}.</p><div class="sec"><a class="hline" href="#profile" data-act="stats" aria-label="Your numbers: ${fmtTime(min)} of screen time, ${done} completed, ${fmtTime(mon)} this month. Open all your stats">
    <span class="hl big"><b>${fmtTime(min)}</b><small>Screen time</small></span><span class="hl"><b>${done}</b><small>Completed</small></span><span class="hl"><b>${fmtTime(mon)}</b><small>This month</small></span>
    <span class="uchev" aria-hidden="true">›</span></a></div>
  <div class="sec"><h2>Continue watching${cont.length > 5 ? go('watching', 'recent') : ''}</h2>${cont.length || soon.length ? '<div class="clist">' + cont.slice(0, 5).map(({ key, e, m }) => {
    const n = nextPos(e, m), ns = newSeason(e, m), air = m.next && m.next.d >= today() ? ' · new ' + fmtDate(m.next.d).replace(/ \d{4}$/, '') : '';
    return `<div class="crow">${poster(key, m, 1)}<div class="info" data-act="open" data-key="${key}"><b>${esc(m.t)}${ns ? ' <span class="pill done">New season</span>' : ''}</b><span>${ns ? 'Season ' + ns.n + ' is out · ' : n ? 'Next ' + (m.s.length > 1 ? 'S' + n.n + ' ' : '') + 'E' + n.i + ' · ' : ''}${seen(e, m)} of ${totalEps(m)}${ns ? '' : esc(air)}</span><div class="bar ${m.k}"><i style="width:${Math.round(prog(e, m) * 100)}%"></i></div></div>`
      + `<button class="btn" data-act="next" data-key="${key}" aria-label="Log one more episode of ${esc(m.t)}">+1 ep</button></div>`;
  }).join('') + soon.slice(0, 3).map(({ key, m }) => { const cs = comingSeason(m);
    return `<div class="crow">${poster(key, m, 1)}<div class="info" data-act="open" data-key="${key}"><b>${esc(m.t)} <span class="pill muted">New season soon</span></b><span>Season ${cs.n} starts ${esc(fmtDate(cs.d))}. You are caught up.</span></div><span></span></div>`;
  }).join('') + '</div>' : '<p class="empty">Nothing in progress. Open a show or anime in Discover and log an episode to see it here.</p>'}
    ${unf.length ? `<a class="ubox" href="#list" data-act="goto" data-st="unfinished" data-sort="recent" aria-label="Unfinished: ${unf.length} ${unf.length === 1 ? 'title' : 'titles'}. Open the list">
      <span class="ustack n${Math.min(3, unf.length)}" aria-hidden="true">${unf.slice(0, 3).map(({ m }) => `<i class="k-${m.k}" style="--h:${hue(m.t)}">${m.p ? `<img src="${IMG}w154${esc(m.p)}" alt="" loading="lazy">` : ''}</i>`).join('')}</span>
      <span class="uinfo"><b>Unfinished <em>${unf.length}</em></b><span><u>${esc(unf.slice(0, 2).map(x => x.m.t).join(', '))}</u>${unf.length > 2 ? '<s>+' + (unf.length - 2) + ' more</s>' : ''}</span></span>
      <span class="uchev" aria-hidden="true">›</span></a>` : ''}</div>
  <div class="sec"><h2>Your top rated${top.length ? go('all', 'rate') : ''}</h2>${top.length ? '<div class="rail" id="rail-top">' + top.map((x, i) => rcard(x.key, x.m, i + 1, rating(x.e, x.m))).join('') + '</div>'
    : '<p class="empty">Rate a film, or a season of a series, and your best ten line up here.</p>'}</div>
  <div class="sec"><h2>Flagged to watch <small>${flagged.length || ''}</small>${flagged.length ? go('flag', 'recent') : ''}</h2>${flagged.length ? '<div class="rail" id="rail-flag">' + flagged.map(x => card(x.key, x.m)).join('') + '</div>'
    : '<p class="empty">Tap the flag on any poster to keep it here until you start it.</p>'}</div>`;
  if (!put(el, html)) return;
  Object.keys(keep).forEach(id => { const r = $('#' + id); if (r) r.scrollLeft = keep[id]; });
}

const MOODS = {   // TMDB genre filters per mood: g = films and shows, a = anime (added to Animation)
  epic: { t: 'Epic worlds', g: { movie: '12|14', tv: '10759|10765' }, a: { movie: '14', tv: '10759' } },
  heart: { t: 'Emotional', g: { movie: '18|10749', tv: '18' }, a: { movie: '18', tv: '18' } },
  mind: { t: 'Mind-bending', g: { movie: '878|9648', tv: '9648|10765' }, a: { movie: '878', tv: '9648' } },
  dark: { t: 'Dark intensity', g: { movie: '53|27|80', tv: '80|9648' }, a: { movie: '53', tv: '80' } },
  short: { t: 'Under 2 hours', ts: 'Short episodes', rt: { movie: [60, 120], tv: [1, 30] } }
};
const MOOD_ICON = { epic: '<path d="M12 3l2.2 6.3L20.5 12l-6.3 2.2L12 20.5l-2.2-6.3L3.5 12l6.3-2.7z"/>', heart: '<path d="M12 20s-7-4.4-7-9.6A4 4 0 0 1 12 8a4 4 0 0 1 7 2.4C19 15.600 12 20 12 20z"/>',
  mind: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.500a4.250 4.250 0 0 0 0 8.500a4.250 4.250 0 0 1 0 8.500"/>', dark: '<path d="M19 14.500A7.500 7.500 0 0 1 9.500 5a7.500 7.500 0 1 0 9.500 9.500z"/>', short: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>' };
const moodOn = () => (disc.mood && MOODS[disc.mood] && disc.k !== 'foryou' && !disc.q.trim()) ? MOODS[disc.mood] : null;
function moodsHTML() {
  const series = disc.k === 'show' || disc.k === 'anime';
  return '<div class="moods" role="group" aria-label="Pick a mood">' + Object.keys(MOODS).map(id => { const on = disc.mood === id;
    return `<button class="mood m-${id}${on ? ' on' : ''}" data-act="mood" data-m="${id}" aria-pressed="${on}"><svg viewBox="0 0 24 24" aria-hidden="true">${MOOD_ICON[id]}</svg><span>${series && MOODS[id].ts ? MOODS[id].ts : MOODS[id].t}</span></button>`; }).join('') + '</div>';
}
function heroHTML() {   // the first title of the list that has a wide picture, shown large
  const o = disc.items.find(x => bdrop[keyOf(x.media, x.id)]); if (!o) return '';
  const key = keyOf(o.media, o.id), e = mine[key], sc = o.vote ? ' · ★ ' + fmtR(o.vote) : '';
  return `<div class="hero" data-act="open" data-key="${key}" role="button" tabindex="0" aria-label="Open ${esc(o.t)}" style="background-image:url(${IMG}w780${esc(bdrop[key])})">
    <div class="hin"><span class="hk">${KIND[o.k]}${o.y ? ' · ' + o.y : ''}${sc}</span><b>${esc(o.t)}</b>
    <span class="hbtns"><span class="btn pri">Open</span><button class="btn${e && e.f ? ' on' : ''}" data-act="flag" data-key="${key}">⚑ ${e && e.f ? 'Flagged' : 'Flag'}</button></span></div></div>`;
}
function listReq(page) {
  const k = disc.k, media = (k === 'film' || k === 'animefilm') ? 'movie' : 'tv', anime = k === 'anime' || k === 'animefilm';
  const md = moodOn();
  if (disc.sort === 'trending' && !anime && !md) return ['/trending/' + media + '/week', { page }, media];
  const p = { page, include_adult: 'false' };
  if (anime) { p.with_genres = 16; p.with_original_language = 'ja'; }
  if (md && md.rt) { p['with_runtime.gte'] = md.rt[media][0]; p['with_runtime.lte'] = md.rt[media][1]; }
  else if (md) p.with_genres = anime ? '16,' + md.a[media] : md.g[media];
  if (disc.sort === 'random') {   // a random page of the well-rated titles of any year; the page number is picked by the caller
    p.sort_by = 'vote_count.desc'; p['vote_average.gte'] = media === 'movie' && !anime ? 6.5 : 7; p['vote_count.gte'] = anime ? (media === 'movie' ? 60 : 40) : media === 'movie' ? 400 : 100;
    return ['/discover/' + media, p, media];
  }
  if (disc.sort === 'new') {
    const f = media === 'movie' ? 'primary_release_date' : 'first_air_date';
    p.sort_by = f + '.desc'; p[f + '.lte'] = today(); p['vote_count.gte'] = anime ? (media === 'movie' ? 10 : 5) : media === 'movie' ? 40 : 15;
    return ['/discover/' + media, p, media];
  }
  if (disc.sort === 'popular') p.sort_by = 'vote_count.desc';
  else if (disc.sort === 'trending') p.sort_by = 'popularity.desc';
  else { p.sort_by = 'vote_average.desc'; p['vote_count.gte'] = Math.round((anime ? 200 : media === 'movie' ? 3000 : 1000) / (md ? 3 : 1)); }
  return ['/discover/' + media, p, media];
}
async function loadDiscover(reset) {
  if (!hasTmdb) return;
  if (disc.k === 'foryou' && !disc.q.trim()) { disc.token++; disc.items = []; disc.page = 0; disc.pages = 1; disc.busy = false; vDiscover(); loadForYou(); return; }
  if (reset) { disc.page = 0; disc.pages = 1; disc.items = []; disc.token++; { const rk = disc.k + ':' + (disc.mood || ''); if (disc.rk !== rk) rndSeen.clear(); disc.rk = rk; } rndUsed.forEach(u => rndSeen.add(u)); rndUsed.clear(); }
  else if (disc.busy || disc.page >= disc.pages) return;
  const token = disc.token; disc.busy = true; vDiscover();
  try {
    let d, media;
    const page = disc.page + 1, q = disc.q.trim();
    if (q) d = await tm('/search/multi', { query: q, page, include_adult: 'false' });
    else {
      if (disc.k === 'anime' && disc.sort === 'trending' && page === 1 && aniOk() && !moodOn()) { try { const items = await aniTrending(); if (items.length >= 8) d = { lite: items, total_pages: 1 }; } catch (err) { /* TMDB's list instead */ } }
      if (!d && disc.sort === 'random') {
        const cat = disc.k + (moodOn() ? ':' + disc.mood : ''); let rp = rndPage(cat), req = listReq(rp); media = req[2];
        d = rp ? await tm(req[0], req[1]) : { results: [], total_pages: disc.pages };
        if (token !== disc.token) return;
        const tp = Math.max(1, Math.min(d.total_pages || 1, 500)); rndUsed.add(rp);
        if (rndTotal[cat] !== tp) { rndTotal[cat] = tp; try { localStorage.setItem(RND, JSON.stringify(rndTotal)); } catch (err) { /* storage full or blocked */ } }
        if (rp > tp) { [...rndUsed].forEach(u => { if (u > tp) rndUsed.delete(u); }); rp = rndPage(cat);   // the first guess was past the end of this category: draw again inside it
          if (rp) { req = listReq(rp); d = await tm(req[0], req[1]); if (token !== disc.token) return; rndUsed.add(rp); } }
        d = { results: mixUp((d.results || []).slice()), total_pages: tp, used: rndUsed.size };
      }
      if (!d) { const [path, params, md] = listReq(page); media = md; d = await tm(path, params); }
    }
    if (token !== disc.token) return;
    disc.page = d.used || page; disc.pages = Math.min(d.total_pages || 1, 500);
    const have = new Set(disc.items.map(o => keyOf(o.media, o.id)));
    (d.lite || (d.results || []).map(r => toLite(r, media)).filter(Boolean)).forEach(o => { if (!have.has(keyOf(o.media, o.id))) disc.items.push(o); });
  } catch (e) { if (token === disc.token) toast(e.message || 'Couldn\u2019t load titles.'); }
  finally { if (token === disc.token) { disc.busy = false; vDiscover(); } }
}
function vDiscover() {
  document.querySelectorAll('[data-act="dk"]').forEach(c => c.classList.toggle('on', c.dataset.k === disc.k && !disc.q.trim()));
  $('#d-sort').disabled = !!disc.q.trim();
  const g = $('#d-grid');
  if (disc.k === 'foryou' && !disc.q.trim()) { $('#d-sort').disabled = true; $('#d-more').hidden = true; put(g, fyHTML()); return; }
  const top = disc.q.trim() ? '' : moodsHTML();
  if (!disc.items.length) put(g, top + `<p class="empty" style="grid-column:1/-1">${disc.busy ? 'Loading titles…' : moodOn() ? 'Nothing matches this mood here. Tap the mood again to clear it.' : disc.q.trim() ? 'No film, show or anime has that name. Search by the title of the series or film: episode names can\u2019t be searched.' : 'Nothing to show yet.'}</p>`);
  else put(g, (disc.q.trim() ? '' : heroHTML()) + top + (disc.sort === 'random' && !disc.q.trim() ? `<div class="rbar"><span>A random mix, from any year</span><button class="btn" data-act="shuffle"${disc.busy ? ' disabled' : ''}>↻ Shuffle</button></div>` : '')
    + disc.items.map(o => card(keyOf(o.media, o.id), disc.sort === 'new' && !disc.q.trim() ? Object.assign({ sd: 1 }, o) : o, true)).join(''));
  const more = $('#d-more'); more.hidden = !disc.items.length || disc.page >= disc.pages; more.disabled = disc.busy; more.textContent = disc.busy ? 'Loading…' : 'Load more';
}
function vList() {
  document.querySelectorAll('[data-act="lk"]').forEach(c => c.classList.toggle('on', c.dataset.k === lf.k));
  const g = $('#l-grid'), cnt = $('#l-count');
  if (isOut()) { cnt.textContent = ''; put(g, '<p class="empty" style="grid-column:1/-1">Sign in to see your list.</p>'); return; }
  if (!hasData()) { cnt.textContent = ''; put(g, '<p class="empty" style="grid-column:1/-1">Loading your list…</p>'); return; }
  const names = listNames(), gs = {}, all = entries();
  all.forEach(({ m }) => (m.g || []).forEach(g => { gs[g] = (gs[g] || 0) + 1; }));
  if (lf.list && !names.some(x => x.n === lf.list)) { lf.list = ''; lf.ren = lf.del = false; }
  if (lf.g && !gs[lf.g]) lf.g = '';
  const gsel = $('#l-genre'), lsel = $('#l-list'), tools = $('#l-tools');
  if (gsel) { put(gsel, '<option value="">Any genre</option>' + Object.keys(gs).sort().map(g => `<option value="${esc(g)}">${esc(g)} (${gs[g]})</option>`).join('')); gsel.value = lf.g; }
  if (lsel) { put(lsel, '<option value="">All titles</option>' + names.map(x => `<option value="${esc(x.n)}">List: ${esc(x.n)} (${x.c})</option>`).join('')); lsel.value = lf.list; }
  if (tools) put(tools, !lf.list ? '' : lf.ren ? `<input id="l-ren" maxlength="30" value="${esc(lf.list)}" aria-label="New name for the list" autocomplete="off"><button class="btn pri" data-act="lrensave">Save</button>`
    : `<button class="btn" data-act="lren">Rename</button><button class="btn" data-act="ldel">${lf.del ? 'Tap again to delete' : 'Delete list'}</button>`);
  const q = plain(lf.q), filtered = !!(q || lf.g || lf.list || lf.k !== 'all' || lf.st !== 'all');
  const fb = $('#l-filt'), nf = (lf.st !== 'all') + !!lf.g + !!lf.list; if (fb) { fb.textContent = 'Filters' + (nf ? ' · ' + nf : ''); fb.classList.toggle('on', nf > 0); }
  let l = all.filter(({ e, m }) => (lf.k === 'all' || m.k === lf.k) && (lf.st === 'all' || (lf.st === 'flag' ? (e.f && stateOf(e, m) === 'none') : phase(e, m) === lf.st))
    && (!lf.g || (m.g || []).includes(lf.g)) && (!lf.list || own(e.l, lf.list)) && (!q || plain(m.t).includes(q)));
  const inOrder = lf.list && lf.sort === 'recent';
  const by = { recent: (a, b) => (b.e.u || 0) - (a.e.u || 0), az: (a, b) => a.m.t.localeCompare(b.m.t), rate: (a, b) => rating(b.e, b.m) - rating(a.e, a.m), year: (a, b) => (b.m.y || 0) - (a.m.y || 0) };
  l.sort(inOrder ? (a, b) => (a.e.l[lf.list] || 0) - (b.e.l[lf.list] || 0) : by[lf.sort]);
  cnt.textContent = l.length + (l.length === 1 ? ' title' : ' titles') + (inOrder && l.length > 1 ? ' · in the order you added them' : '');
  put(g, l.length ? l.map(x => card(x.key, x.m, 'w')).join('') : `<p class="empty" style="grid-column:1/-1">${filtered && all.length ? 'Nothing in your list matches these filters.' : 'Nothing here yet. Flag, watch or rate something in Discover and it lands in your list.'}</p>`);
}
async function loadUpcoming() {
  if (up.loaded || !hasTmdb) return; up.loaded = true;
  const from = today(), anime = { with_genres: 16, with_original_language: 'ja' };
  const get = (media, extraP) => tm('/discover/' + media, Object.assign({ sort_by: 'popularity.desc', include_adult: 'false',
    [media === 'movie' ? 'primary_release_date.gte' : 'first_air_date.gte']: from }, extraP)).then(d => (d.results || []).map(r => toLite(r, media)).filter(Boolean)).catch(() => []);
  const [f, s, a, af] = await Promise.all([get('movie', {}), get('tv', {}), get('tv', anime), get('movie', anime)]);
  const byDate = (x, y) => x.date.localeCompare(y.date);
  up.film = f.filter(o => o.k !== 'anime' && o.date > from).sort(byDate);
  up.show = s.filter(o => o.k !== 'anime' && o.date > from).sort(byDate);
  up.anime = a.concat(af).filter(o => o.date > from).sort(byDate);
  if (view === 'upcoming') vUpcoming();
}
function uRow(key, o, when, note) {
  const e = mine[key];
  return `<div class="urow">${poster(key, o, 1)}<div class="info" data-act="open" data-key="${key}"><span class="when">${esc(when)}</span><b>${esc(o.t)}</b><span class="pill ${o.k}">${KIND[o.k]}</span> <span class="nt">${esc(note || '')}</span></div>`
    + `<button class="btn${e && e.f ? ' on' : ''}" data-act="flag" data-key="${key}" aria-pressed="${!!(e && e.f)}">${e && e.f ? 'Flagged' : 'Flag'}</button></div>`;
}
const upOpen = {};
function vUpcoming() {
  const t = today(), yours = [];
  for (const { key, e, m } of entries()) {
    if (e.h) continue;
    if (isSeries(m) && m.next && m.next.d >= t) yours.push({ d: m.next.d, h: uRow(key, m, fmtDate(m.next.d), 'Season ' + m.next.s + ', episode ' + m.next.e) });
    else if (comingSeason(m)) yours.push({ d: comingSeason(m).d, h: uRow(key, m, fmtDate(comingSeason(m).d), 'Season ' + comingSeason(m).n + ' starts') });
    else if (m.date && m.date > t) yours.push({ d: m.date, h: uRow(key, m, fmtDate(m.date), isSeries(m) ? 'Premiere' : 'Release') });
    else if (e.f && !m.date) yours.push({ d: '9999', h: uRow(key, m, 'No date yet', 'Flagged, waiting for an announcement') });
  }
  yours.sort((a, b) => a.d.localeCompare(b.d));
  const cut = (k, arr) => upOpen[k] ? arr : arr.slice(0, 10);   // the ten soonest, until "View all" is tapped
  const more = (k, n) => n > 10 ? `<div class="more-row" style="margin-top:10px"><button class="btn" data-act="upall" data-k="${k}" aria-expanded="${!!upOpen[k]}">${upOpen[k] ? 'Show fewer' : 'View all ' + n}</button></div>` : '';
  const sec = (title, l, k) => `<div class="sec" id="up-${k}"><h2>${title} <small>${l.length > 10 ? (upOpen[k] ? l.length : '10 of ' + l.length) : ''}</small></h2>${l.length ? '<div class="ulist">' + cut(k, l).map(o => uRow(keyOf(o.media, o.id), o, fmtDate(o.date), '')).join('') + '</div>' + more(k, l.length)
    : `<p class="empty">${up.loaded && hasTmdb ? 'Nothing dated right now.' : 'Loading…'}</p>`}</div>`;
  put($('#v-upcoming'), `<div class="sec" id="up-yours"><h2>From your list <small>new episodes and flagged releases</small></h2>${yours.length ? '<div class="ulist">' + cut('yours', yours).map(x => x.h).join('') + '</div>' + more('yours', yours.length)
    : '<p class="empty">Flag an unreleased title, or track a show that is still airing, and its next date appears here. To follow something with no date yet, find it with search in Discover and flag it.</p>'}</div>`
    + sec('Films', up.film, 'film') + sec('Shows', up.show, 'show') + sec('Anime', up.anime, 'anime'));
}

/* ---------- title sheet ---------- */
async function openTitle(key) {
  authMode = null; recOpen = false; listOpen = false; wdOpen = false; rateOpen = ''; cur = key; vSheet(); $('#sheet').scrollTop = 0;
  const [media, id] = split(key);
  if (!hasTmdb) return;
  try {
    loadExtras(key).then(() => { if (cur === key) vSheet(true); }, () => {});
    const m = await fetchMeta(media, id);
    const e = mine[key]; let changed = false;
    if (e && user) { const old = JSON.stringify(Object.assign({}, e.m, { at: 0 })); if (old !== JSON.stringify(Object.assign({}, m, { at: 0 }))) { e.m = m; save(key); changed = true; } else e.m = m; }
    if (cur === key) vSheet(true); if (changed) paintView();
    seasonTrailer(key, m);
    const col = extra[key] && extra[key].col;
    if (col) { try { await loadCollection(col.id); if (cur === key) vSheet(true); } catch (err) { /* the film still works without its collection */ } }
    if (!col) loadRelated(key).then(() => { if (cur === key) vSheet(true); }, () => {});
    if (isSeries(m) && m.s.length && released(m)) {
      const p = nextPos(mine[key], m), n = p ? p.n : m.s[m.s.length - 1].n;
      openS.add(key + ':' + n); if (cur === key) vSheet(true);
      await loadSeason(key, n); if (cur === key) vSheet(true);
    }
  } catch (err) { if (cur === key) toast(err.message || 'Couldn\u2019t load details.'); }
}
function provMeta(key) {   // what the list already told us about a title, shaped like its full details
  const o = lite[key]; if (!o) return null;
  const media = split(key)[0], b = brief[key] || {}, names = (genreNames && genreNames[media]) || {};
  const m = { t: o.t, p: o.p || '', k: o.k, y: o.y, date: o.date || '', g: (b.gi || []).map(i => names[i]).filter(Boolean).slice(0, 3), prov: 1 };
  if (media === 'tv') m.s = []; else m.min = 0;
  return m;
}
const sheetBody = () => { const b = $('#sheet-body'); b.__h = null; return b; };
function vSheet(soft) {
  if (authMode) return vAuth();
  if (!cur) { $('#scrim').hidden = true; return; }
  if (soft && (starDrag || (document.activeElement && document.activeElement.closest('#sheet select, #sheet .recbox, #sheet .lbox, #sheet .wdbox')))) return;
  $('#sheet').classList.add('full');
  const key = cur, m = metaOf(key) || provMeta(key), o = m || lite[key], e = mine[key] || {}, x = extra[key] || {};
  if (!o) { sheetBody().innerHTML = '<button class="x" data-act="close" aria-label="Close">×</button><p class="empty">Loading…</p>'; $('#scrim').hidden = false; return; }
  let h = `<button class="x" data-act="close" aria-label="Close">×</button><div class="bd"${bdrop[key] ? ` style="background-image:url(${IMG}w780${esc(bdrop[key])})"` : ` style="--h:${hue(o.t)}"`}></div><div class="sh">${o.p ? `<div class="pz" data-act="zoom" data-key="${key}" role="button" tabindex="0" aria-label="Open the poster of ${esc(o.t)}">${poster(key, o, 0, 1)}</div>` : poster(key, o, 0, 1)}<div><h3>${esc(o.t)}</h3>`;
  if (!m) { h += `<div class="meta">${esc(o.y || '')}</div><div class="pills"><span class="pill ${o.k}">${KIND[o.k]}</span></div></div></div><p class="meta">Loading details…</p>`; sheetBody().innerHTML = h; $('#scrim').hidden = false; return; }
  const ser = isSeries(m), rel = released(m), r = rating(e, m), s = stateOf(e, m), uf = ser ? unfin(e, m) : '';
  const epsAll = ser ? (totalEps(m) || m.s.reduce((a, x2) => a + x2.c, 0)) : 0;
  const len = ser ? (epsAll ? (outSeasons(m).length > 1 ? outSeasons(m).length + ' seasons, ' : '') + epsAll + (epsAll === 1 ? ' episode' : ' episodes') : '') : (m.min ? fmtTime(m.min) : '');
  const cs = ser && outSeasons(m).length ? comingSeason(m) : null;   // a first season that has not started is already covered by the "Out" date
  h += `<div class="meta">${esc([m.y || '', len].filter(Boolean).join(' · '))}<span class="rs" data-sr="${key}">${scoreLine(key)}</span></div>
    <div class="pills"><span class="pill ${m.k}">${KIND[m.k]}</span>${(m.g || []).map(g => `<span class="pill muted">${esc(g)}</span>`).join('')}
    ${!rel ? `<span class="pill muted">Out ${esc(fmtDate(m.date))}</span>` : s === 'done' ? '<span class="pill done">Completed</span>' : s === 'watching' ? `<span class="pill muted">${uf ? 'Unfinished' : 'Watching'}</span>` : ''}
    ${m.on && rel ? '<span class="pill muted">Still airing</span>' : ''}</div>
    ${uf ? `<div class="meta">Unfinished: ${uf === 'hold' ? 'you stopped' + (lastSeen(e, m) ? ' at ' + lastSeen(e, m) : ' it') : 'no episode logged since ' + esc(fmtDate(new Date(lastLog(e)).toISOString().slice(0, 10)))}</div>` : ''}
    ${r ? `<div class="meta">Your rating: <b style="color:var(--accent)">★ ${fmtR(r)}</b>${ser && m.s.length > 1 ? ' (average of rated seasons)' : ''}</div>` : ''}
    ${(ser ? s === 'done' : !!e.w) ? `<div class="meta">${ser ? 'Finished' : 'Watched'}: <b>${e.wd ? esc(fmtDate(e.wd)) : 'no date'}</b> <button class="lnk" data-act="wdtog" aria-expanded="${wdOpen}">${e.wd ? 'Change' : 'Set date'}</button></div>` : ''}
    ${cs ? `<div class="meta">New season: Season ${cs.n} starts ${esc(fmtDate(cs.d))}</div>` : ''}
    ${ser && m.next && m.next.d >= today() ? `<div class="meta">Next episode: ${esc(fmtDate(m.next.d))} (S${m.next.s} E${m.next.e})</div>` : ''}
  </div></div>`;
  if (wdOpen && (ser ? s === 'done' : !!e.w)) h += `<div class="wdbox srow"><label class="fine" for="wd-in" style="margin:0">${ser ? 'The day you finished it' : 'The day you watched it'}</label><div class="lnew"><input type="date" id="wd-in" max="${today()}" value="${esc(e.wd || today())}"><button class="btn pri" data-act="wdsave" data-key="${key}">Save</button>${e.wd ? `<button class="btn" data-act="wdclear" data-key="${key}">No date</button>` : ''}</div></div>`;
  const hd = h; h = '';   // everything above is the header: it is drawn once and left alone while the rest fills in
  h += friendLines(key);
  const ov = x.overview || (brief[key] || {}).ov || '';
  if (ov) h += `<p class="over">${esc(ov)}</p>`;
  if (hasTmdb) {
    const pv = p => `<span class="pv">${p.l ? `<img src="${IMG}w92${esc(p.l)}" alt="" loading="lazy">` : ''}${esc(p.n)}</span>`, wp = x.wp, any = wp && (wp.stream.length || wp.rent.length);
    h += `<div class="wp"><div class="wph"><b>Where to watch in ${esc(regionName)}</b><span class="fine">${wp && wp.link ? `<a href="${esc(wp.link)}" target="_blank" rel="noopener">All options</a> · ` : ''}JustWatch</span></div><div class="pvs">`
      + (wp === undefined ? '' : any ? wp.stream.map(pv).join('') + (wp.rent.length ? '<span class="fine">Rent or buy:</span>' + wp.rent.map(pv).join('') : '')
        : `<span class="fine">${x.wpErr ? 'Couldn\u2019t check right now.' : 'No streaming service is listed yet.'}</span>`) + '</div></div>';
  }
  h += `<div class="acts"><button class="btn${e.f ? ' on' : ''}" data-act="flag" data-key="${key}" aria-pressed="${!!e.f}">⚑ ${e.f ? 'Flagged' : 'Flag to watch'}</button>`;
  if (rel) {
    if (ser && m.s.length) h += `<button class="btn pri" data-act="all" data-key="${key}">Mark all watched</button><button class="btn" data-act="clear" data-key="${key}">Clear progress</button>`
      + (s === 'watching' ? `<button class="btn${uf ? ' on' : ''}" data-act="hold" data-key="${key}" aria-pressed="${!!uf}">${uf ? 'Resume watching' : 'Stop watching'}</button>` : '');
    else if (!ser) h += `<button class="btn${e.w ? ' on' : ' pri'}" data-act="watch" data-key="${key}">${e.w ? '✓ Watched (undo)' : 'Mark watched'}</button>`;
    else if (m.prov) h += '<button class="btn pri" disabled>Mark all watched</button><button class="btn" disabled>Clear progress</button>';   // same buttons, live once the episode list is known
  }
  if (social.friends.length) h += `<button class="btn${recOpen ? ' on' : ''}" data-act="rectog">Recommend</button>`;
  const inl = Object.keys(e.l || {});
  if (user) h += `<button class="btn${listOpen || inl.length ? ' on' : ''}" data-act="ltog" aria-expanded="${listOpen}">☰ Lists${inl.length ? ' <small>' + inl.length + '</small>' : ''}</button>`;
  if (x.yt || (x.yt === '' && aniTrailerId(key))) h += `<button class="btn" data-act="trailer" data-key="${key}">▶ Trailer${x.ytS ? ' · S' + x.ytS : ''}</button>`;   // plays inside the app
  else if (hasTmdb) h += `<button class="btn" disabled>${x.yt === undefined ? '▶ Trailer' : 'No trailer'}</button>`;   // the button keeps its place either way
  h += '</div>';
  if (listOpen && user) { const names = listNames();
    h += `<div class="lbox srow"><div class="fine" style="margin:0 0 6px">${names.length ? 'Tap a list to add or remove this title' : 'You have no lists yet. Name your first one, for example a watch order.'}</div>`
      + (names.length ? `<div class="acts" style="margin:0 0 8px">${names.map(l => `<button class="btn${own(e.l, l.n) ? ' on' : ''}" data-act="lset" data-key="${key}" data-name="${esc(l.n)}" aria-pressed="${own(e.l, l.n)}">${own(e.l, l.n) ? '✓ ' : ''}${esc(l.n)}</button>`).join('')}</div>` : '')
      + `<div class="lnew"><input id="list-new" maxlength="30" placeholder="New list name" aria-label="New list name" autocomplete="off"><button class="btn pri" data-act="lnew" data-key="${key}">Add</button></div></div>`; }
  if (recOpen && social.friends.length) h += `<div class="recbox srow"><label class="fine" for="rec-note" style="margin:0">Add a note (optional), then pick a friend</label><input id="rec-note" maxlength="280" autocomplete="off" style="width:100%;min-height:38px;border:1px solid var(--line);background:var(--bg);border-radius:8px;padding:6px 10px;margin:6px 0"><div class="acts" style="margin:0">${social.friends.map(id => social.recAll.some(r => r.from_user === user.id && r.to_user === id && recKey(r) === key) ? `<button class="btn" disabled>✓ Sent to ${esc(nameOf(id))}</button>` : `<button class="btn pri" data-act="recsend" data-id="${id}" data-key="${key}">Send to ${esc(nameOf(id))}</button>`).join('')}</div></div>`;
  if (rel && !ser) h += starsHTML(key, '', e.r, 'Your rating');
  if (rel && ser) h += m.s.map(sn => {
    const n = sn.n, c = sn.c, ws = watchedSet(e, n), w = Math.min(c, ws.length), sr = Number(e.s && e.s[n] && e.s[n].r) || 0, name = m.s.length === 1 ? 'Episodes' : 'Season ' + n;
    const sk = key + ':' + n, open = openS.has(sk), eps = seasons[sk];
    let list = '';
    if (open && eps) { const pics = eps.some(ep => ep.st), bg = m.p ? ` style="background-image:url(${IMG}w342${esc(m.p)})"` : '';   // photo rows only when this season has photos; a missing one gets a numbered tile over the poster
      list = `<div class="eps${pics ? ' ph' : ''}">` + eps.map(ep => { const on = ws.includes(ep.i), un = !aired(ep), when = un ? (ep.date ? 'Airs ' + esc(fmtDate(ep.date)) : 'Not aired') : esc(fmtDate(ep.date));
        const head = `<button class="epi${on ? ' on' : ''}" data-act="epi" data-key="${key}" data-s="${n}" data-i="${ep.i}" aria-pressed="${on}"${un && !on ? ' disabled' : ''}>`;
        if (!pics) return head + `<span class="ck">${on ? '✓' : ''}</span><span class="en">E${ep.num}</span><span class="et">${esc(ep.name || 'Episode ' + ep.num)}</span><span class="ed">${when}</span></button>`;
        return head + (ep.st ? `<span class="eth"><img src="${IMG}w300${esc(ep.st)}" alt="" width="96" height="54" loading="lazy" decoding="async" fetchpriority="low"></span>` : `<span class="eth no"${bg}><i>${ep.num}</i></span>`)
          + `<span class="eb"><span class="et"><b>E${ep.num}</b>${esc(ep.name || 'Episode ' + ep.num)}</span><span class="ed">${when}${ep.rt && !un ? ' · ' + ep.rt + 'm' : ''}</span></span><span class="ck">${on ? '✓' : ''}</span></button>`; }).join('') + '</div>'
        + (!pics && eps.some(aired) ? '<p class="fine epn">TMDB has no episode pictures for this season.</p>' : ''); }
    else if (open) list = '<p class="meta">Loading episodes…</p>';
    const future = !!(sn.d && sn.d > today());
    const as = m.k === 'anime' && m.s.length > 1 ? aniSeason(key, sn) : 0;
    return `<div class="srow"><div class="sl"><b>${name}${as ? ` <small class="as" title="AniList score for this season"><i>★</i> ${as.toFixed(1)}</small>` : ''}</b><span>${future ? 'Starts ' + esc(fmtDate(sn.d)) : w + ' / ' + c + (w >= c ? ' · done' : '')}</span></div>
      <div class="sc"><button class="btn" data-act="tog" data-key="${key}" data-s="${n}" aria-expanded="${open}">Episodes ${open ? '▴' : '▾'}</button>
      <button class="btn" data-act="ep1" data-key="${key}" data-s="${n}"${w >= c || future ? ' disabled' : ''}>+1</button>
      <button class="btn${w >= c ? ' on' : ''}" data-act="sdone" data-key="${key}" data-s="${n}"${future ? ' disabled' : ''}>${w >= c ? '✓ Done' : 'All'}</button>
      <button class="btn rbtn${sr || rateOpen === sk ? ' on' : ''}" data-act="srate" data-key="${key}" data-s="${n}" aria-expanded="${rateOpen === sk}" aria-label="${sr ? 'Your rating for ' + name + ': ' + fmtR(sr) + '. Change' : 'Rate ' + name}">${sr ? '<i>★</i> ' + fmtR(sr) : 'Rate'}</button></div>
      ${rateOpen === sk ? starsHTML(key, n, sr, 'Your rating for ' + name) : ''}
      <div class="bar ${m.k}"><i style="width:${Math.round(w / c * 100)}%"></i></div>${list}</div>`;
  }).join('');
  if (m.prov && rel && ser) h += '<p class="meta sk">Loading episodes…</p>';
  if (rel && !m.prov && (ser || m.min)) h += `<p class="fine">Screen time counted: ${fmtTime(minutes(e, m))}.</p>`;
  const md = h; h = '';
  if (x.col) {
    const parts = collections[x.col.id];
    if (parts && parts.length > 1) {
      const seenN = parts.filter(o => { const pe = mine[keyOf(o.media, o.id)]; return pe && pe.w; }).length;
      h += `<div class="sec" style="margin:24px 0 0"><h2>${esc(x.col.name)} <small>${seenN} of ${parts.length} watched</small></h2><div class="grid">${parts.map(o => card(keyOf(o.media, o.id), o, true)).join('')}</div></div>`;
    } else if (!parts) h += `<p class="meta" style="margin-top:20px">Loading ${esc(x.col.name)}…</p>`;
  }
  if (!x.col && related[key] && related[key].length)
    h += `<div class="sec" style="margin:24px 0 0"><h2>Related titles <small>similar picks from TMDB</small></h2><div class="grid">${related[key].map(o => card(keyOf(o.media, o.id), o, true)).join('')}</div></div>`;
  const body = $('#sheet-body');
  if (!$('#sh-a')) { body.__h = null; body.innerHTML = '<div id="sh-a"></div><div id="sh-b"></div><div id="sh-c"></div>'; }
  put($('#sh-a'), hd); put($('#sh-b'), md); put($('#sh-c'), h); $('#scrim').hidden = false;
}

/* ---------- viewer: the poster at full size, and trailers played inside the app.
   Nothing of this loads until it is asked for, so opening a title costs the same as before ---------- */
const viewerOpen = () => { const v = $('#viewer'); return !!v && !v.hidden; };
function openViewer(html, label, tapCloses) {
  const v = $('#viewer'); v.setAttribute('aria-label', label); v.classList.toggle('tap', !!tapCloses); $('#viewer-in').innerHTML = html; v.hidden = false;
  if (!(history.state && history.state.viewer)) history.pushState({ sheet: !$('#scrim').hidden, viewer: true }, '');   // so the back gesture closes the viewer and leaves the title open
}
function closeViewer() { if (!viewerOpen()) return; stopTrailer(); $('#viewer').hidden = true; $('#viewer-in').innerHTML = ''; }
const leaveViewer = () => { if (history.state && history.state.viewer) history.back(); else closeViewer(); };
function openPoster(key) {
  const o = metaOf(key) || lite[key]; if (!o || !o.p) return;
  openViewer(`<div class="vposter" role="img" aria-label="Poster of ${esc(o.t)}" style="background-image:url(${IMG}w780${esc(o.p)}),url(${IMG}w342${esc(o.p)})"></div>`, 'Poster of ' + o.t, true);   // the small one is already loaded and shows at once; the sharp one covers it when it arrives
}
const YTBAD = 'wl-ytbad-v1'; let ytBad = {}, ytApiP = null, tr = null;   // trailers that could not be played on this device, so the next visit starts with one that can
try { ytBad = JSON.parse(localStorage.getItem(YTBAD) || '{}') || {}; } catch (err) { ytBad = {}; }
const ytIsBad = k => !!ytBad[k] && Date.now() - ytBad[k] < 30 * DAY;
function ytMarkBad(k) {
  ytBad[k] = Date.now(); const ks = Object.keys(ytBad);
  if (ks.length > 300) ks.sort((a, b) => ytBad[a] - ytBad[b]).slice(0, ks.length - 300).forEach(x => delete ytBad[x]);
  try { localStorage.setItem(YTBAD, JSON.stringify(ytBad)); } catch (err) { /* storage full or blocked */ }
}
function ytApi() {   // YouTube's player script, fetched the first time a trailer is opened
  if (window.YT && window.YT.Player) return Promise.resolve();
  return ytApiP || (ytApiP = new Promise((res, rej) => {
    const prev = window.onYouTubeIframeAPIReady, fail = () => { ytApiP = null; rej(new Error('YouTube could not be reached')); };
    window.onYouTubeIframeAPIReady = () => { if (typeof prev === 'function') prev(); res(); };
    const el = document.createElement('script'); el.src = 'https://www.youtube.com/iframe_api'; el.async = true; el.onerror = fail; document.head.appendChild(el);
    setTimeout(() => { if (!(window.YT && window.YT.Player)) fail(); }, 12000);
  }));
}
const aniTrailerId = key => (isAnimeKey(key) && aniOk() && scores[key] && scores[key][3] > 0) ? scores[key][3] : 0;   // anime: AniList may know one more trailer
const trailerMsg = t => { const el = $('#vt-msg'); if (el) { el.textContent = t; el.hidden = !t; } };
function trailerUI() {
  if (!tr) return; const t = tr.list[tr.i], n = tr.list.length;
  const nm = $('#vt-name'); if (nm) nm.textContent = t ? [t.n, n > 1 ? (tr.i + 1) + ' of ' + n : ''].filter(Boolean).join(' · ') : '';
  const o = $('#vt-open'); if (o) { o.hidden = !t; if (t) o.href = 'https://www.youtube.com/watch?v=' + t.k; }
  const nx = $('#vt-next'); if (nx) nx.hidden = n < 2;
}
function stopTrailer() { if (!tr) return; clearTimeout(tr.t); try { if (tr.player && tr.player.destroy) tr.player.destroy(); } catch (err) { /* already gone */ } tr = null; }
function openTrailer(key) {
  const x = extra[key] || {}, m = metaOf(key) || lite[key]; if (!m) return;
  let list = (x.yts && x.yts.length ? x.yts : x.yt ? [{ k: x.yt, n: '' }] : []).slice();
  list = list.filter(t => !ytIsBad(t.k)).concat(list.filter(t => ytIsBad(t.k)));   // ones that failed here before are tried last
  if (!list.length && !aniTrailerId(key)) return;
  const q = encodeURIComponent(m.t + (isSeries(m) ? (x.ytS ? ' season ' + x.ytS : '') : m.y ? ' ' + m.y : '') + ' trailer');
  stopTrailer(); const me = tr = { key, list, i: 0, failed: new Set() };
  openViewer(`<div class="vt"><div class="vtbox"><div id="yt-slot"></div></div>
    <div class="vtcap"><b>${esc(m.t)}</b><span id="vt-name"></span></div><p class="vtmsg" id="vt-msg" role="status">Loading trailer…</p>
    <div class="acts vtacts"><button class="btn" data-act="vnext" id="vt-next" hidden>Next trailer</button><a class="btn" id="vt-open" target="_blank" rel="noopener" href="https://www.youtube.com/" hidden>Open in YouTube</a><a class="btn" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${q}">Search YouTube</a></div></div>`, 'Trailer: ' + m.t);
  trailerUI();
  if (!list.length) { trailerMore(me); return; }
  ytApi().then(() => { if (tr === me) trailerPlay(); }, () => { if (tr === me) trailerMsg('YouTube could not be reached. Try the buttons below.'); });
}
function trailerPlay() {
  const me = tr, id = me.list[me.i].k; trailerUI(); clearTimeout(me.t);
  const box = $('.vtbox'); if (box) box.classList.remove('off');
  me.t = setTimeout(() => { if (tr === me && !me.ready) trailerMsg('Still loading. If it does not start, try the buttons below.'); }, 9000);
  if (me.player && me.ready) { try { me.player.loadVideoById(id); } catch (err) { trailerFail(5); } return; }
  if (me.player) return;   // the player is still being built: it starts whichever trailer is current once it is ready
  me.player = new window.YT.Player('yt-slot', { width: '100%', height: '100%', videoId: id, playerVars: { autoplay: 1, playsinline: 1, rel: 0, origin: location.origin },
    events: {
      onReady: ev => { if (tr !== me) return; me.ready = true; clearTimeout(me.t); if ($('#vt-msg') && /^(Loading|Still)/.test($('#vt-msg').textContent)) trailerMsg('');
        const now = me.list[me.i].k; try { if (now !== id) ev.target.loadVideoById(now); else ev.target.playVideo(); } catch (err) { /* the play button is there */ } },
      onStateChange: ev => { if (tr === me && ev.data === 1) trailerMsg(''); },
      onError: ev => {   // YouTube can report one failure twice: only the trailer that is current counts
        if (tr !== me) return; let vid = ''; try { vid = (ev.target.getVideoData() || {}).video_id || ''; } catch (err) { /* older players */ }
        if ((vid && vid !== me.list[me.i].k) || Date.now() - (me.failAt || 0) < 150) return; me.failAt = Date.now(); trailerFail(ev.data); } } });
}
function trailerFail(code) {   // this one cannot be played here (blocked in this country, removed, or not allowed outside YouTube): move on to the next
  const me = tr, t = me.list[me.i]; clearTimeout(me.t);
  if (code === 100 || code === 101 || code === 150) ytMarkBad(t.k);
  me.failed.add(t.k);
  const next = me.list.findIndex(c => !me.failed.has(c.k));
  if (next >= 0) { me.i = next; trailerMsg('That trailer cannot be played here. Trying another one…'); trailerPlay(); return; }
  trailerMore(me);
}
function trailerMore(me) {
  const id = me.asked ? 0 : aniTrailerId(me.key); me.asked = true;
  if (!id) { trailerEnd(); return; }
  trailerMsg('Looking for another trailer…');
  ani('query($id:Int){Media(id:$id,type:ANIME){trailer{id site}}}', { id }).then(d => {
    if (tr !== me) return;
    const v = d && d.Media && d.Media.trailer, k = v && String(v.site || '').toLowerCase() === 'youtube' && /^[\w-]{6,20}$/.test(v.id || '') ? v.id : '';
    if (!k || me.failed.has(k) || me.list.some(c => c.k === k)) { trailerEnd(); return; }
    me.list.push({ k, n: 'Trailer listed on AniList' }); me.i = me.list.length - 1;
    ytApi().then(() => { if (tr === me) trailerPlay(); }, () => { if (tr === me) trailerMsg('YouTube could not be reached. Try the buttons below.'); });
  }, () => { if (tr === me) trailerEnd(); });
}
function trailerEnd() {
  const box = $('.vtbox'); if (box) box.classList.add('off'); trailerUI();
  trailerMsg(tr && tr.list.length ? 'None of this title\u2019s trailers can be played here. Search YouTube shows what is available in your country.' : 'No trailer was found for this title. Search YouTube may still have one.');
}
function trailerNext() { if (!tr || tr.list.length < 2) return; tr.i = (tr.i + 1) % tr.list.length; trailerMsg(''); trailerPlay(); }

/* ---------- account ---------- */
function vAuth() {
  $('#sheet').classList.remove('full');
  if (authMode === 'reset') {
    sheetBody().innerHTML = `<button class="x" data-act="close" aria-label="Close">×</button>
      <h3 style="font-size:30px;margin-bottom:6px">Choose a new password</h3>
      <form class="form" id="resetform" novalidate>
        <label>New password<input id="au-new" type="password" autocomplete="new-password" minlength="6" required></label>
        <div class="acts" style="margin:0"><button class="btn pri" type="submit">Save new password</button></div>
        <p class="fine" id="au-msg" style="margin:0"></p>
      </form>`;
    $('#scrim').hidden = false;
    $('#resetform').addEventListener('submit', async ev => {
      ev.preventDefault(); const password = $('#au-new').value, msg = $('#au-msg');
      if (password.length < 6) { msg.textContent = 'Use at least 6 characters.'; return; }
      msg.textContent = 'Saving…';
      const res = await sb.auth.updateUser({ password });
      if (res.error) { msg.textContent = res.error.message; return; }
      authMode = null; $('#scrim').hidden = true; toast('Password changed. You are signed in.');
    });
    return;
  }
  sheetBody().innerHTML = `<button class="x" data-act="close" aria-label="Close">×</button>
    <h3 style="font-size:30px;margin-bottom:6px">Your account</h3><p class="meta">Sign in with your email and a password. New here? Fill both in and choose Create account.</p>
    <form class="form" id="authform" novalidate>
      <label>Email<input id="au-email" type="email" autocomplete="email" required></label>
      <label>Password<input id="au-pass" type="password" autocomplete="current-password" minlength="6" required></label>
      <div class="acts" style="margin:0"><button class="btn pri" type="submit" data-mode="in">Sign in</button><button class="btn" type="submit" data-mode="up">Create account</button><button class="btn" type="button" data-act="forgot">Forgot password?</button></div>
      <p class="fine" id="au-msg" style="margin:0"></p>
    </form>`;
  $('#scrim').hidden = false;
  const f = $('#authform');
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    const mode = (ev.submitter && ev.submitter.dataset.mode) || 'in', email = $('#au-email').value.trim(), password = $('#au-pass').value, msg = $('#au-msg');
    if (!email || password.length < 6) { msg.textContent = 'Enter your email and a password of at least 6 characters.'; return; }
    msg.textContent = mode === 'up' ? 'Creating your account…' : 'Signing in…';
    const res = mode === 'up' ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
    if (res.error) { msg.textContent = res.error.message; return; }
    if (!res.data.session) { msg.textContent = 'Account created. Open the confirmation email, then come back and sign in.'; return; }
    authMode = null; $('#scrim').hidden = true;
  });
}
function vWho() {
  const w = $('#who'), n = social.incoming.length + recInbox().length + replyNew().length;
  document.body.classList.toggle('signed-in', !!user || (!authReady && cached));
  document.querySelectorAll('.tabbar .dot').forEach(d => { d.hidden = !n; d.textContent = n || ''; });
  if (!sb) { put(w, ''); return; }
  put(w, !authReady ? '' : user ? `<a class="btn${n ? ' on' : ''}" href="#profile" style="gap:6px"><span>${esc(profile ? (profile.display_name || '@' + profile.username) : 'Profile')}</span>${n ? '<b>' + n + '</b>' : ''}</a>` : '<button class="btn pri" data-act="login">Sign in</button>');
}
let lastLoad = 0;
async function loadMine(soft) {
  const me = user && user.id; if (!me) return;
  if (!soft) { loaded = false; loadFailed = false; if (!cached) mine = {}; paintView(); }
  const r = await fetchEntries(me);
  if (!user || user.id !== me) return;
  if (r.error) {
    if (!soft) { loadFailed = true; toast(cached ? 'Couldn\u2019t refresh. Showing the list saved on this device.' : 'Couldn\u2019t load your list: ' + r.error.message); settle(); }
    return;
  }
  if (soft) Object.keys(inflight).concat(Object.keys(dirty)).forEach(k => { if (mine[k]) r.all[k] = mine[k]; else delete r.all[k]; });
  const first = !loaded;
  mine = r.all; lastLoad = Date.now(); loaded = true; cached = false; loadFailed = false;
  writeCache(); paint(true); settle();
  if (first) { setTimeout(refreshAiring, 4000); setTimeout(() => loadForYou(), 1500); }
}
async function refreshAiring() {
  if (!hasTmdb) return;
  const age = m => Date.now() - (m.at || 0);   // still-airing or flagged series daily (at once if season dates are missing), everything else weekly
  const stale = entries().filter(({ e, m }) => isSeries(m) && (((m.on || e.f) && (age(m) > DAY || m.s.some(x => x.d === undefined))) || age(m) > 7 * DAY)).sort((a, b) => (a.m.at || 0) - (b.m.at || 0)).slice(0, 25);
  for (const { key, e } of stale) {
    const [media, id] = split(key);
    try { const m = await fetchMeta(media, id); if (mine[key] === e) { e.m = m; save(key); } } catch (err) { break; }
    await new Promise(r => setTimeout(r, 150));
  }
  if (stale.length) paintView();
}

/* ---------- import ---------- */
let impRows = [];
function parseSeasons(t) {
  const out = new Set();
  String(t || '').split(',').forEach(p => { const m = p.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/); if (!m) return; const a = Number(m[1]), b = Number(m[2] || m[1]); for (let i = a; i <= b && i < a + 200; i++) out.add(i); });
  return out.size ? out : null;
}
async function importFind() {
  const msg = $('#imp-msg'), list = $('#imp-list');
  if (!hasTmdb) { msg.textContent = 'The TMDB key is missing.'; return; }
  const lines = $('#imp-text').value.split('\n').map(l => l.trim()).filter(Boolean).slice(0, 400);
  if (!lines.length) { msg.textContent = 'Paste at least one line first.'; return; }
  impRows = []; $('#imp-go').hidden = true; list.innerHTML = '';
  let n = 0;
  for (const line of lines) {
    msg.textContent = 'Looking up ' + (++n) + ' of ' + lines.length + '…';
    const p = line.split('|').map(x => x.trim()), kind = (p[0] || '').toLowerCase();
    const media = /^(film|movie)$/.test(kind) ? 'movie' : /^(show|tv|anime|series)$/.test(kind) ? 'tv' : null;
    const row = { line, title: p[1] || '', year: Number(p[2]) || 0, seasons: parseSeasons(p[3]), hit: null };
    if (media && row.title) {
      try {
        const q = { query: row.title, include_adult: 'false' };
        if (row.year) q[media === 'movie' ? 'primary_release_year' : 'first_air_date_year'] = row.year;
        let d = await tm('/search/' + media, q);
        if (!(d.results || []).length && row.year) d = await tm('/search/' + media, { query: row.title, include_adult: 'false' });
        const r = (d.results || [])[0]; if (r) row.hit = toLite(r, media);
      } catch (err) { msg.textContent = err.message || 'TMDB did not answer.'; return; }
    }
    impRows.push(row);
  }
  const found = impRows.filter(r => r.hit);
  list.innerHTML = impRows.map(r => r.hit
    ? `<div class="urow">${poster(keyOf(r.hit.media, r.hit.id), r.hit, 1)}<div class="info" data-act="open" data-key="${keyOf(r.hit.media, r.hit.id)}"><b>${esc(r.hit.t)}</b><span class="pill ${r.hit.k}">${KIND[r.hit.k]}</span> <span class="nt">${esc(r.hit.y || '')}${r.seasons ? ' · seasons ' + esc([...r.seasons].join(', ')) : ''}</span></div><span class="pill done">Found</span></div>`
    : `<div class="urow"><span></span><div class="info"><b>${esc(r.title || r.line)}</b><span class="nt">Not found. Check the spelling, or add it by hand from Discover.</span></div><span class="pill muted">Missing</span></div>`).join('');
  msg.textContent = 'Found ' + found.length + ' of ' + impRows.length + '. Check the matches below, then confirm.';
  const go = $('#imp-go'); go.hidden = !found.length; go.textContent = 'Mark ' + found.length + ' as watched';
}
async function importGo() {
  const msg = $('#imp-msg');
  if (!user) { authMode = 'in'; vAuth(); return; }
  if (!loaded) { msg.textContent = 'Still loading your list. Try again in a moment.'; return; }
  const rows = impRows.filter(r => r.hit); let n = 0, failed = 0;
  $('#imp-go').disabled = true;
  for (const r of rows) {
    msg.textContent = 'Marking ' + (++n) + ' of ' + rows.length + '…';
    const key = keyOf(r.hit.media, r.hit.id);
    try {
      const m = await fetchMeta(r.hit.media, r.hit.id), e = JSON.parse(JSON.stringify(mine[key] || {}));
      if (!released(m)) continue;
      if (!isSeries(m)) e.w = 1;
      else {
        const os = outSeasons(m), last = os.length ? os[os.length - 1].n : 0;
        for (const s of os) {
          if (r.seasons && !r.seasons.has(s.n)) continue;
          let all = range(s.c);
          if (m.on && s.n === last) { try { const eps = await loadSeason(key, s.n); if (eps.length) all = eps.filter(aired).map(x => x.i).filter(i => i <= s.c); } catch (err) { /* keep the full season */ } }
          const sn = seasonOf(e, s.n); sn.w = [...new Set((sn.w || []).concat(all))].sort((a, b) => a - b);
          if (!sn.w.length) delete sn.w;
        }
      }
      delete e.f; e.u = Date.now(); e.m = metaCache[key] || m; mine[key] = e; save(key);
    } catch (err) { failed++; }
  }
  $('#imp-go').disabled = false; $('#imp-go').hidden = true;
  msg.textContent = 'Done. Marked ' + (rows.length - failed) + ' titles as watched' + (failed ? ', ' + failed + ' failed (try again).' : '.') + ' Open Home to see your stats.';
}

/* ---------- profile, friends, recommendations ---------- */
let editName = false, profile = null, friendId = null, recOpen = false, socialMsg = '';
const social = { ok: false, ready: false, friends: [], incoming: [], outgoing: [], names: {}, recAll: [] };
// ---- recommendations between friends: an inbox, a log of what you sent, and one thread per friend
const REC_COLS = 'id,from_user,to_user,media,tmdb_id,title,poster,kind,note,created_at,reply,replied_at';
const RSEEN = 'wl-reply-seen', replyHot = new Set(); let replyOpen = 0, replySeen = 0;
try { replySeen = Number(localStorage.getItem(RSEEN)) || 0; } catch (err) { replySeen = 0; }
const replyNew = () => recSent().filter(r => r.reply && r.replied_at && Date.parse(r.replied_at) > replySeen);   // replies to what I sent that I have not looked at on this device
function replyLooked() { const nw = replyNew(); if (!nw.length) return; nw.forEach(r => replyHot.add(r.id)); replySeen = Math.max(Date.now(), ...nw.map(r => Date.parse(r.replied_at) || 0)); try { localStorage.setItem(RSEEN, String(replySeen)); } catch (err) { /* blocked */ } setTimeout(vWho, 0); }
let recMore = false;
const recKey = r => keyOf(r.media, r.tmdb_id);
const recLite = r => { const o = { t: r.title || 'Untitled', p: r.poster || '', k: KIND[r.kind] ? r.kind : 'film' }, k = keyOf(r.media, r.tmdb_id);
  if (!lite[k] && (r.media === 'movie' || r.media === 'tv')) lite[k] = { media: r.media, id: r.tmdb_id, t: o.t, p: o.p, k: o.k, y: 0, date: '' };
  return o; };
const recAcked = r => { const e = mine[recKey(r)]; return !!(e && Array.isArray(e.rk) && e.rk.includes(r.id)); };   // I added it or tapped "Got it"; kept in my own list entry so it follows me across devices
const recInbox = () => user ? social.recAll.filter(r => r.to_user === user.id && !recAcked(r)) : [];
const recSent = () => user ? social.recAll.filter(r => r.from_user === user.id) : [];
const recWith = id => social.recAll.filter(r => r.from_user === id || r.to_user === id);
function recWhen(r) {
  const d = new Date(r.created_at || ''); if (isNaN(d)) return '';
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), n = Math.round((day(new Date()) - day(d)) / DAY);
  return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : d.toLocaleDateString('en-GB', d.getFullYear() === new Date().getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}
function recStatus(r) {   // what the person who received it has done with the title since
  const mineToo = r.to_user === user.id, e = mineToo ? mine[recKey(r)] : (frEntries[r.to_user] || {})[recKey(r)], who = mineToo ? 'You' : nameOf(r.to_user);
  if (!mineToo && !social.friends.includes(r.to_user)) return { c: '', t: 'Sent' };
  if (!e || !e.m) return { c: '', t: mineToo ? 'Not in your list yet' : 'Not added yet' };
  const st = stateOf(e, e.m), rt = rating(e, e.m);
  if (st === 'done') return { c: 'done', t: who + ' watched it' + (rt ? ' · ★ ' + fmtR(rt) : '') };
  if (st === 'watching') return { c: 'done', t: who + (mineToo ? ' are' : ' is') + ' on ' + seen(e, e.m) + ' of ' + totalEps(e.m) };
  return { c: 'in', t: mineToo ? 'In your list' : 'In ' + who + '\u2019s list' };
}
const recBtns = r => { const key = recKey(r);   // what I can do with a title someone sent me
  return recAcked(r) ? '' : mine[key] ? `<button class="btn pri" data-act="recgot" data-key="${key}" data-id="${r.id}">Got it</button>`
    : `<button class="btn pri" data-act="recadd" data-key="${key}" data-id="${r.id}">Add</button><button class="btn" data-act="recdel" data-id="${r.id}">Dismiss</button>`; };
async function loadRecs() {
  if (!sb || !user) return;
  const me = user.id, rc = await sb.from('recs').select(REC_COLS).order('created_at', { ascending: false });
  if (!user || user.id !== me || rc.error) return;
  social.recAll = (rc.data || []).filter(r => r.from_user === me || r.to_user === me);
  paint(true);
}
let frEntries = {}; // friend id -> { key -> entry }
const ffilt = { st: 'all', fresh: false, tab: 'list' };
const unseenByMe = key => { const e = mine[key]; return !e || !e.m || stateOf(e, e.m) === 'none'; };   // not in my list, or only flagged
const nameOf = id => { const p = social.names[id]; return p ? (p.display_name || '@' + p.username) : 'Someone'; };
async function fetchEntries(uid) {
  const all = {}; let from = 0;
  for (;;) {
    const { data, error } = await sb.from('entries').select('media,tmdb_id,data').eq('user_id', uid).range(from, from + 999);
    if (error) return { error, all };
    data.forEach(r => { all[keyOf(r.media, r.tmdb_id)] = r.data || {}; });
    if (data.length < 1000) return { all };
    from += 1000;
  }
}
async function loadSocial() {
  if (!sb || !user) return;
  const me = user.id;
  const p = await sb.from('profiles').select('id,username,display_name').eq('id', me).maybeSingle();
  if (!user || user.id !== me) return;
  if (p.error) { social.ok = false; social.ready = true; paint(true); return; }
  social.ok = true; profile = p.data || null;
  const f = await sb.from('friendships').select('requester,addressee,status');
  const ids = new Set(), friends = new Set(), incoming = [], outgoing = [];
  (f.data || []).forEach(r => { const other = r.requester === me ? r.addressee : r.requester; ids.add(other);
    if (r.status === 'accepted') friends.add(other); else if (r.addressee === me) incoming.push(other); else outgoing.push(other); });
  const rc = await sb.from('recs').select(REC_COLS).order('created_at', { ascending: false });
  const recs = (rc.data || []).filter(r => r.from_user === me || r.to_user === me); recs.forEach(r => { ids.add(r.from_user); ids.add(r.to_user); });
  const names = {};
  if (ids.size) { const n = await sb.from('profiles').select('id,username,display_name').in('id', [...ids]); (n.data || []).forEach(x => { names[x.id] = x; }); }
  const fe = {};
  for (const id of friends) { const r = await fetchEntries(id); fe[id] = r.all; }
  if (!user || user.id !== me) return;
  social.friends = [...friends]; social.incoming = incoming.filter(i => !friends.has(i)); social.outgoing = outgoing.filter(i => !friends.has(i));
  social.recAll = recs; social.names = names; frEntries = fe; social.ready = true;
  paint(true);
}
function statsOf(list) {
  let min = 0, done = 0, eps = 0, films = 0; const rs = [];
  for (const { e, m } of list) { min += minutes(e, m); if (stateOf(e, m) === 'done') done++; if (isSeries(m)) eps += seen(e, m); else if (e.w) films++; const r = rating(e, m); if (r) rs.push(r); }
  return { min, done, eps, films, avg: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0 };
}
const listOf = map => Object.entries(map || {}).map(([key, e]) => ({ key, e, m: e.m })).filter(x => x.m && x.m.t);
let bkPending = null, bkMsg = '';
function giveFile(name, text, type) {   // on a phone this opens the share sheet (Save to Files); on a computer it downloads
  const touch = /iPhone|iPad|iPod|Android/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (touch && navigator.share && navigator.canShare && typeof File === 'function') {
    for (const t of [type, 'text/plain']) { const f = new File([text], name, { type: t }); if (navigator.canShare({ files: [f] })) { navigator.share({ files: [f] }).catch(() => {}); return 'shared'; } }
  }
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type })); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  return 'saved';
}
function backupJSON() { return JSON.stringify({ app: 'watchlog', v: 1, at: new Date().toISOString(), entries: Object.entries(mine).map(([key, data]) => ({ key, data })) }); }
function backupCSV() {
  const cell = v => { let t = String(v == null ? '' : v); if (/^[=+\-@\t]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const rows = [['Title', 'Type', 'Year', 'Status', 'My rating', 'Watched', 'Out of', 'Minutes watched', 'Finished on', 'Lists', 'Link']];
  entries().sort((a, b) => a.m.t.localeCompare(b.m.t)).forEach(({ key, e, m }) => { const [media, id] = split(key), st = stateOf(e, m);
    rows.push([m.t, KIND[m.k] || '', m.y || '', st === 'done' ? 'Completed' : st === 'watching' ? (unfin(e, m) ? 'Unfinished' : 'Watching') : e.f ? 'Flagged' : 'In list', fmtR(rating(e, m)), seen(e, m), isSeries(m) ? totalEps(m) : 1, Math.round(minutes(e, m)), e.wd || '', Object.keys(e.l || {}).join('; '), 'https://www.themoviedb.org/' + media + '/' + id]); });
  return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n');
}
function backupRead(text) {   // only well-formed entries are accepted from a file
  let d; try { d = JSON.parse(text); } catch (err) { return null; }
  if (!d || d.app !== 'watchlog' || !Array.isArray(d.entries)) return null;
  const rows = d.entries.filter(x => x && /^(movie|tv)-\d{1,9}$/.test(x.key) && x.data && typeof x.data === 'object' && !Array.isArray(x.data) && x.data.m && typeof x.data.m.t === 'string' && JSON.stringify(x.data).length < 60000).slice(0, 5000);
  return rows.length ? { rows, when: fmtDate(String(d.at || '').slice(0, 10)) || 'an unknown day' } : null;
}
async function backupRestore() {
  const p = bkPending; if (!p || !user || !loaded) return; const me = user.id, now = new Date().toISOString(); let done = 0;
  bkPending = null; bkMsg = 'Restoring…'; vProfile();
  for (let i = 0; i < p.rows.length; i += 100) {
    const part = p.rows.slice(i, i + 100).map(x => { const [media, id] = split(x.key); return { user_id: me, media, tmdb_id: id, data: x.data, updated_at: now }; });
    const r = await sb.from('entries').upsert(part);
    if (r.error) { bkMsg = 'Stopped after ' + done + ' titles: ' + r.error.message; vProfile(); return; }
    done += part.length;
  }
  await loadMine(true);
  bkMsg = 'Restored ' + done + ' titles from the backup.'; toast(bkMsg); paint(true);
}
let profTab = 'friends', profNext = '';   // Profile opens on friends; the line of numbers on Home opens its Stats tab
function statsHTML(list) {   // all the numbers and charts, built only when the Stats tab is looked at
  let min = 0, done = 0, eps = 0, films = 0, going = 0, flagged = 0; const rs = [], byK = { film: 0, show: 0, anime: 0 }, byG = {};
  for (const { e, m } of list) {
    const x = minutes(e, m), st = stateOf(e, m); min += x; byK[m.k] = (byK[m.k] || 0) + x; (m.g || []).forEach(g => byG[g] = (byG[g] || 0) + x);
    if (st === 'done') done++; else if (st === 'none' && e.f) flagged++;
    if (isSeries(m)) { eps += seen(e, m); if (phase(e, m) === 'watching') going++; } else if (e.w) films++;
    const r = rating(e, m); if (r) rs.push(r);
  }
  const avg = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0, hrs = Math.floor(min / 60), kmax = Math.max(1, ...Object.values(byK));
  const genres = Object.entries(byG).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 5), gmax = Math.max(1, ...genres.map(x => x[1]));
  return `<div class="sec"><div class="tiles">
    <div class="tile big"><div><span>Screen time</span><b>${fmtTime(min)}</b></div>${hrs >= 48 ? '<em>' + hrs.toLocaleString() + ' hours</em>' : ''}</div>
    <div class="tile"><b>${done}</b><span>Completed</span></div>
    <div class="tile"><b>${films}</b><span>Films</span></div>
    <div class="tile"><b>${eps.toLocaleString()}</b><span>Episodes</span></div>
    <div class="tile"><b>${avg ? fmtR(avg) : '–'}</b><span>Avg rating</span></div>
    <div class="tile"><b>${going}</b><span>In progress</span></div>
    <div class="tile"><b>${flagged}</b><span>Flagged</span></div>
  </div></div>
  ${periodHTML(list)}
  <div class="sec two">
    <div><div class="h2"><h2>Time by category</h2></div><div class="bars">${['film', 'show', 'anime'].map(k =>
      `<div class="brow"><span>${KIND[k]}${k === 'anime' ? '' : 's'}</span><div class="bar ${k}"><i style="width:${Math.round(byK[k] / kmax * 100)}%"></i></div><span class="v">${fmtTime(byK[k])}</span></div>`).join('')}</div></div>
    <div><div class="h2"><h2>Top genres by time</h2></div>${genres.length ? '<div class="bars">' + genres.map(([g, x]) =>
      `<div class="brow"><span>${esc(g)}</span><div class="bar"><i style="width:${Math.round(x / gmax * 100)}%"></i></div><span class="v">${fmtTime(x)}</span></div>`).join('') + '</div>'
      : '<p class="empty">Your genres appear once you log something.</p>'}</div>
  </div>`;
}
function vProfile() {
  const el = $('#v-profile');
  if (!user) { put(el, authReady ? '<div class="sec"><h2>Profile</h2><p class="empty">Sign in to set up your profile and add friends.</p><div class="acts"><button class="btn pri" data-act="login">Sign in</button></div></div>' : '<p class="empty sk">Loading…</p>'); return; }
  const a = document.activeElement; if (a && a.closest && a.closest('#v-profile') && /INPUT|TEXTAREA/.test(a.tagName)) return;
  const stats = profTab === 'stats';
  let h = `<div class="sec"><h2>${esc(profile ? (profile.display_name || '@' + profile.username) : 'Your profile')}</h2>
    <p class="meta">${profile ? '@' + esc(profile.username) + ' · ' : ''}${esc(user.email || '')}</p>
    <div class="seg" role="tablist" style="margin:12px 0 0"><button class="btn${stats ? '' : ' on'}" role="tab" aria-selected="${!stats}" data-act="ptab" data-pt="friends">Friends & account</button><button class="btn${stats ? ' on' : ''}" role="tab" aria-selected="${stats}" data-act="ptab" data-pt="stats">Stats</button></div></div>`;
  if (stats) { put(el, h + (hasData() ? statsHTML(entries()) : '<p class="empty sk">Loading…</p>')); return; }
  if (!social.ready) h += '<p class="empty">Loading your profile…</p>';
  else if (!social.ok) h += '<div class="sec"><h2>Friends</h2><p class="empty">Friends need one more setup step in Supabase: run the friends SQL script, then reload this page.</p></div>';
  else {
    const nameEdit = `<div class="sec"><h2>${profile ? 'Edit your name' : 'Choose a username'}</h2>
      <form class="form" id="profform" novalidate>
        <label>Username <span class="fine" style="margin:0;font-weight:400">3 to 20 lowercase letters, numbers or _. Friends use it to find you.</span><input id="pf-user" maxlength="20" autocomplete="off" autocapitalize="none" value="${esc(profile ? profile.username : '')}"></label>
        <label>Display name<input id="pf-name" maxlength="40" autocomplete="off" value="${esc(profile ? profile.display_name : '')}"></label>
        <div class="acts" style="margin:0"><button class="btn pri" type="submit">${profile ? 'Save' : 'Create profile'}</button>${profile ? '<button class="btn" type="button" data-act="editname">Cancel</button>' : ''}</div>
      </form></div>`;
    const nameForm = profile && !editName ? `<div class="sec"><h2>Your name</h2><div class="urow"><span class="av" aria-hidden="true">${esc((profile.display_name || profile.username).slice(0, 1).toUpperCase())}</span><div class="info" style="cursor:default"><b>${esc(profile.display_name || profile.username)}</b><span class="nt">@${esc(profile.username)}</span></div><button class="btn" data-act="editname">Edit</button></div></div>` : nameEdit;
    if (!profile) h += nameForm;
    else {
      let fr = '';
      fr += `<div class="sec"><h2>Friends <small>${social.friends.length || ''}</small></h2>
        <form class="form" id="friendform" novalidate style="margin-bottom:12px"><label>Add a friend by username<input id="fr-user" maxlength="20" autocomplete="off" autocapitalize="none" placeholder="their_username"></label>
        <div class="acts" style="margin:0"><button class="btn pri" type="submit">Send request</button></div></form>`;
      if (social.incoming.length) fr += '<div class="ulist" style="margin-bottom:10px">' + social.incoming.map(id => `<div class="urow"><span class="av" aria-hidden="true">${esc(nameOf(id).replace(/^@/, '').slice(0, 1).toUpperCase())}</span><div class="info"><b>${esc(nameOf(id))}</b><span class="nt">wants to be friends</span></div><span class="acts" style="margin:0"><button class="btn pri" data-act="fraccept" data-id="${id}">Accept</button><button class="btn" data-act="frremove" data-id="${id}">Decline</button></span></div>`).join('') + '</div>';
      if (social.friends.length) fr += '<div class="ulist">' + social.friends.map(id => { const st = statsOf(listOf(frEntries[id]));
        return `<div class="urow"><span class="av" aria-hidden="true">${esc(nameOf(id).replace(/^@/, '').slice(0, 1).toUpperCase())}</span><div class="info" data-act="friend" data-id="${id}"><b>${esc(nameOf(id))}</b><span class="nt">${st.done} completed · ${fmtTime(st.min)} watched</span></div><button class="btn" data-act="friend" data-id="${id}">Open</button></div>`; }).join('') + '</div>';
      else if (!social.incoming.length) fr += '<p class="empty">No friends yet. Ask your friend for his username and send a request. Friends can see each other\u2019s lists and ratings.</p>';
      if (social.outgoing.length) fr += '<p class="meta">Waiting for: ' + social.outgoing.map(id => `${esc(nameOf(id))} <button class="btn" data-act="frremove" data-id="${id}" style="min-height:30px;padding:2px 8px">Cancel</button>`).join(' ') + '</p>';
      fr += '</div>';
      const inbox = recInbox(), sent = recSent();
      const rc = `<div class="sec"><h2>Recommended to you <small>${inbox.length || ''}</small></h2>${inbox.length ? '<div class="ulist">' + inbox.map(r => { const key = recKey(r), o = recLite(r);
        return `<div class="urow">${poster(key, o, 1)}<div class="info" data-act="open" data-key="${key}"><b>${esc(o.t)}</b><span class="nt">From ${esc(nameOf(r.from_user))}${r.note ? ': ' + esc(r.note) : ''}${mine[key] ? ' · already in your list' : ''}</span></div><span class="acts" style="margin:0">${recBtns(r)}</span></div>`; }).join('') + '</div>'
        : `<p class="empty">Nothing new. When a friend recommends a title, it shows up here.</p>`}</div>`;
      const sn = sent.length ? `<div class="sec" id="rec-sent"><h2>You recommended <small>${sent.length}</small></h2><div class="ulist">` + sent.slice(0, recMore ? sent.length : 5).map(r => { const key = recKey(r), o = recLite(r), st = recStatus(r);
        return `<div class="urow">${poster(key, o, 1)}<div class="info" data-act="open" data-key="${key}"><b>${esc(o.t)}</b><span class="nt">To ${esc(nameOf(r.to_user))} · ${esc(recWhen(r))}${r.note ? ' · \u201c' + esc(r.note) + '\u201d' : ''}</span><span class="nt rst ${st.c}">${esc(st.t)}</span>${r.reply ? `<span class="nt rp">↩ ${esc(nameOf(r.to_user))}: ${esc(r.reply)}${replyHot.has(r.id) || (r.replied_at && Date.parse(r.replied_at) > replySeen) ? ' <span class="pill done">New</span>' : ''}</span>` : ''}</div>`
          + (social.friends.includes(r.to_user) ? `<button class="btn" data-act="friend" data-id="${r.to_user}" data-tab="recs" aria-label="Open the thread with ${esc(nameOf(r.to_user))}">Thread</button>` : '<span></span>') + '</div>'; }).join('') + '</div>'
        + (sent.length > 5 ? `<div class="acts" style="margin-bottom:0"><button class="btn" data-act="recmore">${recMore ? 'Show fewer' : 'View all ' + sent.length}</button></div>` : '') + '</div>' : '';
      h += (inbox.length ? rc : '') + fr + (inbox.length ? '' : rc) + sn + nameForm;
      if (view === 'profile') replyLooked();
    }
  }
  h += `<p class="fine" id="soc-msg">${esc(socialMsg)}</p><div class="sec"><h2>Account</h2><div class="acts"><a class="btn" href="#import" style="text-decoration:none;display:inline-flex;align-items:center">Import a list</a><button class="btn" data-act="chpass">Change password</button><button class="btn" data-act="logout">Sign out</button></div></div>
    <div class="sec"><h2>Backup</h2><p class="fine" style="margin:0 0 10px">Keep a copy of your list outside this app. A backup file holds everything: progress, ratings, dates and lists.</p>
    ${bkPending ? `<div class="srow" style="margin-bottom:10px"><b>Backup from ${esc(bkPending.when)} with ${bkPending.rows.length} titles</b><p class="fine" style="margin:4px 0 8px">Restoring puts these titles back. A title already in your list is replaced by the backup\u2019s version. Nothing is deleted.</p><div class="acts" style="margin:0"><button class="btn pri" data-act="bkgo">Restore now</button><button class="btn" data-act="bkcancel">Cancel</button></div></div>` : ''}
    <div class="acts" style="margin:0"><button class="btn pri" data-act="bkjson">Save a backup</button><button class="btn" data-act="bkcsv">Export spreadsheet</button><button class="btn" data-act="bkpick">Restore a backup</button></div><p class="fine" id="bk-msg">${esc(bkMsg)}</p></div>`;
  put(el, h);
}
function fcard(key, e, m) {
  const p = prog(e, m), r = rating(e, m), s = stateOf(e, m);
  let sub = isSeries(m) && p > 0 && p < 1 ? (unfin(e, m) ? stoppedAt(e, m) : seen(e, m) + ' / ' + totalEps(m) + ' eps') : s === 'done' ? 'Watched' : e.f ? 'Flagged' : '';
  if (r) sub += (sub ? ' · ' : '') + '★ ' + fmtR(r);
  if (!lite[key]) { const [media, id] = split(key); lite[key] = { media, id, t: m.t, p: m.p || '', k: m.k, y: m.y, date: m.date || '' }; }
  return `<article class="card" data-act="open" data-key="${key}" tabindex="0" role="button" aria-label="Open ${esc(m.t)}"><div class="poster k-${m.k}" style="--h:${hue(m.t)}">`
    + (m.p ? `<img src="${IMG}w342${esc(m.p)}" alt="" loading="lazy">` : `<span class="pt">${esc(m.t)}</span>`) + `<i class="kb">${KIND[m.k] || 'Film'}</i>${s === 'done' ? '<span class="dn">Done</span>' : ''}</div>`
    + `<div class="bar ${m.k}"><i style="width:${Math.round(p * 100)}%"></i></div><div class="ct">${esc(m.t)}</div><div class="cm">${esc(sub)}</div>${cardBtns(key, { t: m.t, date: m.date || '' }, true)}</article>`;
}
function vFriend() {
  const el = $('#v-friend');
  if (document.activeElement && document.activeElement.id === 'rp-in' && el.contains(document.activeElement)) return;   // do not redraw under someone typing a reply
  if (!user || !friendId || !social.friends.includes(friendId)) { el.innerHTML = '<p class="empty">Open a friend from your profile to see their list.</p><div class="acts"><a class="btn" href="#profile" style="text-decoration:none">Back to profile</a></div>'; return; }
  const list = listOf(frEntries[friendId]), s = statsOf(list), both = list.filter(x => mine[x.key] && mine[x.key].m && stateOf(x.e, x.m) === 'done' && stateOf(mine[x.key], mine[x.key].m) === 'done').length;
  let l = list.filter(({ e, m }) => ffilt.st === 'all' || (ffilt.st === 'flag' ? (e.f && stateOf(e, m) === 'none') : phase(e, m) === ffilt.st));
  const freshN = l.filter(x => unseenByMe(x.key)).length;
  if (ffilt.fresh) l = l.filter(x => unseenByMe(x.key));
  l.sort((a, b) => (b.e.u || 0) - (a.e.u || 0));
  const chip = (v, t) => `<button class="chip${ffilt.st === v ? ' on' : ''}" data-act="ffilt" data-k="${v}">${t}</button>`;
  const th = recWith(friendId).slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))), fn = nameOf(friendId), wait = th.filter(r => r.to_user === user.id && !recAcked(r)).length;
  const tiles = `<div class="tiles"><div class="tile big"><div><span>Screen time</span><b>${fmtTime(s.min)}</b></div></div><div class="tile"><b>${s.done}</b><span>Completed</span></div><div class="tile"><b>${s.films}</b><span>Films</span></div><div class="tile"><b>${s.eps.toLocaleString()}</b><span>Episodes</span></div>
    <div class="tile"><b>${s.avg ? fmtR(s.avg) : '–'}</b><span>Avg rating</span></div><div class="tile"><b>${both}</b><span>Both completed</span></div></div>`;
  const thread = th.length ? '<div class="thread">' + th.map(r => { const key = recKey(r), o = recLite(r), me = r.from_user === user.id, st = recStatus(r);
    return `<div class="msg ${me ? 'me' : 'them'}"><div class="mw">${me ? 'You' : esc(fn)} · ${esc(recWhen(r))}</div><div class="bub"><div class="mt" data-act="open" data-key="${key}" tabindex="0" role="button" aria-label="Open ${esc(o.t)}">${poster(key, o, 1)}<div><b>${esc(o.t)}</b><span class="pill ${o.k}">${KIND[o.k]}</span></div></div>`
      + (r.note ? `<p class="mn">${esc(r.note)}</p>` : '') + `<div class="ms rst ${st.c}">${esc(st.t)}</div>`
      + (r.reply ? `<div class="rp"><b>${me ? esc(fn) : 'You'} replied:</b> ${esc(r.reply)}</div>` : '')
      + (me ? `<div class="acts"><button class="btn" data-act="recdel" data-id="${r.id}" aria-label="Unsend ${esc(o.t)}">Unsend</button></div>`
        : replyOpen === r.id ? `<div class="lnew rpbox"><input id="rp-in" maxlength="280" value="${esc(r.reply || '')}" placeholder="Write a reply" aria-label="Reply to ${esc(fn)}" autocomplete="off"><button class="btn pri" data-act="rpsave" data-id="${r.id}">Send</button></div>`
        : `<div class="acts">${recBtns(r)}<button class="btn" data-act="rptog" data-id="${r.id}">${r.reply ? 'Edit reply' : 'Reply'}</button></div>`) + '</div></div>'; }).join('') + '</div>'
    : `<p class="empty">No recommendations between you and ${esc(fn)} yet.</p>`;
  if (ffilt.tab === 'recs') replyLooked();
  el.innerHTML = `<div class="acts" style="margin-top:0"><a class="btn" href="#profile" style="text-decoration:none;display:inline-flex;align-items:center">‹ Profile</a></div>
    <div class="sec"><h2>${esc(nameOf(friendId))}</h2>
    ${ffilt.tab === 'recs' ? '' : tiles}</div>
    <div class="seg" role="tablist"><button class="btn${ffilt.tab !== 'recs' ? ' on' : ''}" role="tab" aria-selected="${ffilt.tab !== 'recs'}" data-act="ftab" data-k="list">List</button><button class="btn${ffilt.tab === 'recs' ? ' on' : ''}" role="tab" aria-selected="${ffilt.tab === 'recs'}" data-act="ftab" data-k="recs">Recommendations${th.length ? ' <small>' + th.length + '</small>' : ''}${wait ? '<i class="dot">' + wait + '</i>' : ''}</button></div>
    ${ffilt.tab === 'recs' ? `<div class="sec">${thread}<p class="fine" style="margin-top:10px">To send one, open any title and tap Recommend.</p></div>` : `    <div class="sec"><div class="chips" style="margin-bottom:8px">${chip('all', 'All')}${chip('watching', 'Watching')}${chip('unfinished', 'Unfinished')}${chip('done', 'Completed')}${chip('flag', 'Flagged')}</div>
    <div class="acts" style="margin:0 0 12px"><button class="btn${ffilt.fresh ? ' pri' : ''}" data-act="ffresh" aria-pressed="${ffilt.fresh}">${ffilt.fresh ? '✓ ' : ''}Only what I haven\u2019t seen (${freshN})</button></div>
    ${l.length ? '<div class="grid">' + l.map(x => fcard(x.key, x.e, x.m)).join('') + '</div>' : `<p class="empty">${ffilt.fresh ? 'Nothing new here: you have seen or started everything in this view.' : 'Nothing here yet.'}</p>`}</div>`}
    <div class="acts"><button class="btn" data-act="frremove" data-id="${friendId}">Remove friend</button></div>`;
}
function friendLines(key) {
  const out = [];
  for (const id of social.friends) {
    const e = (frEntries[id] || {})[key]; if (!e || !e.m) continue;
    const m = e.m, s = stateOf(e, m), r = rating(e, m);
    const what = s === 'done' ? 'watched it' : s === 'watching' ? (unfin(e, m) ? 'left it unfinished' + (lastSeen(e, m) ? ' at ' + lastSeen(e, m) : '') : 'is on ' + seen(e, m) + ' of ' + totalEps(m)) : e.f ? 'flagged it' : '';
    if (what) out.push(`<div class="meta"><b>${esc(nameOf(id))}</b> ${what}${r ? ' · ★ ' + fmtR(r) : ''}</div>`);
  }
  if (user) for (const r of social.recAll) if (recKey(r) === key) out.push(r.from_user === user.id
    ? `<div class="meta">You recommended this to <b>${esc(nameOf(r.to_user))}</b> · ${esc(recWhen(r))}${r.note ? ' · \u201c' + esc(r.note) + '\u201d' : ''}${r.reply ? ' · reply: \u201c' + esc(r.reply) + '\u201d' : ''}</div>`
    : `<div class="meta"><b>${esc(nameOf(r.from_user))}</b> recommended this to you${r.note ? ': \u201c' + esc(r.note) + '\u201d' : ''}</div>`);
  return out.join('');
}
async function socialAct(act, b) {
  const id = b && b.dataset.id, me = user && user.id; if (!me) return;
  const say = t => { socialMsg = t; const el = $('#soc-msg'); if (el) el.textContent = t; if (t) toast(t); };
  if (act === 'saveprofile') {
    const username = $('#pf-user').value.trim().toLowerCase(), display_name = $('#pf-name').value.trim().slice(0, 40);
    if (!/^[a-z0-9_]{3,20}$/.test(username)) { say('Usernames are 3 to 20 lowercase letters, numbers or _.'); return; }
    const r = profile ? await sb.from('profiles').update({ username, display_name }).eq('id', me) : await sb.from('profiles').insert({ id: me, username, display_name });
    if (r.error) { say(r.error.code === '23505' ? 'That username is taken. Try another.' : 'Couldn\u2019t save: ' + r.error.message); return; }
    editName = false; say('Profile saved.');
  } else if (act === 'addfriend') {
    const username = $('#fr-user').value.trim().toLowerCase().replace(/^@/, '');
    if (!username) { say('Type your friend\u2019s username first.'); return; }
    const p = await sb.from('profiles').select('id').eq('username', username).maybeSingle();
    if (p.error || !p.data) { say('No one has the username ' + username + '. Check the spelling.'); return; }
    const other = p.data.id;
    if (other === me) { say('That\u2019s your own username.'); return; }
    if (social.friends.includes(other)) { say('You are already friends.'); return; }
    if (social.outgoing.includes(other)) { say('You already sent a request. Waiting for them to accept.'); return; }
    const r = social.incoming.includes(other) ? await sb.from('friendships').update({ status: 'accepted' }).eq('requester', other).eq('addressee', me)
      : await sb.from('friendships').insert({ requester: me, addressee: other });
    if (r.error) { say('Couldn\u2019t send the request: ' + r.error.message); return; }
    say(social.incoming.includes(other) ? 'You are now friends.' : 'Request sent. They will see it on their profile page.');
  } else if (act === 'fraccept') {
    const r = await sb.from('friendships').update({ status: 'accepted' }).eq('requester', id).eq('addressee', me);
    if (r.error) { say('Couldn\u2019t accept: ' + r.error.message); return; } say('You are now friends.');
  } else if (act === 'frremove') {
    await sb.from('friendships').delete().eq('requester', me).eq('addressee', id);
    await sb.from('friendships').delete().eq('requester', id).eq('addressee', me);
    if (friendId === id) { friendId = null; location.hash = 'profile'; } say('Removed.');
  } else if (act === 'rpsave') {
    const text = (($('#rp-in') || {}).value || '').trim().slice(0, 280);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const r = await sb.from('recs').update({ reply: text, replied_at: new Date().toISOString() }).eq('id', Number(id));
    toast(r.error ? 'Couldn\u2019t send the reply: ' + r.error.message : text ? 'Reply sent.' : 'Reply removed.');
    if (!r.error) replyOpen = 0;
    await loadRecs(); return;
  } else if (act === 'recdel') {
    const r = await sb.from('recs').delete().eq('id', Number(id));
    toast(r.error ? 'Couldn\u2019t remove it: ' + r.error.message : 'Removed.');
    await loadRecs(); return;
  } else if (act === 'recsend') {
    const key = b.dataset.key, m = metaOf(key) || lite[key]; if (!m) return; const [media, tid] = split(key);
    const note = ($('#rec-note') ? $('#rec-note').value : '').trim().slice(0, 280);
    const r = await sb.from('recs').insert({ from_user: me, to_user: id, media, tmdb_id: tid, title: m.t, poster: m.p || '', kind: m.k, note });
    recOpen = false;
    toast(r.error ? (r.error.code === '23505' ? 'You already recommended this to ' + nameOf(id) + '.' : 'Couldn\u2019t send: ' + r.error.message) : 'Recommended to ' + nameOf(id) + '. It is saved under Profile.');
    await loadRecs(); if (cur) vSheet(); return;
  }
  const a = document.activeElement; if (a && a.blur) a.blur();
  await loadSocial();
}

/* ---------- saving ---------- */
const inflight = {}, dirty = {};
function save(key) {
  if (!sb || !user) return; if (inflight[key]) { dirty[key] = 1; return; }
  const e = mine[key], [media, id] = split(key);
  const q = e ? sb.from('entries').upsert({ user_id: user.id, media, tmdb_id: id, data: e, updated_at: new Date().toISOString() })
    : sb.from('entries').delete().eq('user_id', user.id).eq('media', media).eq('tmdb_id', id);
  inflight[key] = Promise.resolve(q).then(r => { if (r && r.error) toast('Couldn\u2019t save: ' + r.error.message); }, () => toast('Couldn\u2019t save. Check your connection.'))
    .then(() => { delete inflight[key]; cacheSoon(); if (dirty[key]) { delete dirty[key]; save(key); } });
}
function trackDates(e, m, was, wasDone, quiet) {   // e.a = { 'YYYY-MM': episodes or films logged that month }, e.wd = the day it was finished
  const now = seen(e, m), d = now - was;
  if (now <= 0) { delete e.a; delete e.wd; delete e.lw; delete e.h; return; }
  if (d > 0 && isSeries(m)) { e.lw = Date.now(); delete e.h; }
  const live = d > 0 && d <= 3 && !quiet;   // a few at a time means watching now; bulk marking is history and gets no date
  if (live) { const ym = today().slice(0, 7); e.a = e.a || {}; e.a[ym] = (Number(e.a[ym]) || 0) + d; }
  else if (d < 0 && e.a) { let left = -d; Object.keys(e.a).sort().reverse().forEach(k => { const t = Math.min(left, Number(e.a[k]) || 0); e.a[k] -= t; left -= t; if (!(e.a[k] > 0)) delete e.a[k]; }); }
  const done = stateOf(e, m) === 'done';
  if (!done) delete e.wd; else if (!wasDone && live) e.wd = today();
  if (e.a && !Object.keys(e.a).length) delete e.a;
}
async function mutate(key, fn, quiet) {
  if (!sb) { toast('Saving isn\u2019t set up yet. Finish the setup first.'); return; }
  if (!settled()) { toast('Syncing your list…'); await waitReady(); }
  if (!user) { authMode = 'in'; vAuth(); toast('Sign in to keep your list.'); return; }
  if (!loaded) { toast('Couldn\u2019t reach your list. Check your connection, then reopen the app.'); return; }
  let m = metaOf(key);
  if (!m) { const [media, id] = split(key); try { m = await fetchMeta(media, id); } catch (err) { toast(err.message || 'Couldn\u2019t load that title.'); return; } }
  const e = JSON.parse(JSON.stringify(mine[key] || {}));
  const was = mine[key] ? seen(mine[key], m) : 0, wasDone = !!mine[key] && stateOf(mine[key], m) === 'done';
  fn(e, m);
  trackDates(e, m, was, wasDone, quiet);
  if (e.l && !Object.keys(e.l).length) delete e.l;
  if (!e.f) delete e.f; if (!e.w) delete e.w; if (!e.r) delete e.r;
  if (e.s) { for (const k in e.s) { const x = e.s[k]; delete x.e; if (!x.w || !x.w.length) delete x.w; if (!x.r) delete x.r; if (!Object.keys(x).length) delete e.s[k]; } if (!Object.keys(e.s).length) delete e.s; }
  delete e.u; delete e.m;
  if (e.rk && !e.rk.length) delete e.rk;
  if (Object.keys(e).some(k => !['rk', 'a', 'wd', 'lw', 'h'].includes(k))) { e.u = Date.now(); e.m = m; mine[key] = e; } else delete mine[key];
  save(key); paint();
}
/* ---------- custom lists: kept inside each list entry (e.l = { name: when added }), so they sync and back up with the list itself ---------- */
let listOpen = false, wdOpen = false, rateOpen = '';
const STAR = 'M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9z';
const starFill = (v, i) => v >= i + 1 ? 100 : v >= i + 0.5 ? 50 : 0;
function starsHTML(key, s, v, label) {   // s = season number, or '' for a film
  v = Number(v) || 0;
  return `<div class="rate2"><div class="rl"><span>Your rating</span><b class="sv">${v ? fmtR(v) : '\u2013'}</b>${v ? `<button class="lnk" data-act="rclear" data-key="${key}" data-s="${s}">Clear</button>` : '<span class="fine rh">Tap or slide</span>'}</div><div class="stars" role="slider" tabindex="0" aria-label="${esc(label)}, out of 10" aria-valuemin="0" aria-valuemax="10" aria-valuenow="${v}" aria-valuetext="${v ? fmtR(v) + ' out of 10' : 'Not rated'}" data-stars data-key="${key}" data-s="${s}" data-v="${v}">`
    + Array.from({ length: 10 }, (_, i) => `<span class="st"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR}"/></svg><i style="width:${starFill(v, i)}%"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR}"/></svg></i></span>`).join('')
    + '</div></div>';
}
const listNames = () => { const c = {}; entries().forEach(({ e }) => Object.keys(e.l || {}).forEach(n => { c[n] = (c[n] || 0) + 1; })); return Object.keys(c).sort((a, b) => a.localeCompare(b)).map(n => ({ n, c: c[n] })); };
const cleanListName = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 30);
function listBulk(old, to) {   // rename a list (to = new name) or delete it (to = null) across every title in it
  let n = 0;
  entries().forEach(({ key, e }) => {
    if (!own(e.l, old)) return; n++;
    const v = e.l[old]; delete e.l[old]; if (to && !own(e.l, to)) e.l[to] = v;
    if (!Object.keys(e.l).length) delete e.l;
    if (!Object.keys(e).some(k => !['rk', 'a', 'wd', 'lw', 'h', 'u', 'm'].includes(k))) delete mine[key];
    save(key);
  });
  cacheSoon(); paint(); return n;
}
const seasonOf = (e, n) => { e.s = e.s || {}; e.s[n] = e.s[n] || {}; return e.s[n]; };
function tapEpisode(key, n, i) {
  let upTo = false;
  mutate(key, (e, m) => {
    const set = new Set(watchedSet(e, n));
    if (set.has(i)) set.delete(i);
    else {
      upTo = true; const eps = seasons[key + ':' + n] || [];
      for (let j = 1; j <= i; j++) { const ep = eps[j - 1]; if (j === i || !ep || aired(ep)) set.add(j); }
      m.s.forEach(s => { if (s.n < n) seasonOf(e, s.n).w = range(s.c); });
    }
    seasonOf(e, n).w = [...set].sort((a, b) => a - b);
  }).then(() => { if (upTo && user && loaded) toast('Marked everything up to this episode. Tap a watched episode to undo just that one.'); });
}
async function seasonAll(key, n) {
  let eps = null; try { eps = await loadSeason(key, n); } catch (err) { /* fall back to the episode count */ }
  mutate(key, (e, m) => { const sn = m.s.find(s => s.n === n); if (!sn) return;
    const all = eps && eps.length ? eps.filter(aired).map(ep => ep.i).filter(i => i <= sn.c) : range(sn.c);
    seasonOf(e, n).w = watchedSet(e, n).length >= all.length ? [] : all; });
}
function plusOne(key, n) {
  mutate(key, (e, m) => { const sn = m.s.find(s => s.n === n); if (!sn) return; const w = watchedSet(e, n);
    for (let i = 1; i <= sn.c; i++) if (!w.includes(i)) { seasonOf(e, n).w = w.concat(i).sort((a, b) => a - b); break; } });
}

/* ---------- painting and events ---------- */
function paintView() {
  if (view === 'home') vHome(); else if (view === 'discover') vDiscover(); else if (view === 'list') vList(); else if (view === 'upcoming') vUpcoming(); else if (view === 'profile') vProfile(); else if (view === 'friend') vFriend();
}
function paint(soft) {
  vWho();
  document.querySelectorAll('[data-view]').forEach(v => v.hidden = v.dataset.view !== view);
  const tab = view === 'import' || view === 'friend' ? 'profile' : view;
  document.querySelectorAll('a[data-tab]').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  paintView();
  if (cur && !authMode) vSheet(soft);
}
function route() {
  const prev = view, h = location.hash.slice(1); view = ['home', 'discover', 'list', 'upcoming', 'import', 'profile', 'friend'].includes(h) ? h : 'home';
  if (view === 'profile' && prev !== 'profile') profTab = profNext || 'friends';
  profNext = '';
  if (view === 'discover' && !disc.items.length) loadDiscover(true);
  if (view === 'upcoming') loadUpcoming();
  if (view !== prev && !$('#scrim').hidden) closeSheet();
  paint();
  if (view !== prev) scrollTo(0, 0);
}
let toastT; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3200); }
function closeSheet() { closeViewer(); cur = null; authMode = null; recOpen = false; listOpen = false; wdOpen = false; rateOpen = ''; openS.clear(); $('#scrim').hidden = true; }

document.addEventListener('click', ev => {
  const vw = ev.target.closest('#viewer');   // the poster closes on any tap; a trailer only on a tap beside it
  if (vw && !ev.target.closest('[data-act], a') && (vw.classList.contains('tap') || ev.target === vw || ev.target.id === 'viewer-in')) { leaveViewer(); return; }
  if (ev.target.id === 'scrim') { closeSheet(); return; }
  const b = ev.target.closest('[data-act]'); if (!b) return;
  const { act, key } = b.dataset, n = Number(b.dataset.s);
  if (act === 'open') openTitle(key);
  else if (act === 'close') closeSheet();
  else if (act === 'zoom') openPoster(key);
  else if (act === 'mood') { disc.mood = disc.mood === b.dataset.m ? '' : b.dataset.m; loadDiscover(true); }
  else if (act === 'stats') profNext = 'stats';   // the link itself goes to Profile
  else if (act === 'ptab') { profTab = b.dataset.pt === 'stats' ? 'stats' : 'friends'; vProfile(); }
  else if (act === 'trailer') openTrailer(key);
  else if (act === 'vclose') leaveViewer();
  else if (act === 'vnext') trailerNext();
  else if (act === 'shuffle') { loadDiscover(true); scrollTo(0, 0); }
  else if (act === 'login') { authMode = 'in'; vAuth(); }
  else if (act === 'logout') sb.auth.signOut();
  else if (act === 'forgot') {
    const email = $('#au-email').value.trim(), msg = $('#au-msg');
    if (!email) { msg.textContent = 'Type your email above first, then tap Forgot password.'; return; }
    msg.textContent = 'Sending…';
    sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })
      .then(r => { msg.textContent = r.error ? r.error.message : 'If that email has an account, a reset link is on its way. Open it on this device.'; });
  }
  else if (act === 'dk') { disc.k = b.dataset.k; disc.q = ''; $('#q').value = ''; loadDiscover(true); }
  else if (act === 'more') loadDiscover(false);
  else if (act === 'lk') { lf.k = b.dataset.k; vList(); }
  else if (act === 'flag') mutate(key, e => { e.f = e.f ? 0 : 1; });
  else if (act === 'watch') mutate(key, e => { e.w = e.w ? 0 : 1; });
  else if (act === 'rate') { const v = Number(b.dataset.n); mutate(key, e => { e.r = e.r === v ? 0 : v; }); }
  else if (act === 'epi') tapEpisode(key, n, Number(b.dataset.i));
  else if (act === 'ep1') plusOne(key, n);
  else if (act === 'sdone') seasonAll(key, n);
  else if (act === 'tog') { const sk = key + ':' + n; if (openS.has(sk)) { openS.delete(sk); vSheet(); } else { openS.add(sk); vSheet(); loadSeason(key, n).then(() => { if (cur === key) vSheet(); }, err => toast(err.message || 'Couldn\u2019t load episodes.')); } }
  else if (act === 'add') { if (mine[key]) openTitle(key); else mutate(key, e => { e.f = 1; }).then(() => { if (mine[key]) toast('Added to your list, flagged to watch.'); }); }
  else if (act === 'cwatch') mutate(key, (e, m) => {
    if (!released(m)) return;
    if (!isSeries(m)) { e.w = e.w ? 0 : 1; return; }
    const done = stateOf(e, m) === 'done';
    outSeasons(m).forEach(s => { if (done) { if (e.s && e.s[s.n]) delete e.s[s.n].w; } else seasonOf(e, s.n).w = range(s.c); });
  }, true);   // marked from a poster wall: treated as something seen before, so no date
  else if (act === 'friend') { friendId = b.dataset.id; ffilt.st = 'all'; ffilt.tab = b.dataset.tab || 'list'; if (view === 'friend') vFriend(); else location.hash = 'friend'; scrollTo(0, 0); }
  else if (act === 'ffilt') { ffilt.st = b.dataset.k; vFriend(); }
  else if (act === 'gofy') { disc.k = 'foryou'; disc.q = ''; $('#q').value = ''; disc.items = []; if (view === 'discover') loadDiscover(true); }
  else if (act === 'fyall') { fyOpen[b.dataset.k] = !fyOpen[b.dataset.k]; vDiscover(); }
  else if (act === 'fyrefresh') { toast('Refreshing your picks…'); loadForYou(true); }
  else if (act === 'upall') { const k = b.dataset.k; upOpen[k] = !upOpen[k]; vUpcoming(); if (!upOpen[k]) { const el = document.getElementById('up-' + k); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' }); } }
  else if (act === 'ffresh') { ffilt.fresh = !ffilt.fresh; vFriend(); }
  else if (act === 'rectog') { recOpen = !recOpen; vSheet(); }
  else if (act === 'editname') { editName = !editName; vProfile(); }
  else if (act === 'chpass') { authMode = 'reset'; vAuth(); }
  else if (act === 'recadd' || act === 'recgot') { const k = b.dataset.key, rid = Number(b.dataset.id), fresh = !mine[k];   // the recommendation stays in the thread; my list entry remembers I dealt with it
    mutate(k, e => { if (fresh) e.f = 1; e.rk = [...new Set([...(Array.isArray(e.rk) ? e.rk : []), rid])]; }).then(() => { if (fresh && mine[k]) toast('Added to your list, flagged to watch.'); }); }
  else if (act === 'theme') { const t = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light'; try { localStorage.setItem(THEME, t); } catch (err) { /* blocked */ } applyTheme(t); }
  else if (act === 'lfilt') { const f = b.closest('.filters'), on = f.classList.toggle('open'); b.setAttribute('aria-expanded', on); }
  else if (act === 'lren') { lf.ren = true; lf.del = false; vList(); const i = $('#l-ren'); if (i) { i.focus(); i.select(); } }
  else if (act === 'lrensave') { const to = cleanListName(($('#l-ren') || {}).value), old = lf.list;
    if (!to || to.startsWith('__')) { toast('Type a name for the list first.'); return; }
    lf.ren = false; if (to !== old) { lf.list = to; listBulk(old, to); toast('List renamed.'); } else vList(); }
  else if (act === 'ldel') { if (!lf.del) { lf.del = true; vList(); return; } const old = lf.list; lf.list = ''; lf.del = false; const n = listBulk(old, null); toast('Deleted the list \u201c' + old + '\u201d. The ' + n + ' titles stay in your list if you flagged, watched or rated them.'); }
  else if (act === 'srate') { const sk = key + ':' + n; rateOpen = rateOpen === sk ? '' : sk; vSheet(); }
  else if (act === 'rclear') saveRating(key, b.dataset.s, 0);
  else if (act === 'ltog') { listOpen = !listOpen; vSheet(); }
  else if (act === 'lset') { const name = b.dataset.name; mutate(key, e => { e.l = e.l || {}; if (own(e.l, name)) delete e.l[name]; else e.l[name] = Date.now(); }, true); }
  else if (act === 'lnew') { const name = cleanListName(($('#list-new') || {}).value);
    if (!name || name.startsWith('__')) { toast('Type a name for the list first.'); return; }
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    mutate(key, e => { e.l = e.l || {}; if (!own(e.l, name)) e.l[name] = Date.now(); }, true).then(() => { if (mine[key] && own(mine[key].l, name)) toast('Added to \u201c' + name + '\u201d. Find it under My list.'); }); }
  else if (act === 'wdtog') { wdOpen = !wdOpen; vSheet(); }
  else if (act === 'wdsave') { const v = ($('#wd-in') || {}).value || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v > today()) { toast('Pick a day that is not in the future.'); return; }
    wdOpen = false; if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    mutate(key, (e, m) => { e.wd = v; if (!isSeries(m)) e.a = { [v.slice(0, 7)]: 1 }; }, true); }
  else if (act === 'wdclear') { wdOpen = false; mutate(key, (e, m) => { delete e.wd; if (!isSeries(m)) delete e.a; }, true); }
  else if (act === 'ftab') { ffilt.tab = b.dataset.k; vFriend(); }
  else if (act === 'recmore') { recMore = !recMore; vProfile(); if (!recMore) { const el = document.getElementById('rec-sent'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' }); } }
  else if (act === 'bkjson' || act === 'bkcsv') {
    if (!user || !loaded) { toast('Your list is still loading. Try again in a moment.'); return; }
    const csv = act === 'bkcsv', how = giveFile('watchlog-' + (csv ? 'list-' : 'backup-') + today() + (csv ? '.csv' : '.json'), csv ? backupCSV() : backupJSON(), csv ? 'text/csv' : 'application/json');
    bkMsg = (csv ? 'Spreadsheet' : 'Backup') + ' of ' + entries().length + ' titles ' + (how === 'shared' ? 'ready: choose Save to Files, or send it to yourself.' : 'downloaded.'); const el = $('#bk-msg'); if (el) el.textContent = bkMsg;
  }
  else if (act === 'bkpick') {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json,text/plain'; inp.style.display = 'none'; document.body.appendChild(inp);
    inp.addEventListener('change', () => { const f = inp.files && inp.files[0]; inp.remove(); if (!f) return;
      if (f.size > 20e6) { bkMsg = 'That file is too large to be a Watchlog backup.'; vProfile(); return; }
      f.text().then(t => { bkPending = backupRead(t); bkMsg = bkPending ? '' : 'That file is not a Watchlog backup. Choose a file saved with "Save a backup".'; vProfile(); }, () => { bkMsg = 'Couldn\u2019t read that file.'; vProfile(); }); });
    inp.click();
  }
  else if (act === 'bkgo') backupRestore();
  else if (act === 'bkcancel') { bkPending = null; bkMsg = ''; vProfile(); }
  else if (act === 'rptog') { const id = Number(b.dataset.id); replyOpen = replyOpen === id ? 0 : id; vFriend(); const i = $('#rp-in'); if (i) i.focus(); }
  else if (['fraccept', 'frremove', 'recdel', 'recsend', 'rpsave'].includes(act)) socialAct(act, b);
  else if (act === 'goto') { lf.k = 'all'; lf.st = b.dataset.st || 'all'; lf.sort = b.dataset.sort || 'recent'; lf.q = lf.g = lf.list = ''; $('#l-status').value = lf.st; $('#l-sort').value = lf.sort; if ($('#l-q')) $('#l-q').value = ''; }
  else if (act === 'impfind') importFind();
  else if (act === 'impgo') importGo();
  else if (act === 'goadd') { location.hash = 'discover'; setTimeout(() => $('#q').focus(), 50); }
  else if (act === 'next') mutate(key, (e, m) => { const p = nextPos(e, m); if (!p) return; const sn = seasonOf(e, p.n); sn.w = watchedSet(e, p.n).concat(p.i).sort((a, b) => a - b); });
  else if (act === 'all') mutate(key, (e, m) => { outSeasons(m).forEach(s => { seasonOf(e, s.n).w = range(s.c); }); });
  else if (act === 'clear') mutate(key, e => { for (const k in e.s || {}) delete e.s[k].w; });
  else if (act === 'hold') { const m0 = metaOf(key), was = !!(mine[key] && m0 && unfin(mine[key], m0));   // Resume also restarts the 30 days, so it does not fall straight back
    mutate(key, e => { if (was) { delete e.h; e.lw = Date.now(); } else e.h = 1; }, true).then(() => toast(was ? 'Back in Continue watching.' : 'Moved to Unfinished. It stays there until you resume it.')); }
});
document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && viewerOpen()) { leaveViewer(); return; }
  if (ev.key === 'Escape' && !$('#scrim').hidden) closeSheet();
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches && ev.target.matches('.card, .mt, .hero')) { ev.preventDefault(); openTitle(ev.target.dataset.key); }
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches && ev.target.matches('.pz')) { ev.preventDefault(); openPoster(ev.target.dataset.key); }
});
/* ---------- rating by stars: the value follows the finger and is saved when it lifts ---------- */
let starDrag = null, starKeyT;
function saveRating(key, s, v) {
  const n = Number(s);
  return mutate(key, (e, m) => { if (s === '' || s == null || !isSeries(m)) e.r = v; else seasonOf(e, n).r = v; }, true);
}
const starAt = (row, x) => { const b = row.getBoundingClientRect(); return Math.max(0.5, Math.min(10, Math.ceil((x - b.left) / b.width * 20) / 2)); };
function starPaint(row, v) {
  row.dataset.v = v; row.setAttribute('aria-valuenow', v); row.setAttribute('aria-valuetext', v ? fmtR(v) + ' out of 10' : 'Not rated');
  row.querySelectorAll('.st > i').forEach((f, i) => { f.style.width = starFill(v, i) + '%'; });
  const out = row.parentElement.querySelector('.sv'); if (out) out.textContent = v ? fmtR(v) : '\u2013';
}
document.addEventListener('pointerdown', ev => {
  const row = ev.target.closest && ev.target.closest('[data-stars]'); if (!row || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  starDrag = { row, id: ev.pointerId, was: Number(row.dataset.v) || 0, x: ev.clientX, moved: false };
  try { row.setPointerCapture(ev.pointerId); } catch (err) { /* not capturable */ }
});
document.addEventListener('pointermove', ev => {
  if (!starDrag || ev.pointerId !== starDrag.id) return;
  if (!starDrag.moved && Math.abs(ev.clientX - starDrag.x) < 4) return;   // a tap is settled when the finger lifts; a slide previews as it goes
  starDrag.moved = true; starPaint(starDrag.row, starAt(starDrag.row, ev.clientX));
});
const starEnd = (ev, cancel) => {
  if (!starDrag || ev.pointerId !== starDrag.id) return;
  const { row, was } = starDrag; starDrag = null;
  if (cancel) { starPaint(row, was); return; }   // the page took the gesture (a vertical scroll): nothing changes
  const v = starAt(row, ev.clientX); starPaint(row, v);
  if (v !== was) saveRating(row.dataset.key, row.dataset.s, v);
};
document.addEventListener('pointerup', ev => starEnd(ev));
document.addEventListener('pointercancel', ev => starEnd(ev, true));
document.addEventListener('keydown', ev => {
  const row = ev.target && ev.target.matches && ev.target.matches('[data-stars]') ? ev.target : null; if (!row) return;
  const step = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5 }[ev.key]; if (!step) return;
  ev.preventDefault();
  const v = Math.max(0.5, Math.min(10, (Number(row.dataset.v) || 0) + step)), key = row.dataset.key, s = row.dataset.s; starPaint(row, v);
  clearTimeout(starKeyT); starKeyT = setTimeout(() => { saveRating(key, s, v).then(() => { const again = document.querySelector('[data-stars][data-key="' + key + '"][data-s="' + s + '"]'); if (again) again.focus(); }); }, 500);
});
function warm(key) {
  const [media, id] = split(key); if ((media !== 'movie' && media !== 'tv') || !id) return;
  fetchMeta(media, id).catch(() => {});
  const o = lite[key] || metaOf(key); if (o && o.p && imgSeen[o.p] === 1) { imgSeen[o.p] = 1.5; new Image().src = IMG + 'w342' + o.p; }
}
let hoverT;
document.addEventListener('pointerover', ev => {
  if (ev.pointerType !== 'mouse' || !hasTmdb) return;
  const c = ev.target.closest && ev.target.closest('[data-act="open"][data-key]'); clearTimeout(hoverT);
  if (c) { const k = c.dataset.key; hoverT = setTimeout(() => warm(k), 90); }
}, { passive: true });
document.addEventListener('pointerdown', ev => {
  const c = hasTmdb && ev.target.closest && ev.target.closest('[data-act="open"][data-key]'); if (!c || ev.target.closest('button')) return;
  warm(c.dataset.key);
}, { passive: true });
document.addEventListener('change', ev => {
  const el = ev.target, ds = el.dataset;
  if ('sr' in ds) { const v = Number(el.value) || 0, n = Number(ds.s); mutate(ds.key, e => { e.s = e.s || {}; e.s[n] = e.s[n] || {}; e.s[n].r = v; }); }
  else if (el.id === 'd-sort') { disc.sort = el.value; loadDiscover(true); }
  else if (el.id === 'l-status') { lf.st = el.value; vList(); }
  else if (el.id === 'l-sort') { lf.sort = el.value; vList(); }
  else if (el.id === 'l-genre') { lf.g = el.value; vList(); }
  else if (el.id === 'l-list') { lf.list = el.value; lf.ren = lf.del = false; vList(); }
});
let qT; $('#q').addEventListener('input', ev => { disc.q = ev.target.value; clearTimeout(qT); qT = setTimeout(() => loadDiscover(true), 350); });
document.addEventListener('submit', ev => {
  if (ev.target.id === 'profform') { ev.preventDefault(); socialAct('saveprofile'); }
  else if (ev.target.id === 'friendform') { ev.preventDefault(); socialAct('addfriend'); }
});
addEventListener('hashchange', route);

/* ---------- boot ---------- */
function setupNotice() {
  const miss = [];
  if (!hasTmdb) miss.push('<li><b>TMDB key</b>: needed for titles, posters and release dates. Paste it as <code>TMDB_API_KEY</code>.</li>');
  if (!(C.SUPABASE_URL || '').trim() || !(C.SUPABASE_KEY || '').trim()) miss.push('<li><b>Supabase URL and key</b>: needed to sign in and save lists. Paste them as <code>SUPABASE_URL</code> and <code>SUPABASE_KEY</code>.</li>');
  else if (!window.supabase) miss.push('<li>The sign-in library didn\u2019t load. Check your connection and reload.</li>');
  if (!miss.length) return;
  const el = $('#v-setup'); el.hidden = false;
  el.innerHTML = `<div class="sec"><h2>Finish setting up</h2><p class="empty">This site is missing settings in <code>config.js</code> in its GitHub repository:</p><ol>${miss.join('')}</ol></div>`;
}
{ const ds = $('#d-sort'), tn = ds && ds.querySelector('[value="trending"]'); if (tn && !ds.querySelector('[value="new"]')) tn.insertAdjacentHTML('afterend', '<option value="new">New</option>'); if (ds && !ds.querySelector('[value="random"]')) ds.insertAdjacentHTML('beforeend', '<option value="random">Random</option>'); }
if (!$('#viewer')) document.body.insertAdjacentHTML('beforeend', '<div id="viewer" hidden role="dialog" aria-modal="true"><button class="x vx" data-act="vclose" aria-label="Close">×</button><div id="viewer-in"></div></div>');
{ const ls = $('#l-status'), w = ls && ls.querySelector('[value="watching"]'); if (w && !ls.querySelector('[value="unfinished"]')) w.insertAdjacentHTML('afterend', '<option value="unfinished">Unfinished</option>'); }
{ const f = document.querySelector('#v-list .filters');   // search, genre and custom-list filters for My list
  if (f && !$('#l-q')) {
    const old = f.querySelector('.frow'); if (old) old.classList.add('fx');
    (f.querySelector('.chips') || f).insertAdjacentHTML('afterend', '<div class="frow sq"><input id="l-q" type="search" enterkeyhint="search" placeholder="Search your list" aria-label="Search your list" autocomplete="off" autocorrect="off" spellcheck="false"><button class="btn" id="l-filt" data-act="lfilt" aria-expanded="false">Filters</button></div>');
    f.insertAdjacentHTML('beforeend', '<div class="frow three fx"><select id="l-genre" aria-label="Genre"><option value="">Any genre</option></select><select id="l-list" aria-label="Custom list"><option value="">All titles</option></select></div><div class="fx" id="l-tools"></div>');
  }
  let t; const lq = $('#l-q'); if (lq) { lq.addEventListener('input', ev => { lf.q = ev.target.value; clearTimeout(t); t = setTimeout(vList, 150); }); lq.addEventListener('keydown', ev => { if (ev.key === 'Enter') ev.target.blur(); }); } }
document.addEventListener('keydown', ev => {   // Enter in the small inline boxes presses their button
  if (ev.key !== 'Enter' || !ev.target || !['list-new', 'l-ren', 'rp-in'].includes(ev.target.id)) return;
  ev.preventDefault(); const btn = ev.target.parentElement && ev.target.parentElement.querySelector('button'); if (btn) btn.click();
});
{ const chips = document.querySelector('#v-discover .chips'); if (chips && !chips.querySelector('[data-k="foryou"]')) chips.insertAdjacentHTML('afterbegin', '<button class="chip" data-act="dk" data-k="foryou">For you</button>'); }

/* ---------- app-like behaviour ---------- */
$('#q').addEventListener('keydown', ev => { if (ev.key === 'Enter') ev.target.blur(); });
document.addEventListener('click', ev => { const a = ev.target.closest('a[data-tab]'); if (a && a.dataset.tab === view) scrollTo({ top: 0, behavior: 'smooth' }); });
if (history.state && history.state.sheet) history.replaceState(null, '');
new MutationObserver(() => { // lock the page behind an open sheet, and let the back gesture close it
  const open = !$('#scrim').hidden;
  document.documentElement.classList.toggle('lock', open);
  if (open) { if (!(history.state && history.state.sheet)) history.pushState({ sheet: true }, ''); }
  else if (history.state && history.state.sheet) history.back();
}).observe($('#scrim'), { attributes: true, attributeFilter: ['hidden'] });
addEventListener('popstate', () => { if (viewerOpen()) { closeViewer(); return; } if (!$('#scrim').hidden) closeSheet(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && user && loaded && Date.now() - lastLoad > 120000) { loadMine(true); loadSocial(); } });
(function () { // pull the sheet down to close it
  const sheet = $('#sheet'); let y0 = null, x0 = 0, dy = 0, drag = false;
  sheet.addEventListener('touchstart', ev => {
    y0 = null; drag = false; dy = 0;
    if (ev.touches.length !== 1 || sheet.scrollTop > 0 || ev.target.closest('input,select,textarea,.stars')) return;
    y0 = ev.touches[0].clientY; x0 = ev.touches[0].clientX;
  }, { passive: true });
  sheet.addEventListener('touchmove', ev => {
    if (y0 === null) return;
    const d = ev.touches[0].clientY - y0, dx = Math.abs(ev.touches[0].clientX - x0);
    if (!drag) { if (d > 8 && d > dx * 1.5 && sheet.scrollTop <= 0) drag = true; else if (d < -6 || dx > 14) { y0 = null; return; } else return; }
    dy = Math.max(0, d); if (ev.cancelable) ev.preventDefault();
    sheet.style.transition = 'none'; sheet.style.transform = 'translateY(' + dy + 'px)';
  }, { passive: false });
  const end = () => {
    if (drag) {
      sheet.style.transition = 'transform .18s ease-out';
      if (dy > 110) { sheet.style.transform = 'translateY(100%)'; setTimeout(() => { closeSheet(); sheet.style.transform = ''; sheet.style.transition = ''; }, 170); }
      else { sheet.style.transform = ''; setTimeout(() => { sheet.style.transition = ''; }, 200); }
    }
    y0 = null; drag = false; dy = 0;
  };
  sheet.addEventListener('touchend', end); sheet.addEventListener('touchcancel', end);
})();

/* ---------- light or dark: dark unless this device chose light ---------- */
const THEME = 'wl-theme';
function applyTheme(t) {
  if (t === 'light') document.documentElement.setAttribute('data-theme', 'light'); else document.documentElement.removeAttribute('data-theme');
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => { m.removeAttribute('media'); m.setAttribute('content', t === 'light' ? '#f5f3ee' : '#0f0f12'); });
  const b = $('#theme-btn'); if (b) b.setAttribute('aria-label', t === 'light' ? 'Switch to dark mode' : 'Switch to light mode');
}
{ if (!$('#theme-btn')) { const br = document.querySelector('header .brand'); if (br) br.insertAdjacentHTML('beforeend', '<button class="tbtn" id="theme-btn" data-act="theme" aria-label="Switch to light mode" title="Light or dark mode"><svg class="sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></svg><svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg></button>'); }
  let saved = null; try { saved = localStorage.getItem(THEME); } catch (err) { /* blocked */ }
  applyTheme(saved === 'light' ? 'light' : 'dark'); }

/* An older saved copy of the page may lack newer sections: add them, and fetch the fresh page once. */
['profile', 'friend'].forEach(v => { if (!$('#v-' + v)) { const sec = document.createElement('section'); sec.id = 'v-' + v; sec.dataset.view = v; sec.hidden = true; $('main').appendChild(sec); } });
(function () {
  const BUILD = 8, page = Number((document.querySelector('meta[name="wl-build"]') || {}).content) || 0;
  if (page >= BUILD) return;
  try { if (sessionStorage.getItem('wl-reload') === String(BUILD)) return; sessionStorage.setItem('wl-reload', String(BUILD)); } catch (err) { if (/[?&]v=/.test(location.search)) return; }
  location.replace(location.pathname + '?v=' + Date.now() + location.hash);
})();
if (hasTmdb && !genreNames) loadGenres().catch(() => {});
setupNotice();
route();
if (sb) {
  const signedOut = () => { fyReset(); mine = {}; loaded = false; profile = null; frEntries = {}; friendId = null; dropCache(); Object.assign(social, { ok: false, ready: false, friends: [], incoming: [], outgoing: [], names: {}, recAll: [] }); };
  sb.auth.onAuthStateChange((event, session) => {
    const u = session ? session.user : null, first = !authReady;
    authReady = true;
    if (event === 'PASSWORD_RECOVERY') { authMode = 'reset'; cur = null; setTimeout(vAuth, 0); }
    if ((u && u.id) === (user && user.id)) { if (first) { if (!u) signedOut(); paint(); settle(); } return; }
    user = u;
    if (user) {
      if (cached && cachedUid !== user.id) { mine = {}; cached = false; }   // the saved copy belongs to someone else
      paint(true);
      setTimeout(() => { loadMine(); loadSocial(); }, 0);
    } else { signedOut(); paint(); settle(); }
  });
  sb.auth.getSession().then(({ data }) => { if (!data.session && !authReady) { authReady = true; signedOut(); paint(); settle(); } }, () => {});
}
})();
