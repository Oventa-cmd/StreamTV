/* =====================================================================
   StreamTV – App-Logik
   ===================================================================== */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = n => String(n).split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const uid = () => Math.random().toString(36).slice(2, 10);
const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const bridge = window.StreamTVApp || null;   // nur in der Fire-TV-App vorhanden

const KEY = { ch: 'streamtv.channels', fav: 'streamtv.favs', src: 'streamtv.sources', set: 'streamtv.settings', recent: 'streamtv.recent' };
const NAV_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const RAIL_MAX = 30, ROWS_MAX = 15, GRID_MAX = 300, LIST_MAX = 200;
const DEMO_URL = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const DEMO = ['Nachrichten', 'Nachrichten', 'Sport', 'Sport', 'Filme', 'Filme']
  .map((g, i) => ({ id: 'demo_' + i, src: 'demo', name: `Demo ${g} ${i % 2 + 1}`, group: g, logo: '', url: DEMO_URL }));
let navY = 0, navYAt = 0;   // Ziel des laufenden Seiten-Scrollens (siehe pageScrollTo)
const DEFAULT_SETTINGS = { autoRefresh: true, vpnAuto: true, vpnReq: false, tmdbKey: '', hideLive: [], hideSeries: [], hideVod: [], lite: false, theme: 'abyss', skin: 'abyss', accent: 'white', hideTabs: [], saver: 5, nativeVod: true, trailerAuto: true, trailerDelay: 3, trailerSound: false };

let state = { channels: [], favs: [], recent: [], sources: [], settings: { ...DEFAULT_SETTINGS }, cat: 'Alle', view: 'home' };
let playerOpen = false, sheetOpen = false, currentId = null, osdTimer = null, lastFocus = null, playerFocus = null, vod = null, editId = null, xtFmt = 'm3u8';

/* ================= Daten ================= */
function load() {
  try {
    const raw = localStorage.getItem(KEY.ch);
    state.channels = raw === null ? DEMO.map(c => ({ ...c })) : JSON.parse(raw);
    state.favs = JSON.parse(localStorage.getItem(KEY.fav) || '[]');
    state.recent = JSON.parse(localStorage.getItem(KEY.recent) || '[]');
    state.sources = JSON.parse(localStorage.getItem(KEY.src) || '[]');
    state.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY.set) || '{}') };
    migrateSettings(state.settings);
    if (raw !== null) { chSaved.ref = state.channels; chSaved.len = state.channels.length; }   // schon gespeichert
  } catch (e) { state.channels = DEMO.map(c => ({ ...c })); }
  for (const c of state.channels) if (!c.src) c.src = c.url === DEMO_URL ? 'demo' : 'manual';
  for (const s of state.sources) s.loading = false;
}
/* Die Senderliste ist oft mehrere MB groß – nur schreiben, wenn sie sich geändert hat (neue Liste oder andere Länge;
   Änderungen an einzelnen Sendern setzen chSaved.ref = null). */
const chSaved = { ref: null, len: -1 };
/** Design-Umstellungen beim Update – alle übrigen Einstellungen (Quellen, Favoriten, Startseiten-Leiste …) bleiben unverändert.
 *  V3: es gibt nur noch das Design „Abyss“; frühere Designs/Hintergründe entfallen, die Akzentfarbe wird sinngemäß übernommen. */
const ACCENTS = ['white', 'ice', 'mint', 'rose', 'gold'];
function migrateSettings(s) {
  if (!s.v2) {
    if (!s.accent) s.accent = 'white';
    if (!Array.isArray(s.hideTabs)) s.hideTabs = [];
    s.v2 = 1;
  }
  if (s.v3) return;
  const map = { ocean: 'ice', emerald: 'mint', rose: 'rose', gold: 'gold' };
  s.accent = map[s.accent] || 'white';
  s.skin = 'abyss'; s.theme = 'abyss';
  s.v3 = 1;
  try { localStorage.setItem(KEY.set, JSON.stringify(s)); } catch (e) {}
}
function persist() {
  try {
    if (state.channels !== chSaved.ref || state.channels.length !== chSaved.len) {
      localStorage.setItem(KEY.ch, JSON.stringify(state.channels));
      chSaved.ref = state.channels; chSaved.len = state.channels.length;
    }
    localStorage.setItem(KEY.fav, JSON.stringify(state.favs));
    localStorage.setItem(KEY.recent, JSON.stringify(state.recent));
    localStorage.setItem(KEY.src, JSON.stringify(state.sources));
    localStorage.setItem(KEY.set, JSON.stringify(state.settings));
  } catch (e) { toast('Speicher voll – nicht alle Daten gespeichert'); }
}
function parseM3U(text, srcId) {
  const out = [], seen = new Set();
  let meta = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const attr = k => (line.match(new RegExp(k + '="([^"]*)"')) || [])[1] || '';
      meta = { name: line.slice(line.lastIndexOf(',') + 1).trim() || attr('tvg-name') || 'Unbenannt', group: attr('group-title') || 'Sonstige', logo: attr('tvg-logo') };
    } else if (line.startsWith('#EXTGRP:') && meta) {
      meta.group = line.slice(8).trim() || meta.group;
    } else if (!line.startsWith('#') && meta) {
      const base = srcId + '_' + hash(line + meta.name);
      let id = base, n = 1;
      while (seen.has(id)) id = base + '_' + n++;
      seen.add(id);
      out.push({ id, src: srcId, ...meta, url: line });
      meta = null;
    }
  }
  return out;
}
const byId = id => state.channels.find(c => c.id === id);
const isFav = id => state.favs.includes(id);
const favList = () => state.favs.map(byId).filter(Boolean);
const recentList = () => state.recent.map(byId).filter(Boolean);
/** Sender ohne ausgeblendete Kategorien. */
function visibleChannels() {
  const h = state.settings.hideLive || [];
  if (!h.length) return state.channels;
  const H = new Set(h);
  return state.channels.filter(c => !H.has(c.group));
}
function groups(list = visibleChannels()) {
  const m = new Map();
  for (const c of list) { if (!m.has(c.group)) m.set(c.group, []); m.get(c.group).push(c); }
  return m;
}
function pruneRefs() {
  const ids = new Set(state.channels.map(c => c.id));
  state.favs = state.favs.filter(id => ids.has(id));
  state.recent = state.recent.filter(id => ids.has(id));
}
function toggleFav(id) {
  if (!id) return;
  state.favs = isFav(id) ? state.favs.filter(x => x !== id) : [...state.favs, id];
  refresh();
  if (playerOpen) $('#pFav').innerHTML = ICO.x(isFav(currentId) ? 'starOn' : 'star') + 'Favorit';
  toast(isFav(id) ? '★ Zu Favoriten hinzugefügt' : 'Aus Favoriten entfernt');
}

/* ================= Quellen (M3U & Xtream) ================= */
function vpnHint() {
  const v = vpn();
  return v && v.active ? ' Tipp: Viele IPTV-Anbieter sperren VPN-Server – testweise ProtonVPN trennen.' : '';
}
async function getText(url, ms = 90000) {
  let r;
  try { r = await request('GET', url, { timeout: ms }); }
  catch (e) {
    if (/[Aa]nmeld/.test(e.message)) throw e;   // Browser-Version: Hinweis aus web.js durchreichen
    throw new Error(e.message === 'Zeitüberschreitung'
      ? 'Zeitüberschreitung – Server antwortet nicht.' + vpnHint()
      : 'Server nicht erreichbar – Adresse und Port prüfen (z. B. http://server.tv:8080).' + vpnHint());
  }
  if ((r.status >= 200 && r.status < 300) || (r.status === 0 && r.text)) return r.text.replace(/^﻿/, '');
  if (r.status === 401 || r.status === 403) throw new Error(`Zugriff verweigert (HTTP ${r.status}).` + (vpnHint() || ' Zugangsdaten oder Anbieter-Sperre prüfen.'));
  if (r.status === 404) throw new Error('Adresse nicht gefunden (HTTP 404) – Server-URL prüfen.');
  if (r.status === 0) throw new Error('Keine Antwort vom Server.' + vpnHint());
  throw new Error('Serverfehler (HTTP ' + r.status + ').');
}
async function getJSON(url) {
  const t = (await getText(url)).trim();
  try { return JSON.parse(t); }
  catch (e) { throw new Error('Ungültige Antwort vom Server: „' + t.slice(0, 60).replace(/\s+/g, ' ') + '“'); }
}
function normServer(s) {
  s = s.trim().replace(/\/+$/, '').replace(/\/(player_api|get|xmltv)\.php.*$/i, '').replace(/\/c$/i, '');
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  return s;
}
/** Erkennt eingefügte Komplett-Links wie http://host:port/get.php?username=…&password=… */
function parseXtreamLink(text) {
  try {
    const u = new URL(/^https?:\/\//i.test(text.trim()) ? text.trim() : 'http://' + text.trim());
    const user = u.searchParams.get('username'), pass = u.searchParams.get('password');
    if (!user || !pass) return null;
    return { server: u.protocol + '//' + u.host, user, pass };
  } catch (e) { return null; }
}
async function xtreamViaM3U(base, u, p, src) {
  const out = src.format === 'ts' ? 'ts' : 'm3u8';
  const list = parseM3U(await getText(`${base}/get.php?username=${u}&password=${p}&type=m3u_plus&output=${out}`), src.id);
  if (!list.length) throw new Error('Keine Kanäle gefunden');
  src.info = 'Geladen über die M3U-Schnittstelle des Anbieters';
  return list;
}
async function fetchSource(src) {
  if (src.type === 'm3u') {
    const list = parseM3U(await getText(src.url, 60000), src.id);
    if (!list.length) throw new Error('Keine Kanäle in der Playlist gefunden');
    src.info = '';
    return list;
  }
  const base = normServer(src.server);
  const u = encodeURIComponent(src.user), p = encodeURIComponent(src.pass);
  const api = `${base}/player_api.php?username=${u}&password=${p}`;
  let info;
  try { info = await getJSON(api); }
  catch (e) {
    // Manche Anbieter sperren die API, liefern aber die M3U-Liste aus
    try { return await xtreamViaM3U(base, u, p, src); } catch (e2) { throw e; }
  }
  if (window.WEBX) WEBX.noteServer(base, info && info.server_info);   // https-Port für die Browser-Wiedergabe merken
  const ui = info && info.user_info;
  if (!ui || Number(ui.auth) === 0) throw new Error('Anmeldung fehlgeschlagen – Benutzername oder Passwort falsch.');
  if (ui.status && !/^active$/i.test(ui.status)) throw new Error(`Zugang ist „${ui.status}“ – beim Anbieter prüfen.`);
  const exp = ui.exp_date ? new Date(Number(ui.exp_date) * 1000).toLocaleDateString('de-DE') : 'unbegrenzt';
  src.info = `${ui.status || 'Aktiv'} · gültig bis ${exp}` + (ui.max_connections ? ` · max. ${ui.max_connections} Verbindung(en)` : '');
  const cats = await getJSON(api + '&action=get_live_categories');
  const order = new Map(), names = new Map();
  (Array.isArray(cats) ? cats : []).forEach((c, i) => { order.set(String(c.category_id), i); names.set(String(c.category_id), c.category_name); });
  const streams = await getJSON(api + '&action=get_live_streams');
  if (!Array.isArray(streams) || !streams.length) throw new Error('Keine Live-Kanäle gefunden');
  const ext = src.format === 'ts' ? 'ts' : 'm3u8';
  return streams
    .map((s, i) => ({ s, i, o: order.has(String(s.category_id)) ? order.get(String(s.category_id)) : 1e9 }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map(({ s }) => ({
      id: `${src.id}_${s.stream_id}`, src: src.id, name: s.name || 'Unbenannt',
      group: names.get(String(s.category_id)) || 'Sonstige', logo: s.stream_icon || '',
      url: `${base}/live/${u}/${p}/${s.stream_id}.${ext}`
    }));
}
async function refreshSource(src, quiet) {
  src.loading = true; renderSettings();
  try {
    const list = await fetchSource(src);
    state.channels = state.channels.filter(c => c.src !== src.id && c.src !== 'demo').concat(list);
    pruneRefs();
    Object.assign(src, { count: list.length, updated: Date.now(), error: '' });
    resetCatalogs(); setTimeout(bgCatalogs, 500);
    if (!quiet) toast(`${src.name}: ${list.length} Kanäle geladen`);
    setTimeout(() => SYNC.run(true), 1000);   // Fortschritt/Favoriten dieser Quelle aus der Cloud übernehmen
    return true;
  } catch (e) {
    src.error = e.message;
    if (!quiet) toast(`${src.name}: ${e.message}`);
    return false;
  } finally { src.loading = false; refresh(); }
}
async function addSource(src) {
  state.sources.push(src);
  const ok = await refreshSource(src);
  if (!ok) { state.sources = state.sources.filter(s => s !== src); refresh(); }
  return ok;
}
function removeSource(id) {
  const s = state.sources.find(x => x.id === id);
  if (!s || !confirm(`Quelle „${s.name}“ mit allen Kanälen entfernen?`)) return;
  state.sources = state.sources.filter(x => x.id !== id);
  state.channels = state.channels.filter(c => c.src !== id);
  resetCatalogs(); setTimeout(bgCatalogs, 500);
  pruneRefs(); refresh();
}

/* ================= Rendering: Kacheln ================= */
function tileHTML(c) {
  const n = EPG.now(c.id), prog = n && n.cur ? n.cur.t : '';
  return `<div class="tile focusable" tabindex="0" data-card="${esc(c.id)}">
    <div class="art"><span class="ini">${esc(initials(c.name))}</span>
      ${c.logo ? `<img class="logo" src="${esc(c.logo)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
      <button class="star ${isFav(c.id) ? 'on' : ''}" tabindex="-1" data-fav="${esc(c.id)}" aria-label="Favorit">★</button>
    </div>
    <div class="caption">${esc(c.name)}</div>${prog ? `<div class="sub">${esc(prog)}</div>` : ''}
  </div>`;
}
/* ---------- EPG auf Kacheln und im Player ---------- */
function epgPatch(id) {
  const n = EPG.now(id), t = n && n.cur ? n.cur.t : '';
  for (const el of document.querySelectorAll(`.tile[data-card="${CSS.escape(id)}"]`)) {
    let sub = el.querySelector('.sub');
    if (!t) { if (sub) sub.remove(); continue; }
    if (!sub) { sub = document.createElement('div'); sub.className = 'sub'; el.appendChild(sub); }
    if (sub.textContent !== t) sub.textContent = t;
  }
  if (playerOpen && id === currentId) renderOsdEpg();
  if (clistOpen && cl.ids.includes(id)) renderClist();
  if (sheetOpen && spSheet) { clearTimeout(spEpgT); spEpgT = setTimeout(() => { if (sheetOpen && spSheet) renderSportSheet(); }, 300); }
}
let spEpgT = null;
function renderOsdEpg() {
  const box = $('#pEpg'), n = !vod && currentId ? EPG.now(currentId) : null;
  box.classList.toggle('hidden', !n);
  if (!n) return;
  const now = Date.now() / 1000, c = n.cur, x = n.next;
  $('#eNowRow').classList.toggle('hidden', !c);
  $('#eProg').classList.toggle('hidden', !c);
  $('#eNextRow').classList.toggle('hidden', !x);
  if (c) {
    $('#eNowT').textContent = `${hhmm(c.s)}–${hhmm(c.e)}`;
    $('#eNow').textContent = c.t;
    $('#eBar').style.width = Math.min(100, Math.max(0, (now - c.s) / (c.e - c.s) * 100)).toFixed(1) + '%';
    $('#eLeft').textContent = `noch ${Math.max(1, Math.round((c.e - now) / 60))} Min.`;
  }
  if (x) { $('#eNextT').textContent = hhmm(x.s); $('#eNext').textContent = x.t; }
}
function showTileHTML(p, rank) {
  PVP[p.type + ':' + p.id] = p;
  const ne = newEpOf(p);
  // Hochkant-Poster wie bei Netflix → deutlich mehr Titel pro Reihe; ohne Poster: Backdrop zugeschnitten + Titel
  const img = p.poster ? `${TM.IMG}w342${p.poster}` : p.backdrop ? `${TM.IMG}w780${p.backdrop}` : '';
  return `<div class="tile show poster focusable" tabindex="0" data-show="${p.type}:${p.id}">
    <div class="art">${img ? `<img class="cov" src="${img}" alt="" loading="lazy" onerror="this.remove()">` : `<span class="ini">${esc(initials(p.title))}</span>`}
      ${p.poster ? '' : `<div class="shade"></div><div class="t">${esc(p.title)}</div>`}
      ${rank ? `<span class="rank">${rank}</span>` : ''}${ne ? `<span class="nb">${esc(ne.label)}</span>` : ''}</div>
    <div class="caption">${esc(p.title)}</div>
    <div class="sub">${esc(p.reason || TM.info(p)) || '&nbsp;'}</div>
  </div>`;
}
function resumeTileHTML(v) {
  const m = v.m, pct = v.dur && !v.next ? Math.min(100, v.pos / v.dur * 100) : 0;
  const left = v.dur ? Math.max(1, Math.round((v.dur - v.pos) / 60)) : 0;
  // Titel + Folge unter der Karte (Serie / „S2:E3 - Folgenname“), Bild randlos
  const sub = m.movie ? (left && !v.next ? `noch ${left} Min.` : 'Film')
    : `S${m.season}:E${m.num}` + (m.title ? ` - ${m.title}` : '');
  // Querformat bevorzugen: gemerktes TMDB-Bild → Folgenbild des Anbieters → Serien-Poster (Hochformat → unscharfer Hintergrund)
  const img = RIMG.get(m) || m.eimg || m.img;
  return `<div class="tile show cont focusable" tabindex="0" data-resume="${esc(v.id)}">
    <div class="art">${img ? `<img class="bd" src="${esc(img)}" alt="" loading="lazy" onload="resImgFit(this)" onerror="resImgErr(this)">` : `<span class="ini">${esc(initials(m.show))}</span>`}
      ${pct ? `<span class="pbar"><i style="width:${pct.toFixed(1)}%"></i></span>` : ''}</div>
    <div class="caption">${esc(m.show) || '&nbsp;'}</div>
    <div class="sub">${esc(sub)}</div>
  </div>`;
}
/** Hochformat-Bild in der 16:9-Karte: ganz zeigen, dahinter dasselbe Bild unscharf als Füllung. */
function resImgFit(img) {
  const art = img.parentElement, tall = img.naturalWidth > 0 && img.naturalWidth / img.naturalHeight < 1.3;
  art.classList.toggle('tall', tall);
  let bg = art.querySelector('img.blur');
  if (tall) {
    if (!bg) { bg = document.createElement('img'); bg.className = 'blur'; bg.alt = ''; art.prepend(bg); }
    bg.src = img.src;
  } else if (bg) bg.hidden = true;
}
/** Folgenbild kaputt → Serien-Poster versuchen, sonst Bild ausblenden. */
function resImgErr(img) {
  const t = img.closest('[data-resume]'), v = t && VP.entry(t.dataset.resume), m = v && v.m;
  if (m && m.img && img.getAttribute('src') !== m.img) { img.src = m.img; return; }
  img.hidden = true;
}
/** Querformat-Bilder (TMDB: Folgen-Still bzw. Film-Backdrop) für „Weiterschauen“, gemerkt pro Folge. */
const RIMG = {
  STORE: 'streamtv.resimg', c: null,
  all() { if (!this.c) { try { this.c = JSON.parse(localStorage.getItem(this.STORE) || '{}'); } catch (e) { this.c = {}; } } return this.c; },
  key(m) { return m.tmdb ? m.tmdb + (m.movie ? '' : `:${m.season}:${m.num}`) : ''; },
  get(m) { const k = this.key(m); return k ? this.all()[k] || '' : ''; },
  put(m, url) {
    const c = this.all();
    c[this.key(m)] = url;
    const ks = Object.keys(c);
    if (ks.length > 200) ks.slice(0, ks.length - 200).forEach(x => { delete c[x]; });
    try { localStorage.setItem(this.STORE, JSON.stringify(c)); } catch (e) {}
  },
  async find(m) {
    const [type, id] = String(m.tmdb).split(':');
    if (!id || !TM.key()) return null;
    if (type === 'tv' && !m.movie) {
      try { const e = (await TM.season(id, m.season))[m.num]; if (e && e.still) return TM.IMG + 'w780' + e.still; } catch (e) { return null; }
    }
    try { const d = await TM.details(type, Number(id)); return d.backdrop_path ? TM.IMG + 'w780' + d.backdrop_path : ''; } catch (e) { return null; }
  },
  /** Nach dem Rendern: fehlende Querformat-Bilder nachladen und in der Karte tauschen. */
  upgrade() {
    for (const t of $$('[data-resume]')) {
      const v = VP.entry(t.dataset.resume), m = v && v.m;
      if (!m || !this.key(m) || this.key(m) in this.all()) continue;
      this.find(m).then(url => {
        if (url === null) return;          // kein Schlüssel / Netzfehler → später nochmal
        this.put(m, url);
        if (!url || !t.isConnected) return;
        const a = t.querySelector('.art');
        let img = a.querySelector('img.bd');
        if (!img) {
          const ini = a.querySelector('.ini'); if (ini) ini.style.display = 'none';
          img = document.createElement('img'); img.className = 'bd'; img.alt = '';
          img.onload = () => resImgFit(img); img.onerror = () => resImgErr(img);
          a.prepend(img);
        }
        img.hidden = false;
        img.src = url;
      });
    }
  }
};
function continueRail() {
  const list = VP.continueList();
  return list.length ? railHTML('Weiterschauen', list.map(resumeTileHTML).join('')) : '';
}
const skeletons = (n, wide) => Array.from({ length: n }, () => `<div class="tile ${wide ? 'ev' : 'show poster'} skeleton"><div class="art"></div><div class="caption">&nbsp;</div></div>`).join('');
function railHTML(title, inner, count) {
  return `<section><div class="section-label">${esc(title)}${count != null ? ` <small>${count}</small>` : ''}</div><div class="rail">${inner}</div></section>`;
}
function channelRail(title, list, catKey) {
  if (!list.length) return '';
  const more = catKey && list.length > RAIL_MAX
    ? `<div class="tile more focusable" tabindex="0" data-cat="${esc(catKey)}"><div class="art"><span>Alle ${list.length} →</span></div><div class="caption">&nbsp;</div></div>` : '';
  return railHTML(title, list.slice(0, RAIL_MAX).map(tileHTML).join('') + more, list.length);
}

/* ================= Rendering: Ansichten ================= */
const FAV_CAT = 'Favoriten';
/** Start: nur Ausschnitte – Weiterschauen, Lieblingssender, Zuletzt gesehen, ein paar Empfehlungen. */
function renderHome() {
  $('#homeTop').innerHTML = continueRail() + channelRail('Lieblingssender', favList(), FAV_CAT);
  RIMG.upgrade();
  if (VP.needNext().length && !nextBusy) setTimeout(fillNext, 300);
  EPG.scan();
  if (!heroItems.length) renderHero();
}
/** Live-TV: alle Sender, „Favoriten“ ist der erste Chip. */
function renderLive() {
  const g = groups(), favs = favList();
  if (state.cat === FAV_CAT ? !favs.length : state.cat !== 'Alle' && !g.has(state.cat)) state.cat = 'Alle';
  const names = [...(favs.length ? [FAV_CAT] : []), 'Alle', ...g.keys()];
  $('#chips').innerHTML = names.map(n => `<button class="chip focusable ${state.cat === n ? 'active' : ''}" data-cat="${esc(n)}">${n === FAV_CAT ? '★ ' : ''}${esc(n)}</button>`).join('');
  const vis = visibleChannels().length;
  $('#liveCount').textContent = state.channels.length ? vis + ' Sender' + (vis !== state.channels.length ? ` (${state.channels.length - vis} ausgeblendet)` : '') : '';
  let rows = '';
  if (state.cat === 'Alle') {
    let n = 0;
    for (const [name, list] of g) { if (n++ >= ROWS_MAX) break; rows += channelRail(name, list, name); }
    if (g.size > ROWS_MAX) rows += `<p class="empty">Weitere ${g.size - ROWS_MAX} Kategorien oben in der Leiste.</p>`;
  } else {
    const list = state.cat === FAV_CAT ? favs : g.get(state.cat) || [];
    rows = `<div class="grid">${list.slice(0, GRID_MAX).map(tileHTML).join('')}</div>` +
      (list.length > GRID_MAX ? `<p class="empty">Weitere ${list.length - GRID_MAX} Sender über die Suche.</p>` : '');
  }
  $('#liveRows').innerHTML = rows || `<p class="empty">Noch keine Sender. Unter „Einstellungen“ eine M3U-Playlist oder einen Xtream-Zugang hinzufügen.</p>`;
  EPG.scan();
}

/* ---------- Empfehlungen: nur Titel, die dein Anbieter hat ---------- */
/** 'all' = ohne Xtream nicht prüfbar, 'filter' = Katalog da, 'wait' = lädt noch, 'none' = Katalog nicht verfügbar */
function availMode(type) {
  if (!XS.accounts().length) return 'all';
  const S = CAT[type === 'movie' ? 'vod' : 'series'];
  if (S.status === 'ready') return 'filter';
  return S.status === 'error' || S.status === 'none' ? 'none' : 'wait';
}
function availList(id, type) {
  const mode = availMode(type), raw = TM.list(id);
  if (mode === 'none') return [];
  if (mode === 'all') return raw;
  if (mode === 'wait') return null;
  return raw.filter(p => XS.has(p));
}
function recRowHTML(t, moreView, used) {
  const raw = TM.list(t.id);
  if (!raw.length && (TM.loading.has(t.id) || !TM.cache[t.id])) return t.genre ? '' : railHTML(t.label, skeletons(8));
  let list = availList(t.id, t.type);
  if (!list) return t.genre ? '' : railHTML(t.label, skeletons(8));
  // nichts zeigen, was weiter oben schon steht → mehr Abwechslung (Top 10 bleibt vollständig)
  if (used && !t.rank) list = list.filter(p => !used.has(p.type + ':' + p.id));
  // pro Tag + App-Start neu mischen, oft Gezeigtes nach hinten
  list = t.rank ? list.slice(0, 10) : DISC.order(t, list).slice(0, RAIL_MAX);
  if ((t.genre || t.seed) && list.length < 4) return '';
  if (used) for (const p of list) used.add(p.type + ':' + p.id);
  const items = list.map(p => showTileHTML(p, t.rank ? raw.indexOf(p) + 1 : 0));
  if (!items.length) return '';
  const more = moreView ? `<div class="tile show poster more focusable" tabindex="0" data-view="${moreView}"><div class="art"><span>Alle ${moreView === 'movies' ? 'Filme' : 'Serien'} →</span></div><div class="caption">&nbsp;</div></div>` : '';
  return railHTML(t.label, items.join('') + more).replace('<section>', `<section data-rec="${t.id}">`);
}
/* ---------- Watchlist (Serien-Watchlist-Konto): am Schauen zuerst, dann geplant ---------- */
function wlPicks(type) {
  if (!WL.connected) return [];
  const rank = { watching: 0, planned: 1 };
  const own = state.settings.wlOrder || [], pos = new Map(own.map((k, i) => [k, i]));
  const list = (WL.s.items || []).filter(o => o.status in rank && (o.media_type === 'tv' || o.media_type === 'movie') && (!type || o.media_type === type))
    .sort((a, b) => rank[a.status] - rank[b.status]
      || (a.status === 'watching' ? String(b.updated_at || '').localeCompare(String(a.updated_at || '')) : (Number(a.position) || 0) - (Number(b.position) || 0)));
  // eigene Reihenfolge (verschoben mit OK gedrückt halten); neue Titel hinten
  const ix = o => { const k = o.media_type + ':' + o.tmdb_id; return pos.has(k) ? pos.get(k) : own.length + list.indexOf(o); };
  if (own.length) list.sort((a, b) => ix(a) - ix(b));
  return list.map(o => ({
      type: o.media_type, id: o.tmdb_id, title: o.title || '', orig: '', backdrop: o.backdrop_path || null, poster: o.poster_path || null,
      overview: '', year: String((o.meta && o.meta.year) || ''), vote: 0, reason: o.status === 'watching' ? 'Am Schauen' : 'Auf der Watchlist'
    }));
}
function wlRowHTML(type) {
  const all = wlPicks(type);
  if (!all.length) return '';
  const list = all.filter(p => { const m = availMode(p.type); return m === 'all' || (m === 'filter' && XS.has(p)); });
  if (!list.length) return all.some(p => availMode(p.type) === 'wait') ? railHTML('Meine Watchlist', skeletons(8)) : '';
  return railHTML('Meine Watchlist', list.map(p => showTileHTML(p)).join('')).replace('<section>', `<section class="wl-row" data-wltype="${type || ''}">`);
}
/* ---------- Watchlist sortieren: OK halten → ◀▶ verschieben → OK speichern ---------- */
const WLM = { on: false, el: null };
function startMove(el) {
  WLM.on = true; WLM.el = el;
  el.classList.add('moving');
  el.closest('.wl-row').classList.add('sorting');
  toast('◀ ▶ verschieben · OK speichern');
}
function moveStep(dir) {
  const el = WLM.el, sib = dir < 0 ? el.previousElementSibling : el.nextElementSibling;
  if (!sib || !sib.dataset.show) return;
  if (dir < 0) sib.before(el); else sib.after(el);
  el.focus({ preventScroll: true });
  scrollInRow(el);
}
function endMove() {
  if (!WLM.on) return;
  const el = WLM.el, row = el.closest('.wl-row'), key = el.dataset.show;
  WLM.on = false; WLM.el = null;
  const sub = [...row.querySelectorAll('[data-show]')].map(t => t.dataset.show), set = new Set(sub);
  let j = 0;
  const merged = wlPicks().map(p => p.type + ':' + p.id).map(k => set.has(k) ? sub[j++] : k);
  state.settings.wlOrder = merged; persist();
  renderRecs();
  const t = visibleOf(`.wl-row [data-show="${CSS.escape(key)}"]`);
  if (t) t.focus({ preventScroll: true });
  toast('Reihenfolge gespeichert');
  // geplante Titel auch im Watchlist-Konto umsortieren (wie in der Watchlist-App)
  const planned = merged.map(k => (WL.s.items || []).find(o => o.media_type + ':' + o.tmdb_id === k)).filter(o => o && o.status === 'planned');
  const changes = planned.map((o, i) => ({ type: o.media_type, id: o.tmdb_id, position: i + 1 })).filter((x, i) => Number(planned[i].position) !== x.position);
  WL.setPositions(changes).catch(e => toast(e.message));
}
function renderRecs() {
  keepFocus(() => {
    if (!TM.key()) {
      const setup = `<div class="pad"><div class="group"><div class="row-item"><div class="meta"><b>Empfehlungen einrichten</b>
        <small>Melde dich mit deinem Serien-Watchlist-Konto an oder hinterlege einen TMDB-Schlüssel.</small></div>
        <div class="actions"><button class="btn primary small focusable" data-view="settings">Zu den Einstellungen</button></div></div></div></div>`;
      $('#homeRecs').innerHTML = '';
      $('#serRecs').innerHTML = setup; $('#movRecs').innerHTML = setup;
      return;
    }
    const tabs = TM.tabs(), by = id => tabs.find(t => t.id === id);
    // Startseite: Persönliches zuerst, dann Neues beim Anbieter, Trends und eine wechselnde Genre-Reihe
    const hUsed = new Set(), row = (t, more) => t ? recRowHTML(t, more ? (t.type === 'movie' ? 'movies' : 'series') : null, hUsed) : '';
    const gTv = DISC.genreOfDay('tv', tabs), gMov = DISC.genreOfDay('movie', tabs);
    const gLbl = (t, w) => t && Object.assign({}, t, { label: /serie|film|anime|doku/i.test(t.label) ? 'Heute: ' + t.label : `${w}-Tipp: ${t.label}` });
    $('#homeRecs').innerHTML = wlRowHTML() + row(by('forYou'), true) + row(by('because')) + DISC.newRowHTML('series')
      + row(by('mForYou'), true) + row(by('mBecause')) + DISC.newRowHTML('vod')
      + row(by('top'), true) + row(by('mTop'), true)
      + row(gLbl(gTv, 'Serien')) + row(gLbl(gMov, 'Film'));
    const view = type => {
      const used = new Set(), own = tabs.filter(t => (t.type === 'movie') === (type === 'movie'));
      const top = own.filter(t => !t.genre).map(t => recRowHTML(t, null, used)).join('');
      const gen = own.filter(t => t.genre).map(t => recRowHTML(t, null, used)).join('');
      return wlRowHTML(type) + top + (gen ? `<div class="section-label cat-label">Nach Genre</div>` + gen : '');
    };
    $('#serRecs').innerHTML = view('tv');
    $('#movRecs').innerHTML = view('movie');
  });
  markRecs();
}
/** Vorne sichtbare Empfehlungen der aktuellen Ansicht zählen (für die Abnutzung). */
function markRecs() {
  const box = { home: '#homeRecs', series: '#serRecs', movies: '#movRecs' }[state.view];
  if (box) DISC.mark($(box));
}

/* ---------- Suche: eine Stelle für Sender, Serien und Filme ---------- */
const SEARCH_MAX = 30;
function catalogHits(kind, q) {
  const S = CAT[kind];
  if (S.status !== 'ready' || !q) return [];
  const H = new Set(state.settings[S.hide] || []), out = [];
  for (let i = 0; i < S.items.length; i++) {
    const it = S.items[i].it;
    if (!it.n.includes(q) || (H.size && H.has(it.cat))) continue;
    out.push([i, it.n.startsWith(q) ? 0 : 1, it.n.length]);
  }
  return out.sort((a, b) => a[1] - b[1] || a[2] - b[2]).slice(0, SEARCH_MAX).map(x => x[0]);
}
function catalogRail(kind, q) {
  const S = CAT[kind];
  if (S.status === 'loading' || S.status === 'idle') return railHTML(S.word, `<div class="tile poster skeleton"><div class="art"></div><div class="caption">&nbsp;</div></div>`.repeat(4));
  const hits = catalogHits(kind, q);
  return hits.length ? railHTML(S.word, hits.map(i => serTileHTML(kind, S.items[i], i)).join(''), hits.length >= SEARCH_MAX ? SEARCH_MAX + '+' : hits.length) : '';
}
function renderSearch() {
  const raw = $('#q').value.trim(), q = raw.toLowerCase();
  if (!q) {
    $('#searchInfo').textContent = '';
    $('#searchGrid').innerHTML = `<p class="empty">Mit der Tastatur links lostippen – Sender, Serien und Filme erscheinen sofort.</p>`;
    $('#searchShows').innerHTML = '';
    return;
  }
  const res = visibleChannels().filter(c => (c.name + ' ' + c.group).toLowerCase().includes(q));
  let html = res.length ? railHTML('Sender', res.slice(0, SEARCH_MAX).map(tileHTML).join(''), res.length) : '';
  const xt = XS.accounts().length > 0;
  if (xt) { const n = XS.norm(raw); html += catalogRail('series', n) + catalogRail('vod', n); }
  $('#searchInfo').textContent = '';
  keepFocus(() => {
    $('#searchGrid').innerHTML = html || (xt || !TM.key() ? `<p class="empty">Nichts gefunden zu „${esc(raw)}“.</p>` : '');
    if (xt) $('#searchShows').innerHTML = '';
  });
  EPG.scan();
}
let searchTimer = null;
/** Ohne Xtream-Zugang: TMDB-Treffer als Ersatz. */
function searchShows() {
  clearTimeout(searchTimer);
  const q = $('#q').value.trim();
  if (q.length < 2 || !TM.key() || XS.accounts().length) { if (!XS.accounts().length) $('#searchShows').innerHTML = ''; return; }
  searchTimer = setTimeout(async () => {
    try {
      const res = await TM.search(q);
      if ($('#q').value.trim() !== q) return;
      keepFocus(() => { $('#searchShows').innerHTML = res.length ? railHTML('Serien & Filme', res.slice(0, 20).map(p => showTileHTML(p)).join(''), res.length) : ''; });
    } catch (e) { $('#searchShows').innerHTML = ''; }
  }, 450);
}
function srcName(id) {
  if (id === 'manual') return 'Manuell';
  if (id === 'demo') return 'Demo';
  return (state.sources.find(s => s.id === id) || {}).name || 'Quelle';
}
function renderManage() {
  const q = $('#mq').value.trim().toLowerCase();
  const list = q ? state.channels.filter(c => (c.name + ' ' + c.group).toLowerCase().includes(q)) : state.channels;
  $('#count').textContent = state.channels.length;
  $('#manageList').innerHTML = list.length ? list.slice(0, LIST_MAX).map(c => `
    <div class="row-item">
      <div class="meta"><b>${esc(c.name)}</b><small>${esc(c.group)} · ${esc(srcName(c.src))}</small></div>
      <div class="actions">
        <button class="mini focusable" data-act="fav" data-id="${esc(c.id)}">${isFav(c.id) ? '★' : '☆'}</button>
        ${c.src === 'manual' ? `<button class="mini focusable" data-act="edit" data-id="${esc(c.id)}">Bearbeiten</button>` : ''}
        <button class="mini focusable" data-act="del" data-id="${esc(c.id)}">Löschen</button>
      </div>
    </div>`).join('') + (list.length > LIST_MAX ? `<div class="row-item"><small class="hint">${list.length - LIST_MAX} weitere – Filter nutzen.</small></div>` : '')
    : `<div class="row-item"><span class="hint">Keine Kanäle.</span></div>`;
}
function renderSettings() {
  const s = state.settings;
  $('#swAuto').classList.toggle('on', !!s.autoRefresh);
  $('#swLite').classList.toggle('on', !!s.lite);
  $('#swNative').classList.toggle('on', s.nativeVod !== false);
  $('#swTrAuto').classList.toggle('on', s.trailerAuto !== false);
  $('#swTrSound').classList.toggle('on', !!s.trailerSound);
  $$('#trRow, #swTrSound').forEach(x => x.classList.toggle('hidden', s.trailerAuto === false));
  $$('#trSeg [data-trd]').forEach(b => b.classList.toggle('sel', Number(b.dataset.trd) === (Number(s.trailerDelay) || 3)));
  $('#swNative').classList.toggle('hidden', !(bridge && typeof bridge.nvPlay === 'function'));
  const liveNat = !!(bridge && typeof bridge.nvPlayLive === 'function');
  $('#swNativeLive').classList.toggle('on', s.nativeLive !== false);
  $('#swNativeLive').classList.toggle('hidden', !liveNat);
  $$('#bufSeg [data-buf]').forEach(b => b.classList.toggle('sel', Number(b.dataset.buf) === liveBuf()));
  $('#addSrcBody').classList.toggle('hidden', !addSrcOpen && state.sources.length > 0);
  $('#addSrcChev').textContent = addSrcOpen || !state.sources.length ? '⌄' : '›';
  $$('#saverSeg [data-saver]').forEach(b => b.classList.toggle('sel', Number(b.dataset.saver) === Number(s.saver)));
  $('#swVpnAuto').classList.toggle('on', !!s.vpnAuto);
  $('#swVpnReq').classList.toggle('on', !!s.vpnReq);
  $('#sourceList').innerHTML = state.sources.length ? state.sources.map(x => `
    <div class="row-item">
      <div class="meta">
        <b>${esc(x.name)}</b>
        <small>${x.type === 'm3u' ? 'M3U-Link' : 'Xtream Codes · ' + (x.format === 'ts' ? 'MPEG-TS' : 'HLS')} · ${x.count || 0} Kanäle${x.updated ? ' · ' + new Date(x.updated).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : ''}</small>
        ${x.info ? `<small>${esc(x.info)}</small>` : ''}
        ${x.loading ? `<small>Lädt …</small>` : x.error ? `<small class="err">Fehler: ${esc(x.error)}</small>` : ''}
      </div>
      <div class="actions">
        ${x.type === 'xtream' ? `<button class="mini focusable" data-src-act="fmt" data-id="${esc(x.id)}">Format: ${x.format === 'ts' ? 'MPEG-TS' : 'HLS'}</button>` : ''}
        <button class="mini focusable" data-src-act="refresh" data-id="${esc(x.id)}">Aktualisieren</button>
        <button class="mini focusable" data-src-act="del" data-id="${esc(x.id)}">Entfernen</button>
      </div>
    </div>`).join('') : `<div class="row-item"><span class="hint">Noch keine Quelle – unten „Quelle hinzufügen“ öffnen.</span></div>`;
  renderWlGroup();
  renderVpn();
  renderUpdate();
  const nl = (s.hideLive || []).length, ns = (s.hideSeries || []).length, nv = (s.hideVod || []).length;
  $('#catOpenSub').textContent = nl || ns || nv ? `Live-TV: ${nl} · Serien: ${ns} · Filme: ${nv} ausgeblendet` : 'Alle Kategorien sichtbar';
  const wk = ST.sum(ST.day(Date.now() - 6 * 864e5), ST.day());
  $('#statsOpenSub').textContent = `${fmtDur(Object.values(wk.t).reduce((a, b) => a + b, 0))} in den letzten 7 Tagen`;
  const hl = HB.locked();
  $('#heroUnlock').classList.toggle('hidden', !hl);
  $('#heroSetOpen').classList.toggle('hidden', hl);
  $('#heroSetSub').textContent = hl ? 'Zentral gesperrt – gilt auf allen Geräten' : 'Quelle, Anzahl, Wechsel, Höhe, sichtbare Elemente';
  $('#manageOpenSub').textContent = `${state.channels.length} Kanäle · ${state.favs.length} Favoriten`;
  if (typeof COL !== 'undefined') COL.renderSettings();
}
function renderWlGroup() {
  const own = (state.settings.tmdbKey || '').trim();
  let html = '';
  if (typeof PROF !== 'undefined' && PROF.side()) {
    const n = (WL.s.items || []).length;
    html += `<div class="row-item"><div class="meta"><b>Eigene Merkliste (Profil ${esc((PROF.current() || {}).name || '')})</b>
      <small>${n} Titel · nur in StreamTV, unabhängig von der Serien-Watchlist · Empfehlungen über TMDB ${WL.s.tmdb || own ? '✓' : '(Schlüssel fehlt – im Hauptprofil Watchlist anmelden)'}</small></div>
      <div class="actions"><button class="mini focusable" id="wlReload">Empfehlungen neu laden</button></div></div>`;
  } else if (WL.connected) {
    const n = (WL.s.items || []).length;
    html += `<div class="row-item"><div class="meta"><b>Serien-Watchlist: ${esc(WL.s.email || 'angemeldet')}</b>
      <small>${n} Titel auf der Watchlist · TMDB-Schlüssel ${WL.s.tmdb ? '✓' : 'fehlt im Konto'} · Sync ${SYNC.meta().pulledAt ? 'zuletzt ' + new Date(SYNC.meta().pulledAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : 'ausstehend'}</small></div>
      <div class="actions"><button class="mini focusable" id="wlReload">Empfehlungen neu laden</button><button class="mini focusable" id="wlLogout">Abmelden</button></div></div>`;
  } else {
    html += `<div class="form-grid">
      <input class="focusable field" id="wlMail" type="email" placeholder="E-Mail (Serien-Watchlist)" autocomplete="off" />
      <input class="focusable field" id="wlPass" type="password" placeholder="Passwort" autocomplete="off" />
    </div><div class="form-actions"><button class="btn primary small focusable" id="wlLogin" type="button">Anmelden</button></div>`;
  }
  html += `<div class="form-grid"><input class="focusable field" id="tmdbKey" placeholder="Eigener TMDB-Schlüssel (optional)" value="${esc(own)}" autocomplete="off" /></div>
    <div class="form-actions"><button class="btn small focusable" id="tmdbSave" type="button">Schlüssel speichern</button></div>
    <div class="form-grid"><input class="focusable field" id="omdbKey" placeholder="OMDb-Schlüssel für IMDb, Rotten Tomatoes, Metacritic (optional)" value="${esc((state.settings.omdbKey || '').trim())}" autocomplete="off" /></div>
    <div class="form-actions"><button class="btn small focusable" id="omdbSave" type="button">OMDb-Schlüssel speichern</button></div>`;
  const nHide = (state.settings.wlHide || []).length;
  html += `<div class="row-item"><div class="meta"><b>Vorschläge auffrischen</b>
    <small>${nHide ? nHide + ' Titel mit „Kein Interesse“ ausgeblendet · ' : ''}Oft gezeigte, nie geöffnete Titel rutschen automatisch nach hinten</small></div>
    <div class="actions"><button class="mini focusable" id="discReset">Alles wieder zeigen</button></div></div>`;
  const active = document.activeElement && document.activeElement.closest && document.activeElement.closest('#wlGroup');
  if (active && document.activeElement.tagName === 'INPUT') return; // Eingabe nicht unterbrechen
  $('#wlGroup').innerHTML = html;
}
/* Große Ansichten (Live-TV, Suche, Kanäle verwalten) nur zeichnen, wenn sie sichtbar sind –
   sonst merken und beim Öffnen nachholen. Spart bei jedem Favoriten, Sync usw. hunderte Kacheln. */
const LAZY = { live: () => renderLive(), search: () => renderSearch(), manage: () => renderManage() };
const lazyDirty = new Set();
function renderLazy() { for (const v in LAZY) { if (state.view === v) { lazyDirty.delete(v); LAZY[v](); } else lazyDirty.add(v); } }
function renderAll() { renderHome(); renderLazy(); renderSettings(); renderRecs(); }
function focusSel(a) {
  const d = a && a.dataset;
  if (!d) return null;
  for (const k of ['card', 'show', 'cat', 'resume', 'ev', 'spc', 'ser', 'view']) if (d[k]) return `[data-${k}="${CSS.escape(d[k])}"]`;
  return null;
}
const visibleOf = sel => [...document.querySelectorAll(sel)].find(e => e.getClientRects().length);
function keepFocus(fn) {
  const sel = focusSel(document.activeElement);
  fn();
  if (sel && (!document.activeElement || document.activeElement === document.body)) {
    const el = visibleOf(sel);
    if (el) el.focus({ preventScroll: true });
  }
}
function refresh() { persist(); keepFocus(() => { renderHome(); renderLazy(); renderSettings(); }); }
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('off');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('off'), 3500);
}

/* ================= Billboard: Hintergrund & Einblendung (Steuerung in hero.js) ================= */
let heroLayer = 0, heroShown = '', heroAnimKey = '';
/** Hintergrund weich überblenden (zwei Ebenen, Ken-Burns-Zoom). */
function heroBackdrop(url) {
  if (url === heroShown) return;
  heroShown = url;
  const layers = [$('#heroBg'), $('#heroBg2')];
  if (!url) { layers.forEach(l => l.classList.remove('show')); return; }
  const img = new Image();
  img.onload = () => {
    if (heroShown !== url) return;
    heroLayer = 1 - heroLayer;
    const on = layers[heroLayer], off = layers[1 - heroLayer];
    on.style.backgroundImage = `url("${url}")`;
    on.classList.remove('show'); void on.offsetWidth;
    on.classList.add('show'); off.classList.remove('show');
  };
  img.src = url;
}
function heroEnter(key) {
  if (key === heroAnimKey) return;
  heroAnimKey = key;
  const box = $('#heroContent');
  box.classList.remove('enter'); void box.offsetWidth; box.classList.add('enter');
}

/* ================= Neue Folgen (Watchlist + TMDB) ================= */
// Etikett auf Serien, die du schaust/gesehen hast, wenn in den letzten 30 Tagen eine Folge erschienen ist,
// die laut Watchlist noch nicht gesehen ist. Grundlage: zuletzt ausgestrahlte Folge bei TMDB.
const NEWEP = { at: 0, busy: false, DAYS: 30 };
function newEpInfo(o, d) {
  const last = d && d.last_episode_to_air, prog = o && o.progress;
  if (!last || !last.air_date || !prog) return null;
  const age = (Date.now() - Date.parse(last.air_date)) / 864e5;
  if (!(age <= NEWEP.DAYS)) return null;
  const ls = Number(last.season_number), le = Number(last.episode_number);
  if (!(ls > 0)) return null;
  const seasons = Object.keys(prog).filter(k => Array.isArray(prog[k]) && prog[k].length).map(Number);
  if (!seasons.length) return null;
  const maxS = Math.max(...seasons);
  if (ls > maxS) return { label: 'Neue Staffel', s: ls, e: le };
  if (ls < maxS) return null;
  const seen = prog[String(ls)];
  if (seen.includes(le)) return null;
  const n = le - Math.max(...seen);
  return n > 0 ? { label: n > 1 ? `${n} neue Folgen` : 'Neue Folge', s: ls, e: le } : null;
}
function newEpOf(p) {
  if (!p || p.type !== 'tv' || !WL.connected) return null;
  const o = WL.item('tv', p.id);
  if (!o || (o.status !== 'watching' && o.status !== 'done')) return null;
  return newEpInfo(o, TM.details_['tv:' + p.id]);
}
async function scanNewEps(force) {
  if (NEWEP.busy || !WL.connected || !TM.key()) return;
  if (!force && NEWEP.at && Date.now() - NEWEP.at < 3 * 3600e3) return;
  NEWEP.busy = true;
  const fresh = !!NEWEP.at;   // bei späteren Läufen Details neu holen (neue Folgen erkennen)
  try {
    const items = (WL.s.items || []).filter(o => o.media_type === 'tv' && (o.status === 'watching' || o.status === 'done')
      && o.progress && Object.values(o.progress).some(l => Array.isArray(l) && l.length));
    for (let i = 0; i < items.length; i += 4) {
      await Promise.all(items.slice(i, i + 4).map(o => {
        if (fresh) delete TM.details_['tv:' + o.tmdb_id];
        return TM.details('tv', o.tmdb_id).catch(() => {});
      }));
    }
    NEWEP.at = Date.now();
    renderRecsSoon();
  } finally { NEWEP.busy = false; }
}
setInterval(() => scanNewEps(false), 3600e3);

/* ================= Fokus-Vorschau (Netflix-Stil) ================= */
// Steht der Fokus (Fernbedienung/Tastatur) auf einer Kachel in einer Reihe, zeigt der obere Bereich
// Bild, Logo und Beschreibung dieses Titels; die fokussierte Reihe rutscht direkt darunter.
const PVP = {};   // "tv:123" -> Titel der gezeigten Poster-Kacheln
const PV = { on: false, kbd: false, key: '', t: null, layer: 0, bg: '', line: 0 };
const PV_VIEWS = new Set(['home', 'series', 'movies']);
function pvEligible(el) {
  return !!(el && el.classList && PV.kbd && !document.documentElement.classList.contains('touch') && PV_VIEWS.has(state.view)
    && el.classList.contains('tile') && !el.classList.contains('skeleton') && el.closest('.rail') && !el.closest('.no-pv') && el.closest('.view.active')
    && !sheetOpen && !playerOpen);
}
function pvOff() {
  if (!PV.on) return;
  PV.on = false; PV.key = ''; clearTimeout(PV.t);
  TR.pvStop();
  document.documentElement.classList.remove('pv');
  for (const x of document.querySelectorAll('.pv-above')) x.classList.remove('pv-above');
  for (const v of document.querySelectorAll('.view')) v.style.removeProperty('--pv-pad');
}
function pvSet(el) {
  if (!pvEligible(el)) return pvOff();
  if (!PV.on) { PV.on = true; document.documentElement.classList.add('pv'); }
  const sec = el.closest('section'), view = sec.closest('.view');
  for (const x of view.querySelectorAll('section, .hero, .pad, .cat-label, .chips')) {
    const above = x !== sec && !x.contains(sec) && !!(sec.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING);
    x.classList.toggle('pv-above', above);
  }
  // Reihe so tief wie möglich, darüber bleibt Platz für die Infos
  const hdr = $('header').offsetHeight, h = sec.offsetHeight, vh = window.innerHeight;
  PV.line = Math.round(Math.max(hdr + 150, Math.min(vh * 0.62, vh - h - 6)));
  document.documentElement.style.setProperty('--pv-line', PV.line + 'px');
  // Obere Reihen lassen sich sonst nicht bis zur Linie schieben → Infos lägen über Titel und Kacheln.
  // Darum oben genau so viel Platz einfügen, dass jede Reihe unter die Vorschau passt.
  const pad = parseFloat(view.style.getPropertyValue('--pv-pad')) || 0;
  const top = window.scrollY + sec.getBoundingClientRect().top - pad;
  const need = Math.max(0, Math.ceil(PV.line - top));
  if (need !== pad) {
    for (const v of document.querySelectorAll('.view')) if (v !== view) v.style.removeProperty('--pv-pad');
    view.style.setProperty('--pv-pad', need + 'px');
    // Seite um denselben Betrag mitschieben, damit nichts springt
    if (need - pad) window.scrollTo({ top: window.scrollY + need - pad, behavior: 'instant' });
  }
  pvInfo(el);
}
function pvData(el) {
  const d = el.dataset;
  if (d.coll && typeof COL !== 'undefined') return COL.pv(d.coll);
  if (d.show) {
    const p = PVP[d.show] || TM.find(d.show);
    if (!p) return null;
    const dt = TM.details_[d.show], ne = newEpOf(p);
    const seasons = dt && dt.number_of_seasons ? `${dt.number_of_seasons} Staffel${dt.number_of_seasons > 1 ? 'n' : ''}` : null;
    return { key: d.show, tm: d.show, title: p.title, logo: dt && TM.pickLogo(dt),
      meta: [TM.info(p), seasons, dt ? TM.genres(dt).slice(0, 2).join(', ') : null].filter(Boolean).join(' · '),
      ov: p.overview || (dt && dt.overview) || '', extra: ne ? `${ne.label} · S${ne.s} E${ne.e}` : '',
      bg: (dt && dt.backdrop_path) || p.backdrop ? `${TM.IMG}w1280${(dt && dt.backdrop_path) || p.backdrop}` : '' };
  }
  if (d.resume) {
    const v = VP.entry(d.resume), m = v && v.m;
    if (!m) return null;
    const dt = m.tmdb ? TM.details_[m.tmdb] : null;
    const left = v.dur && v.pos ? Math.max(1, Math.round((v.dur - v.pos) / 60)) : 0;
    return { key: 'r:' + d.resume, tm: m.tmdb || '', title: m.show, logo: dt && TM.pickLogo(dt),
      meta: dt ? [m.tmdb.startsWith('movie') ? 'Film' : 'Serie', String(dt.first_air_date || dt.release_date || '').slice(0, 4) || null, TM.genres(dt).slice(0, 2).join(', ') || null].filter(Boolean).join(' · ') : '',
      extra: [m.movie ? 'Weiterschauen' : `S${m.season} E${m.num}${m.title ? ' · ' + m.title : ''}`, left ? `noch ${left} Min.` : ''].filter(Boolean).join(' · '),
      ov: (dt && dt.overview) || '', bg: dt && dt.backdrop_path ? `${TM.IMG}w1280${dt.backdrop_path}` : (m.img || '') };
  }
  if (d.card) {
    const c = state.channels.find(x => x.id === d.card);
    if (!c) return null;
    const n = EPG.now(c.id);
    return { key: 'c:' + c.id, title: c.name, chLogo: c.logo || '', meta: ['Live-TV', c.group].filter(Boolean).join(' · '),
      extra: n && n.cur ? `Jetzt: ${n.cur.t}` : '',
      ov: [n && n.cur ? `${hhmm(n.cur.s)}–${hhmm(n.cur.e)}` : '', n && n.next ? `Danach ${hhmm(n.next.s)}: ${n.next.t}` : ''].filter(Boolean).join(' · '), bg: '' };
  }
  const cap = el.querySelector('.caption'), sub = el.querySelector('.sub'), t = el.querySelector('.art span, .t');
  const title = ((cap && cap.textContent.trim()) || (t && t.textContent.trim()) || '').replace(/^ $/, '');
  return { key: 'x:' + title, title, meta: sub ? sub.textContent.trim() : '', ov: '', bg: '' };
}
function pvInfo(el) {
  const x = pvData(el), box = $('#pvInfo');
  if (!x) { box.innerHTML = ''; pvBg(''); return; }
  const same = x.key === PV.key;
  PV.key = x.key;
  box.innerHTML = `${x.logo ? `<img class="pv-logo" src="${TM.IMG}w500${x.logo}" alt="">`
      : x.chLogo ? `<img class="pv-ch" src="${esc(x.chLogo)}" alt="" onerror="this.remove()"><h2>${esc(x.title)}</h2>` : `<h2>${esc(x.title)}</h2>`}
    ${x.extra ? `<div class="pv-extra">${esc(x.extra)}</div>` : ''}
    ${x.meta ? `<div class="pv-meta">${esc(x.meta)}</div>` : ''}
    ${x.ov ? `<p class="pv-ov">${esc(x.ov)}</p>` : ''}`;
  if (!same) { box.classList.remove('enter'); void box.offsetWidth; box.classList.add('enter'); }
  if (same) return;
  TR.pv(x);   // Trailer im großen Bild, wenn man länger auf dem Titel bleibt
  // Bild und Details erst nach kurzem Verweilen (beim schnellen Durchblättern nichts nachladen)
  clearTimeout(PV.t);
  PV.t = setTimeout(() => {
    if (PV.key !== x.key) return;
    pvBg(x.bg);
    if (x.tm && !TM.details_[x.tm] && TM.key()) {
      const [type, id] = x.tm.split(':');
      TM.details(type, Number(id)).then(() => { const f = document.activeElement; if (PV.on && PV.key === x.key && f) { PV.key = ''; pvInfo(f); } }).catch(() => {});
    }
  }, 280);
}
function pvBg(url) {
  if (url === PV.bg) return;
  PV.bg = url;
  const layers = [$('#pvBg1'), $('#pvBg2')];
  if (!url) { layers.forEach(l => l.classList.remove('show')); return; }
  const img = new Image();
  img.onload = () => {
    if (PV.bg !== url) return;
    PV.layer = 1 - PV.layer;
    const on = layers[PV.layer], off = layers[1 - PV.layer];
    on.style.backgroundImage = `url("${url}")`;
    on.classList.add('show'); off.classList.remove('show');
  };
  img.src = url;
}
document.addEventListener('keydown', e => { if (e.key && e.key.startsWith('Arrow')) PV.kbd = true; }, true);
document.addEventListener('pointerdown', () => { PV.kbd = false; pvOff(); }, true);
document.addEventListener('focusin', e => pvSet(e.target));

/* ================= Entdecken laden ================= */
async function loadDiscover(force) {
  try {
    if (WL.connected) {
      await WL.refreshItems(force).catch(() => {});
      WL.flush().then(n => { if (n) toast(`Watchlist: ${n} gesehene Folge${n > 1 ? 'n' : ''} nachgetragen`); }).catch(() => {});
      if (!TM.key()) await WL.tmdbKey().catch(() => {});
    }
  } catch (e) {}
  if (!TM.key()) { renderRecs(); renderHero(); return; }
  if (typeof COL !== 'undefined') COL.ensure();
  renderRecs();
  scanNewEps(force);
  const tabs = TM.tabs();
  await Promise.all(tabs.filter(t => !t.genre).map(t => TM.ensure(t, force).catch(() => {}).then(() => {
    renderRecsSoon();
    if (t.id === 'top' || t.id === 'mTop') setupHero();
  })));
  // Genre-Reihen in kleinen Paketen (schont Fernseher und TMDB)
  const gen = tabs.filter(t => t.genre);
  for (let i = 0; i < gen.length; i += 4) {
    await Promise.all(gen.slice(i, i + 4).map(t => TM.ensure(t, force).catch(() => {})));
    renderRecsSoon();
  }
}
let recsTimer = null;
function renderRecsSoon() { clearTimeout(recsTimer); recsTimer = setTimeout(renderRecs, 250); }

/* ================= Detailansicht (Serie) ================= */
async function openSheet(key) {
  const p = TM.find(key);
  if (!p) return;
  DISC.open(key);
  if (!sheetOpen) { lastFocus = document.activeElement; sheetOpen = true; pushOverlay('sheet'); $('#sheet').classList.add('open'); sheetAnim(); }
  renderSheet(p, TM.details_[key]);
  if (!TM.details_[key]) {
    try { const d = await TM.details(p.type, p.id); if (sheetOpen && !ip) renderSheet(p, d); } catch (e) {}
  }
}
/* ---------- Film-Bewertung: eigene Sterne (1–5) + Bewertungen anderer Anbieter ---------- */
const RATE = {
  omdb: {},   // imdb-ID → { at, r: [{ src, v }] } (nur im Speicher, spart Abrufe)
  /** Eigene Sterne: StreamTV-Einstellungen (lokal + Geräte-Sync); sonst die Bewertung aus der Watchlist (1–10 → 1–5). */
  get(p) {
    const k = p.type + ':' + p.id, own = (state.settings.myStars || {})[k];
    if (own >= 1 && own <= 5) return own;
    const o = WL.connected ? WL.item(p.type, p.id) : null, r = o && Number(o.rating);
    return r ? Math.max(1, Math.round(r / 2)) : 0;
  },
  set(p, v) {
    const k = p.type + ':' + p.id, m = Object.assign({}, state.settings.myStars || {});
    if (v) m[k] = v; else delete m[k];
    state.settings.myStars = m; persist();
    // Steht der Film auf der Watchlist, dort mitziehen – so bleibt der Watchlist-Reiter gleich
    if (WL.connected && WL.item(p.type, p.id)) WL.setRating(p.type, p.id, v ? v * 2 : null).then(() => { if (typeof WLV !== 'undefined') WLV.changed(); }).catch(() => {});
  },
  starsHTML(p) {
    const r = this.get(p);
    return `<div class="my-stars" role="group" aria-label="Deine Bewertung"><span class="my-l">Deine Bewertung</span>${[1, 2, 3, 4, 5].map(i =>
      `<button class="star focusable ${r >= i ? 'full' : ''}" id="mystar-${i}" data-mystar="${i}" data-ipk="star${i}" type="button" aria-pressed="${r === i}" aria-label="${i} ${i === 1 ? 'Stern' : 'Sterne'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"/></svg></button>`).join('')}</div>`;
  },
  bind(p, d) {
    const box = $('#sheetInner .my-stars');
    // Fernbedienung: Sterne sind das letzte Bedienelement – dabei die Besetzung darunter mit ins Bild holen
    const sec = $('#sheetInner .dt-sec');
    if (box && sec) box.addEventListener('focusin', () => sheetScrollToEl($('#sheetInner'), sec));
    if (box) box.addEventListener('click', e => {
      const b = e.target.closest('[data-mystar]');
      if (!b) return;
      e.stopPropagation();
      const i = Number(b.dataset.mystar), v = this.get(p) === i ? 0 : i;   // gleichen Stern nochmal = Bewertung löschen
      this.set(p, v);
      box.querySelectorAll('[data-mystar]').forEach(x => { const n = Number(x.dataset.mystar); x.classList.toggle('full', v >= n); x.setAttribute('aria-pressed', String(v === n)); });
      toast(v ? `${v} ${v === 1 ? 'Stern' : 'Sterne'} für „${p.title}“` : 'Bewertung entfernt');
    });
  },
  /** Bewertungs-Plaketten: TMDB immer, IMDb/Rotten Tomatoes/Metacritic über OMDb (mit Schlüssel). */
  extHTML(p, d) {
    const out = [];
    const tm = (d && Number(d.vote_average)) || p.vote || 0;
    const imdb = d && (d.imdb_id || (d.external_ids && d.external_ids.imdb_id));
    const o = imdb && this.omdb[imdb];
    if (o) for (const x of o.r) out.push(`<span class="rt rt-${x.src}"><b>${{ imdb: 'IMDb', rt: 'Rotten Tomatoes', mc: 'Metacritic' }[x.src]}</b>${esc(x.v)}</span>`);
    if (tm > 0) out.push(`<span class="rt rt-tmdb"><b>TMDB</b>${tm.toFixed(1).replace('.', ',')}</span>`);
    if (!out.length) return '';
    return `<div class="rt-row" aria-label="Bewertungen">${out.join('')}</div>`;
  },
  okey() { return (state.settings.omdbKey || '').trim(); },
  /** OMDb nachladen (einmal je Film und Sitzung), danach Kopf neu zeichnen. */
  ensure(p, d) {
    const key = this.okey(), imdb = d && (d.imdb_id || (d.external_ids && d.external_ids.imdb_id));
    if (!key || !imdb || this.omdb[imdb]) return;
    this.omdb[imdb] = { at: Date.now(), r: [] };
    request('GET', `https://www.omdbapi.com/?i=${encodeURIComponent(imdb)}&apikey=${encodeURIComponent(key)}`, { timeout: 10000 }).then(r => {
      const j = JSON.parse(r.text || '{}');
      if (j.Response === 'False') { if (/invalid api key/i.test(j.Error || '')) toast('OMDb-Schlüssel ungültig'); return; }
      const res = [];
      if (j.imdbRating && j.imdbRating !== 'N/A') res.push({ src: 'imdb', v: j.imdbRating.replace('.', ',') });
      for (const x of j.Ratings || []) {
        if (x.Source === 'Rotten Tomatoes') res.push({ src: 'rt', v: x.Value });
        if (x.Source === 'Metacritic') res.push({ src: 'mc', v: x.Value.replace('/100', '') });
      }
      this.omdb[imdb].r = res;
      if (!res.length || !sheetOpen) return;
      if (ip) { if (ip.p === p && ip.status === 'show') renderIptv(); return; }
      if (!$(`#sheetInner [data-iptv="${p.type}:${p.id}"]`)) return;   // inzwischen anderer Titel offen
      const row = $('#sheetInner .rt-row'), html = this.extHTML(p, d);
      if (row) row.outerHTML = html; else { const m = $('#sheetInner .dt-main .meta'); if (m) m.insertAdjacentHTML('afterend', html); }
    }).catch(() => { delete this.omdb[imdb]; });
  }
};
/** Besetzung als runde Porträts (TMDB, nur Darsteller mit Foto). */
function castHTML(d) {
  const c = d && d.cast;
  if (!c || !c.length) return '';
  return `<div class="cast" aria-label="Besetzung">${c.slice(0, 10).map(x => `<span class="cast-p"><span class="ph"><img src="${TM.IMG}w185${esc(x.img)}" alt="" loading="lazy" decoding="async" onerror="this.remove()"></span><b>${esc(x.n)}</b>${x.r ? `<small>${esc(x.r)}</small>` : ''}</span>`).join('')}</div>`;
}
/** „Kein Interesse“: nur für Vorschläge, die weder auf der Watchlist stehen noch schon ausgeblendet sind. */
function nopeBtn(p, onList) {
  const k = p.type + ':' + p.id;
  return onList || (state.settings.wlHide || []).includes(k) ? '' : `<button class="btn focusable" id="shNope" type="button">Kein Interesse</button>`;
}
function renderSheet(p, d) {
  const key = p.type + ':' + p.id;
  const bd = (d && d.backdrop_path) || p.backdrop;
  $('#sheetBd').style.backgroundImage = bd ? `url("${TM.IMG}w1280${bd}")` : 'none';
  const logo = d && TM.pickLogo(d);
  const genres = d ? TM.genres(d).slice(0, 3) : [];
  const seasons = d && d.number_of_seasons ? `${d.number_of_seasons} Staffel${d.number_of_seasons > 1 ? 'n' : ''}`
    : d && d.runtime ? `${Math.floor(d.runtime / 60) ? Math.floor(d.runtime / 60) + ' Std. ' : ''}${d.runtime % 60} Min.` : null;
  // ohne „★ x,x“: die TMDB-Bewertung steht schon als Plakette darunter (RATE.extHTML)
  const meta = [p.type === 'tv' ? 'Serie' : 'Film', p.year || null, seasons, genres.join(', ') || null].filter(Boolean).join(' · ');
  const prov = d ? TM.providersDE(d) : [];
  const onList = WL.connected && WL.keys().has(key);
  const wlo = onList ? WL.item(p.type, p.id) : null;
  const wlLbl = !wlo ? '' : wlo.status === 'watching' ? '✓ Am Schauen' : wlo.status === 'done' ? '✓ Gesehen' : wlo.status === 'dropped' ? '✓ Abgebrochen' : '✓ Auf deiner Watchlist';
  const focusedId = document.activeElement && document.activeElement.id;
  const poster = (d && d.poster_path) || p.poster;
  $('#sheet').classList.add('detail');
  const mv = p.type === 'movie';   // Film: Streaming-Stil wie die Serie beim Anbieter (Kopf mit Hintergrundbild, ohne Plakat)
  $('#sheet').classList.toggle('mv', mv);
  if (d) RATE.ensure(p, d);
  if (mv) {
    $('#sheetInner').innerHTML = `<div class="dt">${bd ? `<div class="ip-bd" style="background-image:url('${TM.IMG}w1280${bd}')"></div>` : ''}<div class="dt-main">
    <div class="ip-head">
      <div class="eyebrow">Film${p.reason ? ' · ' + esc(p.reason) : ''}${wlLbl ? `<span class="wl-tag">${wlLbl}</span>` : ''}</div>
      ${logo ? `<img class="ep-logo" src="${TM.IMG}w500${logo}" alt="${esc(p.title)}">` : `<h1>${esc(p.title)}</h1>`}
      <div class="meta">${esc([p.year || null, seasons, genres.join(', ') || null].filter(Boolean).join(' · '))}</div>
      ${RATE.extHTML(p, d)}
      ${typeof COL !== 'undefined' ? COL.hintHTML(null, p) : ''}
      <p class="ep-ov">${esc((d && d.overview) || p.overview || 'Keine Beschreibung vorhanden.')}</p>
      ${prov.length ? `<div class="prov">${prov.map(n => `<span>${esc(n)}</span>`).join('')}</div>` : ''}
      <div class="btn-row">
        <button class="btn primary focusable" id="shIptv" data-iptv="${key}">${ICO.x('play')}Beim Anbieter ansehen</button>
        ${TR.btnHTML(key, p.title)}
        ${WL.connected ? `<button class="btn focusable ${onList ? 'on' : ''}" id="shAdd">${onList ? ICO.x('check') + 'Watchlist' : ICO.x('plus') + 'Watchlist'}</button>` : ''}
        <button class="btn focusable" id="shLive" data-livesearch="${esc(p.title)}">${ICO.x('search')}Suchen</button>${nopeBtn(p, onList)}
        <button class="btn round focusable" id="shClose" aria-label="Schließen" title="Schließen">${ICO.x('close')}</button>
      </div>
      ${RATE.starsHTML(p)}
    </div>
    ${d && d.cast && d.cast.length ? `<div class="dt-sec"><h3>Besetzung</h3>${castHTML(d)}</div>` : ''}</div></div>`;
    RATE.bind(p, d);
  } else
  $('#sheetInner').innerHTML = `<div class="dt"><div class="dt-poster"><span class="ini">${esc(initials(p.title))}</span>${poster ? `<img src="${TM.IMG}w500${esc(poster)}" alt="" decoding="async" onerror="this.remove()">` : ''}</div><div class="dt-main">
    ${logo ? `<img class="logo-img" src="${TM.IMG}w500${logo}" alt="">` : `<h1>${esc(p.title)}</h1>`}
    ${p.reason || wlLbl ? `<div class="reason">${esc(p.reason && !(wlLbl && wlLbl.includes(p.reason)) ? p.reason : '')}${wlLbl ? `<span class="wl-tag">${wlLbl}</span>` : ''}</div>` : ''}
    <div class="meta">${esc(meta)}</div>
    ${RATE.extHTML(p, d)}
    ${typeof COL !== 'undefined' ? COL.hintHTML(null, p) : ''}
    <p class="ov">${esc((d && d.overview) || p.overview || 'Keine Beschreibung vorhanden.')}</p>
    ${prov.length ? `<div class="prov">${prov.map(n => `<span>${esc(n)}</span>`).join('')}</div>` : ''}
    <div class="btn-row">
      <button class="btn primary focusable" id="shIptv" data-iptv="${key}">${ICO.x('play')}Beim Anbieter ansehen</button>
      ${TR.btnHTML(key, p.title)}
      ${WL.connected ? `<button class="btn focusable ${onList ? 'on' : ''}" id="shAdd">${onList ? ICO.x('check') + 'Watchlist' : ICO.x('plus') + 'Watchlist'}</button>` : ''}
      <button class="btn focusable" id="shLive" data-livesearch="${esc(p.title)}">${ICO.x('search')}Suchen</button>${nopeBtn(p, onList)}
      <button class="btn round focusable" id="shClose" aria-label="Schließen" title="Schließen">${ICO.x('close')}</button>
    </div>
    ${castHTML(d)}${typeof WLV !== 'undefined' ? WLV.panelHTML(p, d) : ''}</div></div>`;
  if (!mv && typeof WLV !== 'undefined') WLV.bind(p, d);
  const nope = $('#shNope');
  if (nope) nope.onclick = () => {
    DISC.hide(key);
    toast(`„${p.title}“ wird nicht mehr vorgeschlagen`);
    closeSheet(); renderRecsSoon();
  };
  const add = $('#shAdd');
  if (add) add.onclick = async () => {
    if (add.dataset.busy) return;
    if (onList && !add.dataset.ask) {   // erst nachfragen, dann entfernen
      add.dataset.ask = '1'; add.textContent = 'Wirklich entfernen? OK';
      setTimeout(() => { if (add.isConnected && add.dataset.ask && !add.dataset.busy) { delete add.dataset.ask; add.innerHTML = ICO.x('check') + 'Watchlist'; } }, 4000);
      return;
    }
    add.dataset.busy = '1'; add.textContent = onList ? 'Entferne …' : 'Speichere …';
    try {
      const det = d || await TM.details(p.type, p.id);
      if (onList) { await WL.remove(p.type, p.id); toast(`„${p.title}“ von der Watchlist entfernt`); }
      else { await WL.addPlanned(p.type, det); toast(`„${p.title}“ steht jetzt auf deiner Watchlist`); }
      if (sheetOpen && !ip) { renderSheet(p, det); const b = $('#shAdd'); if (b) b.focus({ preventScroll: true }); }
      renderRecs();
      if (typeof WLV !== 'undefined') WLV.changed();
    } catch (e) { toast(e.message); delete add.dataset.busy; delete add.dataset.ask; add.innerHTML = ICO.x(onList ? 'check' : 'plus') + 'Watchlist'; }
  };
  $('#shClose').onclick = () => closeSheet();
  const target = (focusedId && $('#' + focusedId)) || $('#sheet .btn:not(:disabled)');
  if (target) target.focus({ preventScroll: true });
  TR.check();
}
function closeSheet(fromPop) {
  if (!sheetOpen) return;
  if (ip) {   // IPTV-Seite liegt noch auf dem Verlauf
    const i = overlays.lastIndexOf('iptv');
    if (i >= 0) overlays.splice(i, 1);
    ip = null; $('#sheet').classList.remove('iptv');
    if (!fromPop) { const j = overlays.lastIndexOf('sheet'); if (j >= 0) overlays.splice(j, 1); skipPops++; history.go(-2); fromPop = true; }
  }
  sheetOpen = false;
  $('#sheet').classList.remove('detail', 'mv');
  if (spSheet) { spSheet = null; $('#sheet').classList.remove('sport'); }
  $('#sheet').classList.remove('open');
  if (!fromPop) popOverlay('sheet');
  if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
}
function liveSearch(title) {
  if (sheetOpen) closeSheet();
  show('search');
  $('#q').value = title;
  renderSearch(); searchShows();
}

/* ================= Serie beim IPTV-Anbieter ================= */
let ip = null;   // { p, d, status, msg, hits, sel, info, season, token }
async function openIptv(key, autoplay) {
  const p = TM.find(key);
  if (!p || !sheetOpen) return;
  const d = TM.details_[key] || null;
  ip = { p, d, status: 'loading', msg: '', hits: [], sel: null, info: null, season: null, token: Date.now(), autoplay: autoplay || null };
  pushOverlay('iptv');
  $('#sheet').classList.add('iptv');
  sheetAnim();
  renderIptv();
  const tok = ip.token;
  try {
    const det = d || await TM.details(p.type, p.id).catch(() => null);
    const hits = await XS.find(p, det);
    if (!ip || ip.token !== tok) return;
    ip.d = det; ip.hits = hits;
    if (!hits.length) { ip.status = 'empty'; renderIptv(); return; }
    const strong = hits.filter(h => h.s >= 90);
    if (hits[0].s >= 90 && strong.length === 1) return selectHit(0);
    ip.status = 'list'; renderIptv();
  } catch (e) {
    if (!ip || ip.token !== tok) return;
    ip.status = 'error'; ip.msg = e.message; renderIptv();
  }
}
async function selectHit(i) {
  const h = ip && ip.hits[i];
  if (!h) return;
  ip.sel = h; ip.status = 'loadingShow'; ip.info = null;
  renderIptv();
  const tok = ip.token;
  try {
    const info = ip.p.type === 'movie' ? await XS.movie(h.acc, h.it) : await XS.info(h.acc, h.it.sid);
    if (!ip || ip.token !== tok || ip.sel !== h) return;
    ip.info = info; ip.status = 'show';
    if (!(ip.p.id > 0) && TM.key()) {
      const tm = await guessTmdb(h.it.name, ip.p.type === 'movie');
      if (!ip || ip.token !== tok || ip.sel !== h) return;
      if (tm) { ip.p.id = Number(tm.split(':')[1]); if (!h.it.tmdb) h.it.tmdb = ip.p.id; }
    }
    ip.season = resumeEp(info) ? resumeEp(info).season : info.seasons[0].num;
    // Fortschritt aus der Watchlist-App (z. B. woanders gesehen) frisch holen
    if (WL.connected) { const cur = ip; WL.refreshItems(false).then(() => { if (ip === cur && ip.status === 'show') renderIptv(); }).catch(() => {}); }
    renderIptv(true);
    if (ip.autoplay) autoPlayIptv();
  } catch (e) {
    if (!ip || ip.token !== tok) return;
    ip.status = 'error'; ip.msg = e.message; renderIptv();
  }
}
/** Zuletzt gesehene, nicht beendete Folge – sonst die nächste danach. */
function resumeEp(info) {
  const all = info.seasons.flatMap(s => s.eps);
  let best = null, idx = -1;
  all.forEach((e, i) => { const v = VP.get(e.id); if (v && (!best || v.at > best.at)) { best = v; idx = i; } });
  let local = idx < 0 ? -1 : VP.done(all[idx].id) ? idx + 1 : idx;
  // Watchlist-Fortschritt (auch woanders gesehen): nach der letzten gesehenen Folge weiter, wenn das weiter ist
  let wl = -1;
  all.forEach((e, i) => { if (wlSeenEp(e)) wl = i + 1; });
  const at = Math.max(local, wl);
  return at >= 0 ? all[at] || null : null;
}
/** Folge laut StreamTV oder Watchlist gesehen? */
const wlSeenEp = e => !!(ip && ip.p && WL.connected && ip.p.id > 0 && WL.seen(ip.p.type, ip.p.id, e.season, e.num));
const epDone = e => VP.done(e.id) || wlSeenEp(e);
const GENERIC_EP = /^(folge|episode|ep\.?)\s*\d+$/i;
/** Folge mit TMDB-Infos anreichern (Standbild, Titel, Beschreibung). */
function epView(e) {
  const t = ip && ip.tm && ip.tm[e.season] && ip.tm[e.season][e.num];
  const title = t && t.name && !GENERIC_EP.test(t.name) && (GENERIC_EP.test(e.title) || !e.title) ? t.name : e.title || (t && t.name) || `Folge ${e.num}`;
  const img = t && t.still ? `${TM.IMG}w300${t.still}` : e.img || '';
  return { title, img, plot: e.plot || (t && t.ov) || '' };
}
function loadSeasonTm(n) {
  if (!ip || ip.p.type !== 'tv' || !(ip.p.id > 0) || !TM.key()) return;
  ip.tm = ip.tm || {};
  if (ip.tm[n] || (ip.tmBusy || {})[n]) return;
  (ip.tmBusy = ip.tmBusy || {})[n] = true;
  const tok = ip.token;
  TM.season(ip.p.id, n).then(m => { if (ip && ip.token === tok) { ip.tm[n] = m; if (ip.status === 'show' && ip.season === n) renderIptv(); } }).catch(() => {});
}
function renderIptv(focusResume) {
  if (!ip) return;
  const { p } = ip;
  const focusedKey = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.ipk;
  const accNames = [...new Set(XS.accounts().map(a => a.name))].join(', ');
  const film = p.type === 'movie';
  const d = ip.d || TM.details_[p.type + ':' + p.id] || null;
  let body = '', sub = '', ov = '';
  const btns = [];
  if (ip.status === 'loading') sub = `Durchsuche den ${film ? 'Filmkatalog' : 'Serienkatalog'} von ${accNames || 'deinem Anbieter'} … (beim ersten Mal etwas länger)`;
  else if (ip.status === 'error') sub = ip.msg;
  else if (ip.status === 'empty') sub = `${film ? 'Dieser Film' : 'Diese Serie'} wurde im Katalog deines Anbieters nicht gefunden.`;
  else if (ip.status === 'list') sub = `${ip.hits.length} mögliche Treffer – bitte auswählen`;
  else if (ip.status === 'loadingShow') sub = `Lade ${film ? 'Film' : 'Folgen von'} „${cleanName(ip.sel.it.name)}“ …`;
  else if (ip.status === 'show') {
    const year = ip.sel.it.year || (d && String(d.first_air_date || d.release_date || '').slice(0, 4)) || '';
    ov = (d && d.overview) || '';
    if (ip.info.movie) {
      const e = ip.info.seasons[0].eps[0], v = VP.get(e.id), dur = e.dur || (v && v.dur) || 0;
      sub = [year, dur ? (Math.floor(dur / 3600) ? Math.floor(dur / 3600) + ' Std. ' : '') + Math.round(dur % 3600 / 60) + ' Min.' : '', ip.sel.acc.name].filter(Boolean).join(' · ');
      ov = ov || e.plot;
      const resume = v && v.pos > 30 && !VP.done(e.id);
      btns.push(`<button class="btn primary focusable" data-ipk="play" data-ip="ep" data-s="0" data-i="0">${ICO.x('play')}${resume ? 'Weiterschauen ab ' + fmtTime(v.pos) : 'Abspielen'}</button>`);
      if (resume) btns.push(`<button class="btn focusable" data-ipk="restart" data-ip="restart" data-s="0" data-i="0">${ICO.x('replay')}Von vorne</button>`);
      if (resume) body = `<div class="ep-moviebar"><span class="ip-pbar"><i style="width:${Math.min(100, v.pos / v.dur * 100).toFixed(1)}%"></i></span><small>noch ${Math.max(1, Math.round((v.dur - v.pos) / 60))} Min.</small></div>`;
    } else {
      const n = ip.info.seasons.reduce((a, s) => a + s.eps.length, 0), ns = ip.info.seasons.filter(s => s.num).length;
      sub = [year, ns ? `${ns} Staffel${ns > 1 ? 'n' : ''}` : '', `${n} Folgen`, ip.sel.acc.name].filter(Boolean).join(' · ');
      const all = ip.info.seasons.flatMap(s => s.eps), r = resumeEp(ip.info) || all[0];
      const rv = VP.get(r.id), cont = rv && rv.pos > 30 && !epDone(r);
      const si = ip.info.seasons.find(s => s.num === r.season).eps.indexOf(r);
      btns.push(`<button class="btn primary focusable" data-ipk="play" data-ip="ep" data-s="${r.season}" data-i="${si}">${ICO.x('play')}${cont ? 'Weiterschauen' : 'Abspielen'} · ${r.season ? 'S' + r.season + ':' : ''}F${r.num}</button>`);
      if (cont) btns.push(`<button class="btn focusable" data-ipk="restart" data-ip="restart" data-s="${r.season}" data-i="${si}">${ICO.x('replay')}Folge von vorne</button>`);
      // Staffeln links, Folgen rechts
      const season = ip.info.seasons.find(s => s.num === ip.season) || ip.info.seasons[0];
      loadSeasonTm(season.num);
      // Staffel-Reiter über der waagrechten Folgenreihe
      const col = ip.info.seasons.length > 1 ? `<div class="ep-nav"><div class="ep-seasons">${ip.info.seasons.map(s => {
        const seen = s.eps.filter(epDone).length;
        return `<button class="ep-season focusable ${s.num === season.num ? 'active' : ''}" data-ipk="s${s.num}" data-ip="season" data-s="${s.num}">
          <b>${s.num ? 'Staffel ' + s.num : 'Extras'}</b><small>${s.eps.length} Folgen${seen ? ` · ${seen} gesehen` : ''}</small></button>`;
      }).join('')}</div></div>` : '';
      const rows = season.eps.map((e, i) => {
        const v = VP.get(e.id), done = epDone(e), x = epView(e);
        const dur = e.dur || (v && v.dur) || 0, pct = v && v.dur ? Math.min(100, v.pos / v.dur * 100) : 0;
        const state = done ? `<span class="ep-st ok">${ICO.x('check')}Gesehen</span>` : v && v.pos > 30 ? `<span class="ep-st go">Weiter bei ${fmtTime(v.pos)}</span>` : '';
        return `<button class="ep focusable ${done ? 'seen' : ''}" data-ipk="e${e.id}" data-ip="ep" data-s="${season.num}" data-i="${i}">
          <span class="ep-thumb">${x.img ? `<img src="${esc(x.img)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span class="ep-n">${e.num}</span><span class="ep-play">▶</span>
            ${pct > 0 && !done ? `<span class="ep-bar"><i style="width:${pct.toFixed(1)}%"></i></span>` : ''}</span>
          <span class="ep-txt"><span class="ep-top"><b>${e.num}. ${esc(x.title)}</b>${dur ? `<span class="ep-dur">${Math.round(dur / 60)} Min.</span>` : ''}</span>
            ${x.plot ? `<span class="ep-plot">${esc(x.plot)}</span>` : ''}${state}</span>
        </button>`;
      }).join('');
      body = `<div class="ep-cols ${col ? '' : 'single'}">${col}<div class="ep-list">${rows}</div></div>`;
    }
  }
  if (ip.status === 'show') { const tb = TR.btnHTML(p.id > 0 ? p.type + ':' + p.id : '', p.title, ip.info.yt, 'trailer'); if (tb) btns.push(tb); }
  let wlTag = '';
  if (ip.status === 'show' && WL.connected) {
    const o = p.id > 0 ? WL.item(p.type, p.id) : null;
    if (o) wlTag = `<span class="wl-tag">✓ ${o.status === 'watching' ? 'Am Schauen' : o.status === 'done' ? 'Gesehen' : o.status === 'dropped' ? 'Abgebrochen' : 'Auf deiner Watchlist'}</span>`;
    const lbl = ip.wlBusy ? (o ? 'Entferne …' : 'Speichere …') : o ? (ip.wlAsk ? 'Wirklich entfernen? OK' : ICO.x('check') + 'Watchlist') : ICO.x('plus') + 'Watchlist';
    btns.push(`<button class="btn focusable ${o ? 'on' : ''}" data-ipk="wl" data-ip="wl">${lbl}</button>`);
  }
  if (ip.sel && ip.hits.length > 1) btns.push(`<button class="btn focusable" data-ipk="hits" data-ip="hits">Andere Treffer (${ip.hits.length})</button>`);
  if (['error', 'empty'].includes(ip.status)) btns.push(`<button class="btn focusable" data-ipk="retry" data-ip="retry">Erneut versuchen</button>`,
    `<button class="btn focusable" data-ipk="live" data-livesearch="${esc(p.title)}">Suchen</button>`);
  if (ip.status !== 'show') btns.push(`<button class="btn focusable" data-ipk="back" data-ip="back">‹ Zurück</button>`);

  if (ip.status === 'list') {
    body = `<div class="group ip-list">${ip.hits.map((h, i) => `
      <button class="row-btn focusable" data-ipk="hit${i}" data-ip="hit" data-i="${i}">
        <span class="lbl"><b>${esc(h.it.name)}</b><small>${esc([h.it.cat, h.it.year, h.acc.name].filter(Boolean).join(' · '))}</small></span><span class="chev">›</span>
      </button>`).join('')}</div>`;
  } else if (ip.status === 'loading' || ip.status === 'loadingShow') {
    body = `<div class="ep-cols single"><div class="ep-list">${'<div class="ep skel"><span class="ep-thumb"></span><span class="ep-txt"></span></div>'.repeat(3)}</div></div>`;
  }
  const logo = d && TM.pickLogo(d);
  const box = $('#sheetInner'), keepTop = box.scrollTop;
  // Plakat: TMDB, sonst das Cover vom Anbieter
  const hit = ip.sel || ip.hits[0];
  const poster = (d && d.poster_path ? `${TM.IMG}w500${d.poster_path}` : p.poster ? `${TM.IMG}w500${p.poster}` : '') || (hit && hit.it.cover) || '';
  const bdp = d && d.backdrop_path;   // Hintergrundbild oben rechts (Streaming-Stil)
  box.innerHTML = `<div class="dt">${bdp ? `<div class="ip-bd" style="background-image:url('${TM.IMG}w1280${bdp}')"></div>` : ''}<div class="dt-poster"><span class="ini">${esc(initials(p.title))}</span>${poster ? `<img src="${esc(poster)}" alt="" decoding="async" onerror="this.remove()">` : ''}</div><div class="dt-main">
    <div class="ip-head">
      <div class="eyebrow">${film ? 'Film' : 'Serie'} · bei deinem Anbieter${wlTag}</div>
      ${logo ? `<img class="ep-logo" src="${TM.IMG}w500${logo}" alt="">` : `<h1>${esc(p.title)}</h1>`}
      <div class="meta ${ip.status === 'error' ? 'err' : ''}">${esc(sub)}</div>
      ${ip.status === 'show' ? RATE.extHTML(p, d) : ''}
      ${ip.status === 'show' && typeof COL !== 'undefined' ? COL.hintHTML(hit && hit.it, p) : ''}
      ${ov ? `<p class="ep-ov">${esc(ov)}</p>` : ''}
      <div class="btn-row">${btns.join('')}${ip.status === 'show' && p.id > 0 ? RATE.starsHTML(p) : ''}</div>
      ${ip.status === 'show' ? castHTML(d) : ''}
    </div>
    <div class="ip-body">${body}</div></div></div>`;
  if (ip.status === 'show' && p.id > 0) { RATE.bind(p, d); if (d) RATE.ensure(p, d); }
  TR.check();
  const sb = box.querySelector('.ep-seasons'), sa = sb && sb.querySelector('.ep-season.active');   // Staffel-Leiste: aktive Staffel sichtbar
  if (sa && sb.scrollWidth > sb.clientWidth) sb.scrollLeft = sa.offsetLeft - (sb.clientWidth - sa.offsetWidth) / 2;
  if (ip.status === 'show' && !ip.d && p.id > 0 && !ip.dBusy && TM.key()) {   // Beschreibung & Logo nachladen
    ip.dBusy = true; const tok = ip.token;
    TM.details(p.type, p.id).then(det => { if (ip && ip.token === tok) { ip.d = det; renderIptv(); } }).catch(() => {});
  }
  const same = ip.shown === ip.status;
  ip.shown = ip.status;
  let target = same && focusedKey && $(`#sheet [data-ipk="${CSS.escape(focusedKey)}"]`);
  if (target) {   // gleiche Ansicht nur aktualisiert (Beschreibung, Folgenbilder …) → Stelle und Fokus halten
    box.scrollTop = keepTop;
    target.focus({ preventScroll: true });
    return;
  }
  if (same && focusedKey) { box.scrollTop = keepTop; const r = recoverFocus(navNodes()); if (r) { r.el.focus({ preventScroll: true }); return; } }
  if (ip.status === 'show' && (focusResume || !same)) target = $('#sheet [data-ipk="play"]');
  if (!target) target = $('#sheet .ip-list .focusable') || $('#sheet .ip-head .focusable');
  if (target) {
    target.focus({ preventScroll: true });
    if (target.closest('.ip-head')) box.scrollTop = 0; else target.scrollIntoView({ block: 'nearest' });
  }
}
/** Titel aus der Anbieter-Ansicht auf die Watchlist setzen. */
async function ipWatchlist() {
  if (!ip || ip.wlBusy) return;
  const cur = ip, p = ip.p;
  if (p.id > 0 && WL.item(p.type, p.id)) {   // schon drauf → nach Rückfrage entfernen
    if (!cur.wlAsk) {
      cur.wlAsk = true; renderIptv();
      setTimeout(() => { if (cur.wlAsk && !cur.wlBusy) { cur.wlAsk = false; if (ip === cur) renderIptv(); } }, 4000);
      return;
    }
    cur.wlAsk = false; cur.wlBusy = true; renderIptv();
    try { await WL.remove(p.type, p.id); toast(`„${p.title}“ von der Watchlist entfernt`); renderRecs(); }
    catch (e) { toast('Watchlist: ' + e.message); }
    cur.wlBusy = false;
    if (ip === cur) renderIptv();
    return;
  }
  cur.wlBusy = true; renderIptv();
  try {
    if (!(p.id > 0)) {
      const tm = await guessTmdb(cur.sel ? cur.sel.it.name : p.title, p.type === 'movie');
      if (!tm) throw new Error('Titel bei TMDB nicht gefunden');
      p.id = Number(tm.split(':')[1]);
    }
    const det = cur.d || await TM.details(p.type, p.id);
    if (!cur.d) cur.d = det;
    await WL.addPlanned(p.type, det);
    toast(`„${p.title}“ steht jetzt auf deiner Watchlist`);
    renderRecs();
  } catch (e) { toast('Watchlist: ' + e.message); }
  cur.wlBusy = false;
  if (ip === cur) renderIptv();
}
function closeIptv(fromPop) {
  if (!ip) return;
  if (ip.cat) {   // aus dem Serien-Reiter geöffnet: gleich ganz schließen
    if (fromPop) { ip = null; $('#sheet').classList.remove('iptv'); }
    return closeSheet();
  }
  const p = ip.p;
  ip = null;
  $('#sheet').classList.remove('iptv');
  if (!fromPop) popOverlay('iptv');
  if (sheetOpen) { renderSheet(p, TM.details_[p.type + ':' + p.id]); const b = $('#shIptv'); if (b) b.focus({ preventScroll: true }); }
}
function iptvClick(el, epArg) {
  const a = epArg ? 'ep' : el.dataset.ip;
  if (a === 'back') return closeIptv();
  if (a === 'retry') {
    if (ip.cat) { ip.token = Date.now(); return selectHit(0); }
    const key = ip.p.type + ':' + ip.p.id; closeIptv(); return openIptv(key);
  }
  if (a === 'wl') return ipWatchlist();
  if (a === 'hits') { ip.sel = null; ip.info = null; ip.status = 'list'; return renderIptv(); }
  if (a === 'hit') return selectHit(Number(el.dataset.i));
  if (a === 'season') { ip.season = Number(el.dataset.s); renderIptv(); const c = $(`#sheet [data-ipk="s${ip.season}"]`); if (c) c.focus({ preventScroll: true }); return; }
  if (a === 'restart') {
    const ep = ip.info.seasons.find(s => s.num === Number(el.dataset.s)).eps[Number(el.dataset.i)];
    const v = VP.get(ep.id); if (v) VP.set(ep.id, 0, v.dur);
    return iptvClick(el, ep);
  }
  if (a === 'ep') {
    const all = ip.info.seasons.flatMap(s => s.eps);
    const ep = epArg || ip.info.seasons.find(s => s.num === Number(el.dataset.s)).eps[Number(el.dataset.i)];
    const p = ip.p, h = ip.sel;
    const img = p.backdrop ? `${TM.IMG}w780${p.backdrop}` : p.poster ? `${TM.IMG}w500${p.poster}` : h.it.cover || '';
    openVod(all, all.indexOf(ep), h.it.name, { acc: h.acc.key, sid: (ep.movie ? 'm' : '') + h.it.sid, img, src: h.acc.name, name: p.title, tmdb: p.id ? p.type + ':' + p.id : '' });
  }
}

/* ================= Serien- & Film-Katalog des Anbieters ================= */
const mkCat = (kind, view, pre, hide, word, one) => ({ kind, view, pre, hide, word, one, items: null, cats: [], cat: 'Alle', list: [], shown: 0, status: 'idle', msg: '', loading: null });
const CAT = { series: mkCat('series', 'series', 'ser', 'hideSeries', 'Serien', 'Serie'), vod: mkCat('vod', 'movies', 'mov', 'hideVod', 'Filme', 'Film') };
const SER = CAT.series;   // Bildschirmschoner nutzt die Serien-Cover
const CAT_BATCH = 60;
const cleanName = n => String(n || '').replace(/^\s*((\||\[)[^|\]]{1,12}(\||\])\s*|[A-Z]{2,4}\s*[-:|]\s+)+/, '').trim() || n;
function resetCatalogs() { for (const k in CAT) { if (!CAT[k].loading) { CAT[k].items = null; CAT[k].status = 'idle'; } } XS.idx = {}; }
/** Beide Kataloge im Hintergrund laden (für Empfehlungen, Suche und Reiter). */
function bgCatalogs() { if (XS.accounts().length) { loadCatalog('series', false); loadCatalog('vod', false); } }
function loadCatalog(kind, force) {
  const S = CAT[kind];
  if (S.loading) return S.loading;
  if (!force && S.items) { if (state.view === S.view) renderCatalog(kind, false); return Promise.resolve(); }
  const accs = XS.accounts();
  if (!accs.length) { S.status = 'none'; S.items = null; afterCatalog(kind); return Promise.resolve(); }
  S.status = 'loading';
  if (state.view === S.view) renderCatalog(kind, true);
  S.loading = (async () => {
    const errors = [], items = [], cats = [];
    await Promise.all(accs.map(async acc => {
      try {
        const c = await XS.catalog(acc, force, kind);
        for (const it of c.list) items.push({ acc, it });
        for (const n of c.cats) if (!cats.includes(n)) cats.push(n);
      } catch (e) { errors.push(`${acc.name}: ${e.message}`); }
    }));
    if (!items.length) {
      S.items = null; S.status = 'error';
      S.msg = errors.length ? errors.join(' · ') : `Dein Anbieter bietet keine ${S.word} an.`;
      delete XS.idx[kind];
    } else {
      S.items = items; S.status = 'ready';
      const used = new Set(items.map(x => x.it.cat).filter(Boolean));
      S.cats = cats.filter(n => used.has(n)).concat([...used].filter(n => !cats.includes(n)));
      if (S.cat !== 'Alle' && !used.has(S.cat)) S.cat = 'Alle';
      XS.buildIndex(kind, items);
      if (errors.length && state.view === S.view) toast(errors.join(' · '));
    }
  })().finally(() => { S.loading = null; afterCatalog(kind); });
  return S.loading;
}
function afterCatalog(kind) {
  const S = CAT[kind];
  if (state.view === S.view) renderCatalog(kind, true);
  if (state.view === 'search') renderSearch();
  renderRecs();
  setupHero();
  if (typeof COL !== 'undefined') COL.onCatalog(kind);
}
function serTileHTML(kind, x, i) {
  const it = x.it;
  return `<div class="tile poster focusable" tabindex="0" data-ser="${kind}:${i}">
    <div class="art"><span class="ini">${esc(initials(cleanName(it.name)))}</span>
      ${it.cover ? `<img class="cov" src="${esc(it.cover)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</div>
    <div class="caption">${esc(cleanName(it.name))}</div>
    <div class="sub">${esc([it.year, it.cat].filter(Boolean).join(' · '))}</div>
  </div>`;
}
function renderCatalog(kind, reset) {
  const S = CAT[kind], body = $(`#${S.pre}Body`), chips = $(`#${S.pre}Chips`), count = $(`#${S.pre}Count`);
  const box = (title, sub, btn) => `<div class="pad"><div class="group"><div class="row-item"><div class="meta"><b>${title}</b><small${btn === 'retry' ? ' class="err"' : ''}>${esc(sub)}</small></div>
    <div class="actions">${btn === 'retry' ? `<button class="btn small focusable" data-ser-act="retry" data-kind="${kind}">Erneut versuchen</button>` : `<button class="btn primary small focusable" data-view="settings">Zu den Einstellungen</button>`}</div></div></div></div>`;
  if (S.status !== 'ready') { chips.innerHTML = ''; count.textContent = ''; }
  if (S.status === 'none') { body.innerHTML = box('Keine Xtream-Quelle', `Der Katalog kommt von deinem IPTV-Anbieter. Unter „Einstellungen“ einen Xtream-Zugang hinzufügen.`); return; }
  if (S.status === 'loading' || S.status === 'idle') {
    body.innerHTML = `<p class="hint pad">Lade den Katalog deines Anbieters … (beim ersten Mal etwas länger)</p>
      <div class="grid posters">${Array.from({ length: 12 }, () => '<div class="tile poster skeleton"><div class="art"></div><div class="caption">&nbsp;</div></div>').join('')}</div>`;
    return;
  }
  if (S.status === 'error') { body.innerHTML = box(`${S.word}-Katalog nicht verfügbar`, S.msg, 'retry'); return; }
  if (!reset && body.querySelector('.grid')) return;
  const all = S.items, HS = new Set(state.settings[S.hide] || []);
  if (HS.has(S.cat)) S.cat = 'Alle';
  S.list = [];
  let visAll = 0;
  for (let i = 0; i < all.length; i++) {
    const it = all[i].it;
    if (HS.size && HS.has(it.cat)) continue;
    visAll++;
    if (S.cat !== 'Alle' && it.cat !== S.cat) continue;
    S.list.push(i);
  }
  count.textContent = S.list.length.toLocaleString('de-DE') + (S.list.length !== visAll ? ' von ' + visAll.toLocaleString('de-DE') : '')
    + (visAll !== all.length ? ` · ${(all.length - visAll).toLocaleString('de-DE')} ausgeblendet` : '');
  chips.innerHTML = ['Alle', ...S.cats.filter(n => !HS.has(n))].map(n => `<button class="chip focusable ${S.cat === n ? 'active' : ''}" data-scat="${esc(n)}" data-kind="${kind}">${esc(n)}</button>`).join('');
  S.shown = 0;
  body.innerHTML = S.list.length ? `<div class="grid posters" id="${S.pre}Grid"></div>` : `<p class="empty">Keine ${S.word} gefunden.</p>`;
  catalogMore(kind, true);
}
/** Nächsten Block anhängen, sobald das Ende in Sichtweite ist. */
function catalogMore(kind, force) {
  const S = CAT[kind], g = $(`#${S.pre}Grid`);
  if (!g || S.shown >= S.list.length) return;
  if (!force) {
    const last = g.lastElementChild;
    if (last && last.getBoundingClientRect().top > window.innerHeight * 2.5) return;
  }
  const n = Math.min(S.list.length, S.shown + CAT_BATCH);
  let html = '';
  for (let k = S.shown; k < n; k++) html += serTileHTML(kind, S.items[S.list[k]], S.list[k]);
  g.insertAdjacentHTML('beforeend', html);
  S.shown = n;
}
/** Katalog-Titel in der bestehenden Staffel-/Folgen- bzw. Filmansicht öffnen. */
function openCatalogItem(kind, i, autoplay) {
  const x = CAT[kind].items && CAT[kind].items[i];
  if (!x || sheetOpen) return;
  lastFocus = document.activeElement; sheetOpen = true;
  pushOverlay('sheet');
  $('#sheet').classList.add('open');
  sheetAnim();
  $('#sheetBd').style.backgroundImage = x.it.cover ? `url("${x.it.cover.replace(/"/g, '%22')}")` : 'none';
  const p = { type: kind === 'vod' ? 'movie' : 'tv', id: x.it.tmdb || 0, title: cleanName(x.it.name), backdrop: null, poster: null };
  ip = { p, d: null, status: 'loadingShow', msg: '', hits: [{ acc: x.acc, it: x.it, s: 100 }], sel: null, info: null, season: null, token: Date.now(), cat: true, autoplay: autoplay ? {} : null };
  pushOverlay('iptv');
  $('#sheet').classList.add('iptv');
  selectHit(0);
}

/* ================= Kategorien ausblenden ================= */
let catKind = 'live';
/** Sprach-/Länder-Präfix eines Kategorienamens, z. B. „DE | Sport“, „|AR| News“, „[TR] Film“, „UK: Sky“. */
function catPrefix(n) {
  const m = String(n || '').match(/^\s*[\[|(]?\s*([A-Za-zÄÖÜ]{2,4})\s*[\]|):\-–]/);
  return m ? m[1].toUpperCase() : null;
}
function catNames(kind) {
  if (kind === 'live') return [...groups(state.channels).keys()];
  return CAT[kind].status === 'ready' ? CAT[kind].cats.slice() : null;
}
const hideKey = kind => kind === 'live' ? 'hideLive' : CAT[kind].hide;
function openCats() {
  show('cats');
  setCatKind(catKind, true);
}
function closeCats() {
  show('settings');
  const b = $('#catOpen');
  if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'center' }); }
}
function setCatKind(k, focusSeg) {
  catKind = k;
  $$('#catSeg [data-ckind]').forEach(b => b.classList.toggle('sel', b.dataset.ckind === k));
  if (k !== 'live' && CAT[k].status !== 'ready') loadCatalog(k, false).then(() => { if (state.view === 'cats' && catKind === k) renderCats(); });
  renderCats();
  if (focusSeg) { const b = $(`#catSeg [data-ckind="${k}"]`); if (b) b.focus({ preventScroll: true }); }
}
function renderCats() {
  const names = catNames(catKind), body = $('#catBody');
  const keep = focusSel(document.activeElement) || (document.activeElement && document.activeElement.dataset && ['hcat', 'hpre', 'hall'].map(k => document.activeElement.dataset[k] != null ? `[data-${k}="${CSS.escape(document.activeElement.dataset[k])}"]` : null).find(Boolean));
  if (!names) {
    const S = CAT[catKind];
    body.innerHTML = `<p class="group-foot" style="margin-top:1rem">${S.status === 'error' ? esc(S.msg) : S.status === 'none' ? 'Keine Xtream-Quelle eingerichtet.' : 'Lade Kategorien …'}</p>`;
    return;
  }
  if (!names.length) { body.innerHTML = `<p class="group-foot" style="margin-top:1rem">Keine Kategorien vorhanden.</p>`; return; }
  const H = new Set(state.settings[hideKey(catKind)] || []);
  const pre = new Map();
  for (const n of names) { const p = catPrefix(n); if (p) pre.set(p, (pre.get(p) || []).concat([n])); }
  const preList = [...pre].filter(([, l]) => l.length >= 2).sort((a, b) => b[1].length - a[1].length);
  const sw = (attr, val, on, title, sub) => `<button class="switch focusable ${on ? 'on' : ''}" type="button" data-${attr}="${esc(val)}"><span class="lbl"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="knob"></span></button>`;
  let html = `<div class="cat-actions"><button class="mini focusable" data-hall="show">Alle einblenden</button><button class="mini focusable" data-hall="hide">Alle ausblenden</button>
    <span class="hint">${names.length - [...H].filter(n => names.includes(n)).length} von ${names.length} sichtbar</span></div>`;
  if (preList.length >= 2) {
    html += `<div class="group-title">Nach Sprache / Land</div><div class="group">${preList.map(([p, l]) => {
      const vis = l.filter(n => !H.has(n)).length;
      return sw('hpre', p, vis > 0, p, `${l.length} Kategorien${vis && vis < l.length ? ` · ${vis} sichtbar` : vis ? '' : ' · ausgeblendet'}`);
    }).join('')}</div>`;
  }
  html += `<div class="group-title">Einzelne Kategorien</div><div class="group">${names.map(n => sw('hcat', n, !H.has(n), n, '')).join('')}</div>`;
  body.innerHTML = html;
  if (keep) { const el = visibleOf(keep); if (el) el.focus({ preventScroll: true }); }
}
function setHidden(kind, list) {
  state.settings[hideKey(kind)] = [...new Set(list)];
  persist();
  if (kind === 'live') keepFocus(() => { renderLive(); if (state.view === 'search') renderSearch(); else lazyDirty.add('search'); });
  else if (CAT[kind].status === 'ready') renderCatalog(kind, true);
  renderSettings();
  renderCats();
}
function catClick(el) {
  const names = catNames(catKind) || [], H = new Set(state.settings[hideKey(catKind)] || []);
  if (el.dataset.hall) return setHidden(catKind, el.dataset.hall === 'hide' ? names : []);
  if (el.dataset.hcat != null) { const n = el.dataset.hcat; H.has(n) ? H.delete(n) : H.add(n); return setHidden(catKind, [...H]); }
  if (el.dataset.hpre) {
    const l = names.filter(n => catPrefix(n) === el.dataset.hpre);
    const anyVis = l.some(n => !H.has(n));
    l.forEach(n => anyVis ? H.add(n) : H.delete(n));
    setHidden(catKind, [...H]);
    toast(`${el.dataset.hpre}: ${l.length} Kategorien ${anyVis ? 'ausgeblendet' : 'eingeblendet'}`);
  }
}
document.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('#catOpen')) return openCats();
  const k = t.closest('[data-ckind]');
  if (k) return setCatKind(k.dataset.ckind, true);
  const c = t.closest('#catBody [data-hcat], #catBody [data-hpre], #catBody [data-hall]');
  if (c) catClick(c);
});

/* ================= Sport ================= */
const SPV = { cat: 'Alle' };
const SP_CHIPS = [['Alle', null], ['Fußball', e => SP.COMP[e.comp].sport === 'fb'], ['Motorsport', e => SP.COMP[e.comp].sport === 'ms'],
  ...Object.keys(SP.COMP).map(k => [SP.COMP[k].name, e => e.comp === k])];
const dayKey = t => { const d = new Date(t); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); };
const hm = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
function dayLabel(t) {
  const today = new Date(), d = new Date(t), diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 864e5);
  if (diff === 0) return 'Heute';
  if (diff === 1) return 'Morgen';
  return d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
}
function crest(url, name) {
  return `<span class="ev-crest"><span>${esc(initials(name || '?'))}</span>${url ? `<img src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`;
}
function evTileHTML(e) {
  const c = SP.COMP[e.comp], live = SP.isLive(e), rem = SP.isRem(e.id);
  const top = `<span class="ev-comp">${esc(c.short)}${e.round ? ' · ' + esc(e.round.replace(/\.?\s*Spieltag/, '. Sp.')) : ''}</span>
    ${live ? '<span class="ev-live">LIVE</span>' : ''}${rem ? '<span class="ev-bell" title="Vorgemerkt">🔔</span>' : ''}`;
  const mid = e.home
    ? `<div class="ev-teams">${crest(e.homeIcon, e.home)}<span class="ev-mid">${live && e.score ? esc(e.score) : esc(hm(e.start))}</span>${crest(e.awayIcon, e.away)}</div>`
    : `<div class="ev-ms"><span class="ev-series">${esc(c.short)}</span><b>${esc(e.title)}</b><small>${esc(e.gp)}</small></div><span class="ev-time">${e.weekend ? 'Wochenende' : esc(hm(e.start))}</span>`;
  return `<div class="tile ev focusable" tabindex="0" data-ev="${esc(e.id)}">
    <div class="art ev-art" style="--c1:${c.c[0]};--c2:${c.c[1]}">${top}${mid}</div>
    <div class="caption">${esc(SP.title(e))}</div>
    <div class="sub">${esc(e.home ? c.name : e.place || c.name)}${live ? ' · läuft' : ''}</div>
  </div>`;
}
function renderSport() {
  keepFocus(() => {
    const now = Date.now();
    const chips = SP_CHIPS.filter(([n, f]) => !f || SP.events.some(f));
    if (!chips.some(([n]) => n === SPV.cat)) SPV.cat = 'Alle';
    const filt = (SP_CHIPS.find(([n]) => n === SPV.cat) || [])[1];
    const list = SP.events.filter(e => e.end > now && (!filt || filt(e)));
    $('#spChips').innerHTML = chips.map(([n]) => `<button class="chip focusable ${SPV.cat === n ? 'active' : ''}" data-spc="${esc(n)}">${esc(n)}</button>`).join('');
    $('#spInfo').textContent = SP.loading && !SP.events.length ? '' : list.length ? list.length + ' Events' : '';
    let html = '';
    const remd = Object.values(SP.rems()).map(x => x.ev).filter(e => e.end > now && (!filt || filt(e))).sort((a, b) => a.start - b.start);
    if (remd.length) html += railHTML('🔔 Vorgemerkt', remd.map(evTileHTML).join(''), remd.length);
    const live = list.filter(e => SP.isLive(e, now));
    if (live.length) html += railHTML('Jetzt live', live.map(evTileHTML).join(''), live.length);
    const days = new Map();
    for (const e of list) { if (SP.isLive(e, now) || e.weekend && e.start < now) continue; const k = dayKey(e.start); if (!days.has(k)) days.set(k, []); days.get(k).push(e); }
    let n = 0;
    for (const [, evs] of days) { if (n++ >= 10) break; html += railHTML(dayLabel(evs[0].start), evs.slice(0, 40).map(evTileHTML).join(''), evs.length); }
    if (!html) html = SP.loading ? railHTML('Lade Spielpläne …', skeletons(4, true))
      : `<p class="empty">${SP.errors.length >= 8 ? 'Sportdaten gerade nicht erreichbar. Internetverbindung prüfen.' : 'Keine Events in den nächsten 14 Tagen.'}</p>`;
    $('#spRows').innerHTML = html;
    $('#spFoot').innerHTML = (SP.errors.length ? `Nicht erreichbar: ${esc(SP.errors.join(', '))} · <button class="mini focusable" id="spRetry">Erneut laden</button><br>` : '')
      + 'Daten: OpenLigaDB, Jolpica-F1, MotoGP, TheSportsDB · Sender sind Vorschläge aus deiner Senderliste. ≡ auf einem Event = vormerken.';
  });
}
let spSheet = null;
function openSportSheet(id) {
  const e = SP.byId(id);
  if (!e) return;
  if (!sheetOpen) { lastFocus = document.activeElement; sheetOpen = true; pushOverlay('sheet'); $('#sheet').classList.add('open'); sheetAnim(); }
  spSheet = e;
  $('#sheet').classList.add('sport');
  const c = SP.COMP[e.comp];
  $('#sheetBd').style.backgroundImage = `radial-gradient(ellipse at 75% 35%, ${c.c[0]}, ${c.c[1]} 60%, #000)`;
  SP.channelsFor(e, 12).forEach(x => EPG.want(x.ch, true));
  renderSportSheet(true);
}
function renderSportSheet(first) {
  const e = spSheet;
  if (!e) return;
  const c = SP.COMP[e.comp], live = SP.isLive(e), rem = SP.isRem(e.id), now = Date.now();
  const mins = Math.round((e.start - now) / 60000);
  const rel = live ? 'Läuft gerade' : mins < 60 ? `in ${mins} Min.` : mins < 1440 ? `in ${Math.round(mins / 60)} Std.` : '';
  const when = e.weekend ? dayLabel(e.start) + ' (Rennwochenende)' : `${dayLabel(e.start)} · ${hm(e.start)} Uhr`;
  const chans = SP.channelsFor(e, 8);
  const keep = document.activeElement && document.activeElement.id;
  const keepCard = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.card;
  const head = e.home
    ? `<div class="sp-match">${crest(e.homeIcon, e.home)}<div class="sp-vs">${live && e.score ? esc(e.score) : 'vs'}</div>${crest(e.awayIcon, e.away)}</div><h1>${esc(e.homeFull || e.home)} – ${esc(e.awayFull || e.away)}</h1>`
    : `<div class="sp-series">${esc(c.short)}</div><h1>${esc(e.title)} · ${esc(e.gp)}</h1>`;
  $('#sheetInner').innerHTML = `
    <div class="ip-head">
      <div class="eyebrow">${esc(c.name)}${e.round ? ' · ' + esc(e.round) : ''}${live ? ' · <span class="ev-live">LIVE</span>' : ''}</div>
      ${head}
      <div class="meta">${esc(when)}${rel ? ' · ' + esc(rel) : ''}${e.place && e.home ? ' · ' + esc(e.place) : ''}</div>
      <div class="btn-row">
        <button class="btn primary focusable" id="spRem" data-id="${esc(e.id)}">${rem ? '✓ Vorgemerkt' : '🔔 Vormerken'}</button>
        <button class="btn focusable" id="spSearch" data-livesearch="${esc(e.home || c.name)}">Im Live-TV suchen</button>
        <button class="btn focusable" id="spClose">Schließen</button>
      </div>
    </div>
    <div class="ip-body">
      <div class="group-title">Passende Sender</div>
      ${chans.length ? `<div class="group ip-list">${chans.map(x => `
        <button class="row-btn sp-ch focusable" data-card="${esc(x.ch.id)}">
          <span class="cl-logo"><span>${esc(initials(cleanName(x.ch.name)))}</span>${x.ch.logo ? `<img src="${esc(x.ch.logo)}" alt="" onerror="this.remove()">` : ''}</span>
          <span class="lbl"><b>${esc(x.ch.name)}</b><small>${esc(x.prog || x.ch.group)}</small></span>
          ${x.epg ? '<span class="ip-resume">Laut EPG ▶</span>' : '<span class="chev">▶</span>'}
        </button>`).join('')}</div>`
      : `<p class="group-foot">Keine passenden Sender gefunden – über „Im Live-TV suchen“ selbst suchen.</p>`}
      <p class="group-foot">Vorschläge nach Sendernamen und Programm (EPG). Welcher Sender überträgt, kann je nach Spiel abweichen.</p>
    </div>`;
  const t = (keep && $('#' + keep)) || (keepCard && $(`#sheet [data-card="${CSS.escape(keepCard)}"]`)) || (first && $('#spRem'));
  if (t) t.focus({ preventScroll: true });
}
function toggleRemind(id) {
  const e = SP.byId(id);
  if (!e) return;
  const on = SP.toggleRem(e);
  toast(on ? `🔔 Vorgemerkt – Hinweis 5 Min. vor Beginn` : 'Nicht mehr vorgemerkt');
  if (state.view === 'sport') renderSport();
  if (sheetOpen && spSheet) renderSportSheet();
}
/* ---------- Erinnerung ---------- */
let remEv = null, remT = null;
function checkReminders() {
  const due = SP.due();
  if (due.length && !remEv) showReminder(due[0]);
}
function showReminder(e) {
  remEv = e;
  const c = SP.COMP[e.comp], mins = Math.max(0, Math.round((e.start - Date.now()) / 60000));
  const best = SP.channelsFor(e, 1)[0];
  $('#remind').innerHTML = `<div class="rm-ico" style="--c1:${c.c[0]};--c2:${c.c[1]}">${esc(c.short)}</div>
    <div class="rm-txt"><b>${mins ? `In ${mins} Min.` : 'Jetzt'}: ${esc(SP.title(e))}</b>
    <small>${esc(c.name)}${best ? ' · ' + esc(cleanName(best.ch.name)) : ''}</small></div>
    <div class="rm-keys"><span>OK</span> ${best ? 'Umschalten' : 'Anzeigen'} · <span>Zurück</span> Schließen</div>`;
  $('#remind').classList.remove('off');
  if (saverOpen) closeSaver();
  pushOverlay('remind');
  clearTimeout(remT);
  remT = setTimeout(() => hideReminder(), 25000);
}
function hideReminder(fromPop) {
  if (!remEv) return;
  remEv = null;
  clearTimeout(remT);
  $('#remind').classList.add('off');
  if (fromPop) return;
  if (overlays[overlays.length - 1] === 'remind') popOverlay('remind');
  else { const i = overlays.lastIndexOf('remind'); if (i >= 0) overlays.splice(i, 1); }
}
/** Erst ausführen, wenn alle angestoßenen history.back() verarbeitet sind (sonst überholen sich Zurück und neuer Eintrag). */
function afterPops(fn, n = 0) {
  if (skipPops <= 0 || n > 50) return fn();
  setTimeout(() => afterPops(fn, n + 1), 20);
}
function actReminder() {
  const e = remEv;
  hideReminder();
  if (!e) return;
  const best = SP.channelsFor(e, 1)[0];
  if (best) {
    if (sheetOpen && !playerOpen) closeSheet();
    afterPops(() => openPlayer(best.ch.id));
    return;
  }
  if (playerOpen) closePlayer();
  afterPops(() => { show('sport'); openSportSheet(e.id); });
}

/* ================= Bildschirmschoner ================= */
let saverOpen = false, saverT = null, saverItems = [], saverIdx = 0, saverLayer = 0, lastInput = Date.now();
function saverPool() {
  const seen = new Set(), out = [];
  for (const id in TM.cache) for (const p of TM.cache[id].items || []) {
    const k = p.type + ':' + p.id;
    if (p.poster && p.backdrop && !seen.has(k)) { seen.add(k); out.push({ title: p.title, poster: TM.IMG + 'w780' + p.poster, bg: TM.IMG + 'w1280' + p.backdrop, info: TM.info(p), ov: p.overview, key: k, type: p.type, id: p.id }); }
  }
  if (!out.length && SER.items) for (const x of SER.items) { if (x.it.cover && out.length < 60) out.push({ title: cleanName(x.it.name), poster: x.it.cover, bg: x.it.cover, info: [x.it.year, x.it.cat].filter(Boolean).join(' · '), ov: '' }); }
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
function openSaver() {
  if (saverOpen) return;
  saverItems = saverPool(); saverIdx = 0;
  saverFocus = document.activeElement;
  saverOpen = true;
  pushOverlay('saver');
  $('#saver').classList.remove('hidden');
  if (document.activeElement) document.activeElement.blur();
  saverTick(); saverShow();
  clearInterval(saverT);
  saverT = setInterval(() => { saverTick(); if (saverItems.length > 1 && Date.now() - saverShownAt > 12000) { saverIdx = (saverIdx + 1) % saverItems.length; saverShow(); } }, 1000);
}
let saverShownAt = 0, saverFocus = null;
function saverTick() {
  const d = new Date();
  $('#svClock').innerHTML = `<b>${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</b><span>${d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</span>`;
}
function saverShow() {
  saverShownAt = Date.now();
  const it = saverItems[saverIdx], st = $('#svStage');
  if (!it) { st.innerHTML = '<div class="sv-empty">StreamTV</div>'; return; }
  const d = it.key && TM.details_[it.key], logo = d && TM.pickLogo(d);
  if (it.key && !d) TM.details(it.type, it.id).catch(() => {});
  const img = new Image();
  img.onload = () => {
    if (!saverOpen || saverItems[saverIdx] !== it) return;
    saverLayer = 1 - saverLayer;
    const on = saverLayer ? $('#svBg2') : $('#svBg'), off = saverLayer ? $('#svBg') : $('#svBg2');
    on.style.backgroundImage = `url("${it.bg.replace(/"/g, '%22')}")`;
    on.classList.remove('show'); void on.offsetWidth; on.classList.add('show'); off.classList.remove('show');
    st.classList.remove('in'); void st.offsetWidth;
    st.innerHTML = `<div class="sv-poster"><img src="${esc(it.poster)}" alt=""></div>
      <div class="sv-info">${logo ? `<img class="sv-logo" src="${TM.IMG}w500${logo}" alt="">` : `<h1>${esc(it.title)}</h1>`}
        <div class="meta">${esc(it.info || '')}</div>${it.ov ? `<p>${esc(it.ov)}</p>` : ''}</div>`;
    st.classList.add('in');
  };
  img.onerror = () => { if (saverItems.length > 1) { saverItems.splice(saverIdx, 1); saverIdx %= saverItems.length; saverShow(); } };
  img.src = it.bg;
}
function closeSaver(fromPop) {
  if (!saverOpen) return;
  saverOpen = false;
  clearInterval(saverT);
  $('#saver').classList.add('hidden');
  $('#svStage').innerHTML = '';
  lastInput = Date.now();
  if (!fromPop) popOverlay('saver');
  // Fokus zurück, wo er war
  const t = saverFocus && saverFocus.isConnected ? saverFocus : null;
  if (t && !playerOpen) t.focus({ preventScroll: true });
}
// jede Eingabe: Bildschirmschoner schließen (Taste wird verschluckt) bzw. Zeit zurücksetzen
document.addEventListener('keydown', e => {
  lastInput = Date.now();
  if (saverOpen) { e.preventDefault(); e.stopImmediatePropagation(); closeSaver(); return; }
  if (remEv) {
    if (['Enter', ' '].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); actReminder(); }
    else if (['Escape', 'Backspace', 'GoBack', 'BrowserBack'].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); hideReminder(); }
  }
}, true);
['click', 'mousemove', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { lastInput = Date.now(); if (saverOpen && ev !== 'mousemove') closeSaver(); }, true));
$('#saver').addEventListener('click', () => closeSaver());
$('#remind').addEventListener('click', () => actReminder());
setInterval(() => {
  const m = Number(state.settings.saver) || 0;
  if (!m || saverOpen || remEv || SLEEP.on || document.hidden) return;
  if (playerOpen && !video.paused) { lastInput = Date.now(); return; }
  if (Date.now() - lastInput > m * 60000) openSaver();
}, 5000);

/** Vom Launcher „abspielen“: angefangene Folge, sonst gewünschte (s/e), sonst erste. */
function autoPlayIptv() {
  const a = ip.autoplay;
  ip.autoplay = null;
  const all = ip.info.seasons.flatMap(s => s.eps);
  let ep = resumeEp(ip.info);
  if (!ep && a.s) ep = all.find(e => e.season === a.s && e.num === a.e) || null;
  if (!ep) ep = all[0];
  if (!ep) return;
  const p = ip.p, h = ip.sel;
  const img = p.backdrop ? `${TM.IMG}w780${p.backdrop}` : p.poster ? `${TM.IMG}w500${p.poster}` : h.it.cover || '';
  openVod(all, all.indexOf(ep), h.it.name, { acc: h.acc.key, sid: (ep.movie ? 'm' : '') + h.it.sid, img, src: h.acc.name, name: p.title, tmdb: p.id ? p.type + ':' + p.id : '' });
}

/* ================= Deep Links (TV-Launcher) ================= */
// streamtv://resume/<Folge>          → Folge an der gespeicherten Stelle fortsetzen
// streamtv://title/<tv|movie>/<id>   → Detailansicht; ?play=1[&s=2&e=5] → beim Anbieter suchen und abspielen
// streamtv://sport · streamtv://series · streamtv://home
async function openDeep(uri) {
  let u;
  try { u = new URL(String(uri).replace(/^streamtv:\/\//i, 'http://x/')); } catch (e) { return; }
  const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent), q = u.searchParams;
  // offene Ebenen schließen
  if (saverOpen) closeSaver();
  if (remEv) hideReminder();
  if (playerOpen) closePlayer();
  if (sheetOpen) closeSheet();
  await new Promise(r => afterPops(r));
  const route = parts[0] || 'home';
  // streamtv://search?q=…&ai=1  (Sprach-/Claude-Suche aus dem TV-Launcher)
  if (route === 'search') {
    const text = (q.get('q') || '').trim();
    if (q.get('voice') === '1' && !text) { show('search'); return startVoice(); }
    if (q.get('ai') === '1' && text) return onVoice(text);
    show('search'); const el = $('#q'); el.value = text.slice(0, 80); el.dispatchEvent(new Event('input'));
    return;
  }
  if (route === 'resume' && parts[1]) {
    show('home');
    if (VP.entry(parts[1])) return playResume(parts[1]);
    toast('Folge nicht mehr in „Weiterschauen“');
    return;
  }
  if (route === 'title' && parts[2]) {
    const type = parts[1] === 'movie' ? 'movie' : 'tv', id = Number(parts[2]), key = type + ':' + id;
    show(type === 'movie' ? 'movies' : 'series');
    if (!TM.key()) { toast('Für Serien-Links bitte zuerst das Watchlist-Konto oder einen TMDB-Schlüssel einrichten'); return; }
    let p = TM.find(key);
    if (!p) {
      try {
        const d = await TM.details(type, id);
        p = TM.pick(d, type);
        TM.extra = [p].concat((TM.extra || []).filter(x => x.type + ':' + x.id !== key)).slice(0, 30);
      } catch (e) { toast('Titel konnte nicht geladen werden'); return; }
    }
    await openSheet(key);
    if (q.get('play') === '1') openIptv(key, { s: Number(q.get('s')) || 0, e: Number(q.get('e')) || 0 });
    return;
  }
  if (route === 'settings' && parts[1] && window.SETNAV) { show('settings'); SETNAV.open(parts[1]); return; }   // streamtv://settings/darstellung
  if (['sport', 'series', 'movies', 'live', 'discover', 'search', 'favorites', 'settings'].includes(route)) { show(route); return; }
  show('home');
}
window.openDeep = openDeep;

/* ================= Kontextmenü (OK lang auf einer Kachel) ================= */
const CTX = { open: false, el: null, items: [] };
(() => {
  const d = document.createElement('div');
  d.id = 'ctx'; d.className = 'ctx hidden';
  d.innerHTML = '<div class="ctx-box"><div class="ctx-head"><div class="ctx-title" id="ctxTitle"></div><div class="ctx-sub" id="ctxSub"></div></div><div class="ctx-list" id="ctxList"></div></div>';
  document.body.appendChild(d);
  d.addEventListener('click', e => {
    const b = e.target.closest('[data-ctx]');
    if (b) { e.stopPropagation(); runCtx(Number(b.dataset.ctx)); return; }
    if (e.target === d) closeCtx();
  });
})();
function ctxItemsFor(el) {
  const items = [];
  if (el.dataset.card) {
    const c = byId(el.dataset.card);
    if (!c) return null;
    const fav = isFav(c.id);
    items.push({ t: '▶ Abspielen', f: () => openPlayer(c.id) });
    items.push({ t: fav ? '★ Aus Favoriten entfernen' : '☆ Zu Favoriten hinzufügen', f: () => { toggleFav(c.id); toast(fav ? `„${c.name}“ aus Favoriten entfernt` : `„${c.name}“ zu Favoriten hinzugefügt`); } });
    let ext = false; try { ext = !!(bridge && bridge.hasExternalPlayer && bridge.hasExternalPlayer()); } catch (e) {}
    if (ext) items.push({ t: '↗ In anderem Player öffnen', f: () => { try { bridge.openExternal(c.url, c.name, 0); } catch (e) {} } });
    if (c.group) items.push({ t: `⊘ Kategorie „${c.group}“ ausblenden`, f: () => {
      setHidden('live', [...(state.settings.hideLive || []), c.group]);
      toast(`Kategorie „${c.group}“ ausgeblendet – zurückholen unter Einstellungen → Kategorien`);
    } });
    return { title: c.name, sub: c.group || '', items };
  }
  if (el.dataset.show) {
    const key = el.dataset.show, p = TM.find(key);
    if (!p) return null;
    items.push({ t: 'ⓘ Details', f: () => openSheet(key) });
    items.push({ t: '▶ Beim Anbieter abspielen', f: () => openSheet(key).then(() => { if (sheetOpen && !ip) openIptv(key); }) });
    if (TM.key()) items.push({ t: '▷ Trailer ansehen', f: () => TR.open(key, p.title) });
    if (WL.connected) {
      const on = !!WL.item(p.type, p.id);
      items.push({ t: on ? '✓ Von der Watchlist entfernen' : '+ Auf die Watchlist', f: async () => {
        try {
          if (on) { await WL.remove(p.type, p.id); toast(`„${p.title}“ von der Watchlist entfernt`); }
          else { await WL.addPlanned(p.type, TM.details_[key] || await TM.details(p.type, p.id)); toast(`„${p.title}“ steht jetzt auf deiner Watchlist`); }
          renderRecs();
        } catch (e) { toast('Watchlist: ' + e.message); }
      } });
    }
    return { title: p.title, sub: p.type === 'movie' ? 'Film' : 'Serie', items };
  }
  if (el.dataset.ser) {
    const [k, n] = el.dataset.ser.split(':');
    const cap = el.querySelector('.caption'), sub = el.querySelector('.sub');
    items.push({ t: '▶ Öffnen', f: () => openCatalogItem(k, Number(n)) });
    const cx = CAT[k] && CAT[k].items && CAT[k].items[Number(n)];
    if (cx && TM.key()) items.push({ t: '▷ Trailer ansehen', f: async () => {
      const mv = k === 'vod', tm = cx.it.tmdb ? `${mv ? 'movie' : 'tv'}:${cx.it.tmdb}` : await guessTmdb(cx.it.name, mv);
      TR.open(tm || '', cleanName(cx.it.name));
    } });
    const cat = sub && sub.textContent.split(' · ').pop();
    const all = CAT[k] && CAT[k].cats || [];
    if (cat && all.includes(cat)) items.push({ t: `⊘ Kategorie „${cat}“ ausblenden`, f: () => {
      setHidden(k, [...(state.settings[hideKey(k)] || []), cat]);
      toast(`Kategorie „${cat}“ ausgeblendet – zurückholen unter Einstellungen → Kategorien`);
    } });
    return { title: cap ? cap.textContent : '', sub: sub ? sub.textContent : '', items };
  }
  return null;
}
function openCtx(el) {
  const m = el && ctxItemsFor(el);
  if (!m || !m.items.length) return;
  CTX.open = true; CTX.el = el; CTX.items = m.items;
  $('#ctxTitle').textContent = m.title;
  $('#ctxSub').textContent = m.sub;
  $('#ctxList').innerHTML = m.items.map((it, i) => `<button class="ctx-btn" data-ctx="${i}" type="button">${esc(it.t)}</button>`).join('')
    + `<button class="ctx-btn cancel" data-ctx="-1" type="button">Abbrechen</button>`;
  $('#ctx').classList.remove('hidden');
  pushOverlay('ctx');
  $('#ctxList .ctx-btn').focus({ preventScroll: true });
}
function closeCtx(fromPop) {
  if (!CTX.open) return;
  CTX.open = false;
  $('#ctx').classList.add('hidden');
  if (!fromPop) popOverlay('ctx');
  const el = CTX.el;
  if (el && el.isConnected) el.focus({ preventScroll: true });
  else if (el && el.dataset.card) { const t = $(`[data-card="${CSS.escape(el.dataset.card)}"]`); if (t) t.focus({ preventScroll: true }); }
}
function runCtx(i) {
  const it = CTX.items[i];
  closeCtx();
  if (it) setTimeout(() => it.f(), 0);
}
document.addEventListener('keydown', e => {
  if (!CTX.open) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const btns = $$('#ctxList .ctx-btn'), i = btns.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const n = btns[(Math.max(0, i) + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length];
    if (n) n.focus({ preventScroll: true });
  } else if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
    const b = btns[Math.max(0, i)];
    if (b) { const k = Number(b.dataset.ctx); k < 0 ? closeCtx() : runCtx(k); }
  } else if (['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'ArrowLeft'].includes(e.key)) closeCtx();
}, true);

/* ================= Overlays & Zurück-Taste ================= */
const overlays = [];
let skipPops = 0;
function pushOverlay(name) { overlays.push(name); history.pushState({ ov: name }, ''); }
function popOverlay(name) {
  const i = overlays.lastIndexOf(name);
  if (i >= 0) overlays.splice(i, 1);
  skipPops++; history.back();
}
window.addEventListener('popstate', () => {
  if (skipPops > 0) { skipPops--; return; }
  const top = overlays.pop();
  if (top === 'saver') closeSaver(true);
  else if (top === 'remind') hideReminder(true);
  else if (top === 'pmenu') closeMenu(true);
  else if (top === 'ctx') closeCtx(true);
  else if (top === 'clist') closeClist(true);
  else if (top === 'player') closePlayer(true);
  else if (top === 'iptv') closeIptv(true);
  else if (top === 'sheet') closeSheet(true);
  else if (top === 'herocfg') closeHeroCfg(true);
  else if (top === 'trailer') TR.close(true);
});
// Wird von der App aufgerufen, wenn kein Overlay offen ist: erst zur Startseite, dann beenden
function handleBack() {
  if (WLM.on) { endMove(); return true; }
  if (state.view === 'cats') { closeCats(); return true; }
  if (state.view === 'manage') { closeManage(); return true; }
  if (state.view === 'stats') { closeStats(); return true; }
  if (state.view === 'coll') { COL.close(); return true; }
  if (state.view !== 'home') { show('home'); return true; }
  return false;
}
function openManage() { show('manage'); const f = $('#manageList .focusable') || $('#view-manage .focusable'); if (f) f.focus({ preventScroll: true }); }
function closeManage() {
  show('settings');
  const b = $('#manageOpen');
  if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'center' }); }
}

/* ================= Ansichten ================= */
const TAB_OF = { manage: 'settings', cats: 'settings', stats: 'settings' };   // Unterseiten der Einstellungen
/* Reiterleiste: Beim Durchblättern mit ◀▶ wandert nur die Markierung mit; die Ansicht (Kataloge, Kacheln …)
   wird erst gebaut, wenn man kurz auf einem Reiter stehen bleibt – oder sofort mit ▼ bzw. OK. */
const TAB_DWELL = 650;
const TABP = { t: null, view: null };
function tabPreview(btn) {
  btn.focus({ preventScroll: true });
  $$('.tabbar [data-view]').forEach(b => b.classList.toggle('active', b === btn));
  moveTabInd();
  clearTimeout(TABP.t);
  TABP.view = btn.dataset.view;
  TABP.t = setTimeout(tabCommit, TAB_DWELL);
}
function tabCommit(now) {
  clearTimeout(TABP.t);
  const v = TABP.view;
  TABP.t = null; TABP.view = null;
  if (v && v !== state.view) show(v, !now);
}
/** fromTab: aus der Reiterleiste → erst umschalten und zeichnen lassen, dann den Inhalt bauen (Tasten bleiben flüssig). */
function show(view, fromTab) {
  if (TABP.t) { clearTimeout(TABP.t); TABP.t = null; TABP.view = null; }
  if (view === 'discover') view = 'series';                  // alte Links (Launcher)
  if (view === 'favorites') { view = 'live'; if (favList().length) { state.cat = FAV_CAT; renderLive(); } }
  if (HB.cfgOpen && view !== 'home') closeHeroCfg(false, true);   // Leisten-Einstellungen nur auf der Startseite
  state.view = view;
  const build = () => {
    if (state.view !== view) return;   // inzwischen weitergeblättert
    if (lazyDirty.has(view)) { lazyDirty.delete(view); keepFocus(() => LAZY[view]()); }
    if (view === 'series') loadCatalog('series', false);
    if (view === 'movies') loadCatalog('vod', false);
    if (view === 'search') bgCatalogs();
    if (view === 'sport') { renderSport(); SP.refresh(false); }
    if (view === 'wl' && typeof WLV !== 'undefined') { keepFocus(() => WLV.render()); WL.refreshItems(false).then(() => { if (state.view === 'wl') keepFocus(() => WLV.render()); }).catch(() => {}); }
  };
  if (fromTab) requestAnimationFrame(() => setTimeout(build, 0)); else build();
  setTimeout(markRecs, 1500);
  const tabView = TAB_OF[view] || view;
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  $$('.tabbar [data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === tabView));
  window.scrollTo(0, 0); navY = 0; navYAt = 0;
  EPG.scan();
  updateHeader(); moveTabInd();
  const tab = $(`.tabbar [data-view="${tabView}"]`);
  if (tab && !TAB_OF[view]) tab.focus({ preventScroll: true });
}

/* ================= Player ================= */
const video = $('#video');
let hls = null, tsPlayer = null, engine = null, curUrl = '', failCb = null, playToken = 0, startTimer = null;

/* ---------- Nativer Player (Media3, nur Fire-TV-App) ----------
   Serien/Filme laufen nativ (Dolby-Ton, MKV, alle Spuren). Das <video>-Element bleibt die
   Schnittstelle für die ganze Oberfläche: currentTime, duration, paused … werden umgeleitet. */
const NV = { on: false, t: 0, d: NaN, paused: true, seeking: false, seekAt: 0, tracks: [], subHide: false, lastCue: '' };
window.NV = NV;   // die App ruft window.NV.ev(...) / NV.cue(...) auf
const nvOk = () => { try { return !!(bridge && typeof bridge.nvPlay === 'function') && state.settings.nativeVod !== false; } catch (e) { return false; } };
// Live-TV ebenfalls nativ (ExoPlayer mit großem Puffer) – viel stabiler als hls.js/mpegts.js in der WebView
const nvLiveOk = () => { try { return !!(bridge && typeof bridge.nvPlayLive === 'function') && state.settings.nativeLive !== false; } catch (e) { return false; } };
const liveBuf = () => [1, 2, 3].includes(Number(state.settings.liveBuf)) ? Number(state.settings.liveBuf) : 2;
(() => {
  const P = HTMLMediaElement.prototype, d = n => Object.getOwnPropertyDescriptor(P, n);
  const ct = d('currentTime'), du = d('duration'), pa = d('paused'), se = d('seeking');
  Object.defineProperty(video, 'currentTime', { configurable: true,
    get() { return NV.on ? NV.t : ct.get.call(video); },
    set(v) {
      if (!NV.on) return ct.set.call(video, v);
      NV.t = Math.max(0, Number(v) || 0); NV.seeking = true; NV.seekAt = Date.now();
      bridge.nvSeek(NV.t * 1000);
      video.dispatchEvent(new Event('seeking'));
    } });
  Object.defineProperty(video, 'duration', { configurable: true, get() { return NV.on ? NV.d : du.get.call(video); } });
  Object.defineProperty(video, 'paused', { configurable: true, get() { return NV.on ? NV.paused : pa.get.call(video); } });
  Object.defineProperty(video, 'seeking', { configurable: true, get() { return NV.on ? NV.seeking : se.get.call(video); } });
  video.play = function () { if (!NV.on) return P.play.call(video); NV.paused = false; bridge.nvResume(); return Promise.resolve(); };
  video.pause = function () { if (!NV.on) return P.pause.call(video); NV.paused = true; bridge.nvPause(); };
})();
NV.ev = (type, pos, dur, paused, msg) => {
  if (!NV.on) return;
  if (type !== 'timeupdate') dbg('nv', type, Math.round(pos / 1000), paused ? 'paused' : '', msg || '');
  const stale = NV.seeking && type === 'timeupdate' && Date.now() - NV.seekAt < 4000 && Math.abs(pos / 1000 - NV.t) > 3;
  if (!stale) NV.t = pos / 1000;
  NV.d = dur > 0 ? dur / 1000 : NaN; NV.paused = !!paused;
  if (NV.seeking && (type === 'playing' || (type === 'pause' && paused) || Date.now() - NV.seekAt > 30000)) { NV.seeking = false; video.dispatchEvent(new Event('seeked')); }
  if (type === 'error') { console.warn('Nativer Player:', msg); if (failCb) failCb(); return; }
  if (type === 'subfail') { NV.cue(''); toast('Diese Untertitel kann das Gerät nicht anzeigen – weiter ohne'); return; }
  if (type === 'tracks') {
    try { NV.tracks = JSON.parse(bridge.nvTracks() || '[]'); } catch (e) { NV.tracks = []; }
    const au = NV.tracks.filter(t => t.type === 'audio');
    if (au.length && !au.some(t => t.ok)) toast('Tonspur wird von diesem Gerät nicht unterstützt');
    applyTrackPref();
    if (menuOpen && menuMode === 'tracks') renderMenu();
    return;
  }
  video.dispatchEvent(new Event(type));
};
NV.cue = text => {
  NV.lastCue = text || '';
  const el = $('#nvCue'), t = NV.subHide ? '' : NV.lastCue;
  el.innerHTML = t ? t.split('\n').map(l => `<span>${esc(l)}</span>`).join('<br>') : '';
};
function nvStop() {
  if (!NV.on) return;
  NV.on = false; NV.tracks = [];
  try { bridge.nvStop(); } catch (e) {}
  NV.cue('');
  document.documentElement.classList.remove('nv');
}

function enginesFor(url) {
  const u = url.split('?')[0].toLowerCase();
  if (window.WEBX) { const w = WEBX.engines(u); if (w) return w; }   // Browser-Version (iPad, Laptop)
  if (u.endsWith('.m3u8')) return ['hls', 'ts'];
  if (u.endsWith('.ts')) return ['ts', 'hls'];
  if (/\.(mp4|mkv|webm|mov)$/.test(u)) return ['native'];
  return ['hls', 'ts', 'native'];
}
function stopStream() {
  engine = null; failCb = null;
  nvStop();
  clearTimeout(startTimer);
  if (window.WEBX && WEBX.rxStop) WEBX.rxStop();   // Windows-App: ffmpeg-Wiedergabe beenden
  if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
  if (tsPlayer) { try { tsPlayer.pause(); tsPlayer.unload(); tsPlayer.detachMediaElement(); tsPlayer.destroy(); } catch (e) {} tsPlayer = null; }
  video.pause();
  video.removeAttribute('src');
  video.load();
}
function safePlay(p) { try { const r = p.play(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
/* hls.js (600 KB) und mpegts.js (270 KB) braucht nur der Ausweich-Player – erst laden, wenn nötig
   (bzw. still einige Sekunden nach dem Start), statt den App-Start damit zu bremsen. */
const LIBS = { hls: ['hls.min.js', () => window.Hls], ts: ['mpegts.js', () => window.mpegts] }, libP = {};
function loadLib(name) {
  const L = LIBS[name];
  if (!L || L[1]()) return Promise.resolve();
  return libP[name] || (libP[name] = new Promise(res => {
    const sc = document.createElement('script');
    sc.src = L[0]; sc.onload = sc.onerror = () => res();
    document.head.appendChild(sc);
  }));
}
function startEngine(name, url, fail) {
  if (LIBS[name] && !LIBS[name][1]()) {   // Bibliothek nachladen, dann denselben Versuch starten
    engine = name; failCb = fail;
    const tok = playToken;
    loadLib(name).then(() => { if (tok === playToken && engine === name && failCb === fail) startEngine(name, url, fail); });
    return;
  }
  engine = name; failCb = fail;
  // Nativer Player meldet Fehler selbst und versucht Netzfehler erneut → mehr Zeit lassen (große MKV, Fortsetzen mitten in der Folge)
  startTimer = setTimeout(() => fail(), (name === 'exo' && vod) || name === 'remux' ? 60000 : 20000);
  if (name === 'exo') {
    Object.assign(NV, { on: true, t: 0, d: NaN, paused: false, seeking: false, tracks: [], subHide: trkPref().sub === 'off', lastCue: '' });
    document.documentElement.classList.add('nv');
    try {
      if (vod) {
        try { if (typeof bridge.nvPrefs === 'function') { const tp = trkPref(); bridge.nvPrefs(tp.audio || '', tp.sub || ''); } } catch (e) {}
        bridge.nvPlay(url, 0, 'IPTVSmartersPlayer');
      }
      else bridge.nvPlayLive(url, 'IPTVSmartersPlayer', liveBuf());
    } catch (e) { nvStop(); return fail(); }
  } else if (name === 'hls') {
    if (!window.Hls || !Hls.isSupported()) return fail();
    // Mehr Vorrat und Abstand zur Live-Kante, mehr Wiederholungen bei Aussetzern
    hls = new Hls({
      enableWorker: true, lowLatencyMode: false,
      maxBufferLength: 30, maxMaxBufferLength: 60, backBufferLength: 30,
      liveSyncDurationCount: 3 + liveBuf(), liveMaxLatencyDurationCount: 12,
      manifestLoadingMaxRetry: 4, levelLoadingMaxRetry: 4, fragLoadingMaxRetry: 6
    });
    let mediaFix = 0;
    hls.on(Hls.Events.MANIFEST_PARSED, () => safePlay(video));
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => applyTrackPref());
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => applyTrackPref());
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && mediaFix++ < 2) { try { hls.recoverMediaError(); return; } catch (e) {} }
      fail();
    });
    hls.loadSource(url);
    hls.attachMedia(video);
  } else if (name === 'ts') {
    if (!window.mpegts || !mpegts.getFeatureList().mseLivePlayback) return fail();
    tsPlayer = mpegts.createPlayer({ type: 'mpegts', isLive: !vod, url }, { enableWorker: false, lazyLoad: false, liveBufferLatencyChasing: false, enableStashBuffer: true, stashInitialSize: 1024 * 1024 });
    tsPlayer.on(mpegts.Events.ERROR, () => fail());
    tsPlayer.attachMediaElement(video);
    tsPlayer.load();
    safePlay(tsPlayer);
  } else if (name === 'remux' && window.WEBX && WEBX.rxStart) {   // Windows-App: Serien & Filme über ffmpeg
    const tok = playToken;
    WEBX.rxStart(video, url, () => tok === playToken && engine === 'remux').catch(() => { if (tok === playToken && engine === 'remux') fail(); });
  } else if (name.startsWith('alt-') && window.WEBX) {   // Browser: andere Variante derselben Folge beim Anbieter (z. B. HLS statt MKV)
    engine = 'native';
    video.src = WEBX.alt(url, name.slice(4));
    safePlay(video);
  } else {
    video.src = url;
    safePlay(video);
  }
}
/* ---------- Auto-Reconnect ---------- */
// Bricht ein laufender Stream ab (Fehler, Hänger, Netz weg), wird still neu verbunden –
// mit wachsenden Pausen; Serien/Filme setzen an derselben Stelle fort.
const RC = { url: '', played: false, loadPlayed: false, tries: 0, rounds: 0, eng: null, timer: null, waiting: false, dead: false,
  resumeAt: 0, lastT: -1, lastMove: 0, MAX: 6, WAIT: [1, 2, 4, 8, 15, 30], STALL: 15000 };
function loadStream(url, keep) {
  if (menuOpen) closeMenu();
  clearTimeout(RC.timer);
  RC.waiting = false; RC.dead = false;
  if (window.WEBX) url = WEBX.streamUrl(url);
  if (window.WEBX && !keep && WEBX.handoff(url)) { stopStream(); RC.url = url; RC.dead = true; return; }   // iPad: MKV direkt in VLC
  if (!keep) Object.assign(RC, { url, played: false, tries: 0, rounds: 0, eng: null, resumeAt: 0 });
  RC.loadPlayed = false; RC.lastT = -1; RC.lastMove = Date.now();
  stopStream();
  const token = ++playToken;
  let list = enginesFor(url);
  // Serien & Filme: nur nativ. Der WebView-Ausweich-Player spielt MKV meist ohne Ton (kein Dolby) und ohne Spurwahl –
  // lieber neu versuchen bzw. eine klare Meldung als ein stummes Bild.
  if (vod && nvOk()) list = ['exo'];
  else if (!vod && nvLiveOk()) list = ['exo', ...list];   // Live-TV: zuerst nativ (großer Puffer)
  else if (keep && RC.eng) list = [RC.eng, ...list.filter(x => x !== RC.eng)];   // zuerst die Engine, die schon lief
  let tries = list.map(e => [e, url]);   // [Engine, Adresse]
  const next = () => {
    if (token !== playToken) return;
    const t = tries.shift();
    stopStream();
    if (!t) return streamFailed(url);
    const [e, u] = t;
    curUrl = u;
    let done = false;
    startEngine(e, u, () => {
      if (done || token !== playToken) return;
      done = true;
      if (RC.loadPlayed) return reconnect('Verbindung unterbrochen');   // lief schon → neu verbinden statt Engine wechseln
      next();
    });
  };
  if (!keep) setStatus('Lädt …');
  // Browser auf https-Seite + Anbieter-Stream über http: Chrome blockiert das (Mixed Content) →
  // zuerst die https-Variante beim Anbieter versuchen, danach die Original-Adresse
  if (window.WEBX && WEBX.mixed(url)) {
    WEBX.secure(url).then(s => {
      if (token !== playToken) return;
      if (s) {
        const sec = (enginesFor(s).length ? enginesFor(s) : list).map(e => [e, s]);
        tries = WEBX.prefersHttp(url) ? tries.concat(sec) : sec.concat(tries);
      }
      next();
    });
    return;
  }
  next();
}
/** Keine Engine konnte starten. */
function streamFailed(url) {
  if (RC.played) return reconnect('Verbindung unterbrochen');
  const ch = !vod && currentId ? byId(currentId) : null;
  // Browser ohne HEVC: UHD-Sender gleich durch die FHD/HD-Variante ersetzen
  const alt = window.WEBX && ch ? WEBX.uhdAlt(ch, state.channels) : null;
  if (alt) { toast('UHD (HEVC) kann dieser Browser nicht – spiele ' + alt.name); openPlayer(alt.id); return; }
  if (RC.rounds < 1) {   // z. B. Anbieter meldet kurz „max. Verbindungen“ beim schnellen Umschalten
    RC.rounds++;
    setStatus('Erneuter Versuch …');
    const tok = playToken;
    RC.timer = setTimeout(() => { if (playerOpen && tok === playToken && RC.url === url) loadStream(url, true); }, 2000);
    return;
  }
  stopStream();
  RC.dead = true;
  setStatus((window.WEBX && WEBX.failHint(url, ch && ch.name)) || 'Stream nicht abspielbar – OK für neuen Versuch');
}
function reconnect(reason) {
  if (!playerOpen || !RC.url || RC.waiting) return;
  dbg('reconnect', reason, 't', Math.round(video.currentTime || 0));
  const n = ++RC.tries;
  if (vod && video.currentTime > 1) RC.resumeAt = video.currentTime;
  playToken++;   // laufende Versuche abbrechen
  stopStream();
  if (n > RC.MAX) { RC.dead = true; setStatus('Verbindung verloren – OK für neuen Versuch'); return; }
  const wait = RC.WAIT[Math.min(n, RC.WAIT.length) - 1] * 1000, url = RC.url, tok = playToken;
  RC.waiting = true;
  setStatus(`${reason} – neuer Versuch in ${wait / 1000} s (${n}/${RC.MAX})`);
  RC.timer = setTimeout(() => {
    if (!playerOpen || tok !== playToken || RC.url !== url) return;
    setStatus('Verbinde neu …');
    loadStream(url, true);
  }, wait);
}
function retryNow() {
  if (!RC.url) return;
  clearTimeout(RC.timer);
  RC.tries = 0; RC.rounds = 0;
  setStatus('Verbinde neu …');
  loadStream(RC.url, true);
}
// Hänger erkennen: Wiedergabe läuft, aber die Zeit bewegt sich nicht mehr
setInterval(() => {
  if (!playerOpen || !RC.loadPlayed || RC.waiting || RC.dead || video.paused || video.seeking && vod) return;
  const t = video.currentTime;
  if (t !== RC.lastT) { RC.lastT = t; RC.lastMove = Date.now(); return; }
  if (Date.now() - RC.lastMove > (vod ? 40000 : RC.STALL)) reconnect('Stream hängt');
}, 1000);
window.addEventListener('online', () => { if (playerOpen && (RC.waiting || RC.dead)) retryNow(); });
window.addEventListener('offline', () => { if (playerOpen && RC.loadPlayed && !vod) setStatus('Keine Internetverbindung …'); });
function setStatus(t) { $('#status').textContent = t; }
const osdEl = () => vod ? $('#vosd') : $('#osd');
const osdShown = () => !osdEl().classList.contains('hide');
function showOsd() {
  const o = osdEl();
  if (clistOpen) { o.classList.add('hide'); return; }
  o.classList.remove('hide');
  clearTimeout(osdTimer);
  if (vod) renderVosd();
  osdTimer = setTimeout(hideOsdSoon, 4500);
  checkSkip();
}
/* Live-Leiste unten: ◀▶ wandert durch die Knöpfe, solange sie sichtbar ist.
   Ist sie ausgeblendet, öffnet ◀ wie gewohnt direkt die Senderliste, ▶ blendet die Leiste ein. */
let osdSel = -1;
function osdBtns() { return $$('#osdBtns [data-osd]'); }
function markOsd() { osdBtns().forEach((b, i) => b.classList.toggle('kf', i === osdSel)); }
function liveOsdKey(e) {
  const k = e.key, shown = osdShown();
  if (k !== 'ArrowLeft' && k !== 'ArrowRight' && !(osdSel >= 0 && ['Enter', ' '].includes(k))) return false;
  e.preventDefault();
  if (k === 'Enter' || k === ' ') {
    const b = osdBtns()[osdSel];
    if (b) b.click();
    if (playerOpen && !clistOpen && !menuOpen) showOsd();
    return true;
  }
  const n = osdBtns().length;
  if (!shown) {
    if (k === 'ArrowLeft') { openClist(); return true; }
    osdSel = 1; markOsd(); showOsd(); return true;   // ▶: Leiste mit „Favorit“ vorausgewählt
  }
  if (osdSel < 0) osdSel = 1;
  else osdSel = Math.max(0, Math.min(n - 1, osdSel + (k === 'ArrowRight' ? 1 : -1)));
  markOsd(); showOsd();
  return true;
}
/** Ausblenden – nicht beim Spulen und (wie bei Netflix) nicht im Pause-Zustand. */
function hideOsdSoon() {
  clearTimeout(osdTimer);
  if (!vod) { osdSel = -1; markOsd(); }
  if (vod && (SC.on || video.paused)) { osdTimer = setTimeout(hideOsdSoon, 4500); return; }
  osdEl().classList.add('hide');
  if (vod) { VC.zone = skipKind ? 'skip' : 'bar'; renderVosd(); }
  checkSkip();
}
function openPlayer(id) {
  const ch = byId(id);
  if (!ch) return;
  if (state.settings.vpnReq && bridge) {
    const v = vpn();
    if (v && v.installed && !v.active) { toast('Kein VPN – ProtonVPN wird geöffnet'); setTimeout(() => bridge.openVpn(), 900); return; }
  }
  enterPlayer();
  setVod(null);
  currentId = id;
  state.recent = [id, ...state.recent.filter(x => x !== id)].slice(0, 12);
  persist();
  $('#pTitle').textContent = ch.name;
  $('#pGroup').textContent = ch.group;
  $('#pFav').innerHTML = ICO.x(isFav(id) ? 'starOn' : 'star') + 'Favorit';
  $('#pLogo').innerHTML = ch.logo ? `<img src="${esc(ch.logo)}" alt="" onerror="this.remove()">` : esc(initials(ch.name));
  EPG.want(ch, true);
  renderOsdEpg();
  loadStream(ch.url);
  showOsd();
}
function enterPlayer() {
  if (playerOpen) return;
  playerFocus = document.activeElement;
  playerOpen = true;
  pushOverlay('player');
  $('#player').classList.add('open');
  if (document.activeElement) document.activeElement.blur();
}
/* ---------- Serienfolgen (VOD) ---------- */
function setVod(v) {
  hideSkip();
  scrubCancel(); VC.zone = 'bar';
  $('#vosd').classList.add('hide');
  if (vod && vod !== v) settleBurst(true);
  if (vod && vod !== v) saveVodPos();
  vod = v;
  $('#player').classList.toggle('vod', !!v);
  $('#pProg').classList.toggle('hidden', !v);
  if (v) $('#pEpg').classList.add('hidden');
  $('#pFav').classList.toggle('hidden', !!v);
}
/** ctx = Herkunft für „Weiterschauen“: { acc, sid, img, src } */
function openVod(list, idx, show, ctx) {
  const ep = list[idx];
  if (!ep) return;
  if (state.settings.vpnReq && bridge) {
    const v = vpn();
    if (v && v.installed && !v.active) { toast('Kein VPN – ProtonVPN wird geöffnet'); setTimeout(() => bridge.openVpn(), 900); return; }
  }
  enterPlayer();
  setVod({ list, idx, show, ep, ctx: ctx || null, resumed: false, synced: false, segs: [], segReady: false, used: {}, hid: {}, burst: null });
  currentId = null;
  $('#pTitle').textContent = ep.movie ? (ctx && ctx.name) || show : `${ep.num}. ${ep.title}`;
  $('#pGroup').textContent = ep.movie ? 'Film' + (ctx && ctx.src ? ' · ' + ctx.src : '') : `${(ctx && ctx.name) || show} · Staffel ${ep.season}`;
  $('#pLogo').textContent = ep.movie ? 'FILM' : `S${ep.season}`;
  $('#vHead').innerHTML = ep.movie ? `<b>${esc((ctx && ctx.name) || show)}</b>`
    : `<b>${esc((ctx && ctx.name) || show)}</b><small>Staffel ${esc(ep.season)} · Folge ${esc(ep.num)} · ${esc(ep.title)}</small>`;
  $('#vTitle').innerHTML = ''; $('#vMarks').innerHTML = ''; vMarkSig = '';
  updateProg();
  loadStream(ep.url);
  showOsd();
  if (!ep.movie && list.length === 1) { const v = vod; setTimeout(() => ensureNext(v).then(() => { if (vod === v) renderVosd(); }), 3000); }
}
function saveVodPos(asDone) {
  asDone = asDone || !!(vod && vod.doneMark);
  if (!vod || !video.duration || !isFinite(video.duration) || (video.currentTime < 5 && !asDone)) return;
  const e = vod.ep, c = vod.ctx;
  VP.set(e.id, asDone ? video.duration : video.currentTime, video.duration, c ? {
    show: (c && c.name) || vod.show, movie: !!e.movie, season: e.season, num: e.num, title: e.title, url: e.url, img: c.img || '', eimg: e.img || '', acc: c.acc, sid: c.sid, src: c.src || '', tmdb: c.tmdb || '',
    next: e.movie ? null : nextOf(vod.list[vod.idx + 1])
  } : null);
}
/** Browser/VLC: Folge ohne eigene Wiedergabe als gesehen markieren (Fortschritt, Weiterschauen, Watchlist). */
function markVodDone(v) {
  if (!v) return;
  const e = v.ep, c = v.ctx, old = VP.get(e.id);
  const d = e.dur || (old && old.dur) || (e.movie ? 7200 : 2700);
  VP.set(e.id, d, d, c ? {
    show: c.name || v.show, movie: !!e.movie, season: e.season, num: e.num, title: e.title, url: e.url, img: c.img || '', eimg: e.img || '', acc: c.acc, sid: c.sid, src: c.src || '', tmdb: c.tmdb || '',
    next: e.movie ? null : nextOf(v.list[v.idx + 1])
  } : null);
  v.doneMark = true;
  if (!v.synced) syncWatched(v);
  try { SYNC.run(false); } catch (x) {}
}
/** Knöpfe unter „In VLC öffnen“: next = gleich die nächste Folge in VLC starten. */
window.extDone = next => {
  const v = vod;
  if (!v) return;
  markVodDone(v);
  if (next && hasNext(v)) { toast('✓ Gesehen – nächste Folge'); playNextOrClose(v, true); }
  else if (next) { toast('✓ Gesehen – lade nächste Folge …'); playNextOrClose(v, true); }
  else { toast('✓ Als gesehen markiert'); closePlayer(); }
};
const nextOf = n => n ? { id: n.id, season: n.season, num: n.num, title: n.title, url: n.url, dur: n.dur || 0, img: n.img || '' } : null;
/** Ältere Einträge: nächste Folge beim Anbieter nachschlagen (im Hintergrund). */
let nextBusy = false;
async function fillNext() {
  if (nextBusy) return;
  const ids = VP.needNext().slice(0, 6);
  if (!ids.length) return;
  nextBusy = true;
  let changed = false;
  for (const id of ids) {
    const v = VP.get(id), acc = XS.accounts().find(a => a.key === v.m.acc);
    if (!acc) { v.m.next = null; changed = true; continue; }
    try {
      const all = (await XS.info(acc, v.m.sid)).seasons.flatMap(s => s.eps), i = all.findIndex(e => e.id === id);
      v.m.next = i >= 0 ? nextOf(all[i + 1]) : null;
      changed = true;
    } catch (e) {}
  }
  nextBusy = false;
  if (changed) { VP.save(); VP.share(); if (!playerOpen) keepFocus(renderHome); }
}
/* ---------- Intro, Rückblick, Abspann überspringen ---------- */
// Quellen: TheIntroDB → selbst gelernt pro Serie → Faustregel (siehe skip.js)
// Reihenfolge der Quellen: Kapitelmarken im Stream → TheIntroDB → selbst gemerktes Intro-Ende (pro Serie) → gelernt → Faustregel
// Faustregel-Sprung (Standard +85 s) und Button-Timeout sind im Player-Zahnrad einstellbar (PS.jump, PS.hide)
// AUTO_NEXT: Sekunden bis „Nächste Folge“ automatisch ausgelöst wird (Auto-Play)
const INTRO_WINDOW = 300, LEARN_MARGIN = 4, AUTO_NEXT = 10, MARK_WINDOW = 150;
let skipKind = null, skipSeg = null, skipTimer = null, skipShownAt = 0, autoTimer = null, autoLeft = 0;
/* Wiedergabe-Einstellungen (Zahnrad im Player): off = ausgeblendet, show = Button, auto = automatisch */
const PS = {
  KEY: 'streamtv.playback', p: null,
  DEF: { intro: 'show', next: 'auto', jump: 85, hide: 10 },
  get() {
    if (!this.p) {
      try { this.p = { ...this.DEF, ...JSON.parse(localStorage.getItem(this.KEY) || '{}') }; } catch (e) { this.p = { ...this.DEF }; }
      if (!this.p.recap) this.p.recap = this.p.intro;   // V2: Rückblick eigener Schalter, übernimmt die bisherige Intro-Einstellung
    }
    return this.p;
  },
  set(k, v) { this.get()[k] = v; try { localStorage.setItem(this.KEY, JSON.stringify(this.p)); } catch (e) {} }
};
const segMode = seg => PS.get()[seg.kind === 'outro' ? 'next' : seg.kind === 'recap' ? 'recap' : 'intro'];
const introJump = () => Number(PS.get().jump) || 85;
const outroLen = d => Math.max(60, Math.min(150, d * 0.04));
/** Schlüssel zum Lernen: TMDB-Serie, sonst Anbieter-Serie. */
const serKey = v => !v || v.ep.movie ? null : v.ctx && v.ctx.tmdb ? v.ctx.tmdb : v.ctx && v.ctx.acc ? 'xs:' + v.ctx.acc + '|' + v.ctx.sid : 'show:' + v.show;
async function loadSegments(v) {
  const d = video.duration;
  if (!isFinite(d) || d <= 0 || v.segLoading || v.segReady) return;
  v.segLoading = true;
  try { await loadSegs(v, d); } finally { v.segLoading = false; }
}
async function loadSegs(v, d) {
  const t = v.ctx && v.ctx.tmdb ? String(v.ctx.tmdb).split(':') : null;
  const db = t && Number(t[1]) > 0 ? await SK.fromDb(t[0] === 'movie' ? 'movie' : 'tv', Number(t[1]), v.ep.season, v.ep.num, d) : null;
  if (vod !== v) return;
  const L = SK.learned(serKey(v)), mark = SK.marked(serKey(v)), ch = chapterSegs(d), segs = [];
  if (ch) {   // 1. Kapitelmarken aus der Quelle haben Vorrang
    if (ch.recap) segs.push({ kind: 'recap', from: ch.recap.s, to: ch.recap.e, target: ch.recap.e, src: 'chap' });
    if (ch.intro) segs.push({ kind: 'intro', from: ch.intro.s, to: ch.intro.e, target: ch.intro.e, src: 'chap' });
    if (ch.credits) segs.push({ kind: 'outro', from: ch.credits.s, to: ch.credits.e < d - 10 ? ch.credits.e : d, target: ch.credits.e < d - 10 ? ch.credits.e : null, src: 'chap' });
  }
  const has = k => segs.some(x => x.kind === k);
  if (!has('recap') && db && db.recap && db.recap.e && db.recap.e < d * 0.5) segs.push({ kind: 'recap', from: db.recap.s, to: db.recap.e, target: db.recap.e, src: 'db' });
  const dbIntro = db && db.intro && db.intro.e && db.intro.e - db.intro.s <= 300 && db.intro.e < d * 0.5 ? db.intro : null;
  if (has('intro')) {}
  else if (dbIntro) segs.push({ kind: 'intro', from: dbIntro.s, to: dbIntro.e, target: dbIntro.e, src: 'db' });
  else if (!v.ep.movie && mark && mark < d * 0.5) segs.push({ kind: 'intro', from: Math.max(0, mark - MARK_WINDOW), to: mark, target: mark, src: 'mark' });
  else if (!v.ep.movie && L.intro) segs.push({ kind: 'intro', from: Math.max(0, L.intro.s - 10), to: L.intro.e, target: Math.max(L.intro.s, L.intro.e - LEARN_MARGIN), start: L.intro.s, src: 'learn' });
  else if (!v.ep.movie && d > 180) segs.push({ kind: 'intro', from: 0, to: Math.min(INTRO_WINDOW, d * 0.3), target: null, src: 'auto' });
  if (has('outro')) {}
  else if (db && db.credits && db.credits.s > d * 0.5) {
    const post = db.credits.e && db.credits.e < d - 10;   // Szene nach dem Abspann
    segs.push({ kind: 'outro', from: db.credits.s, to: post ? db.credits.e : d, target: post ? db.credits.e : null, src: 'db' });
  } else if (L.outro && !v.ep.movie && L.outro < d * 0.5) segs.push({ kind: 'outro', from: d - L.outro, to: d, target: null, src: 'learn' });
  else if (d > 120) segs.push({ kind: 'outro', from: d - outroLen(d), to: d, target: null, src: 'auto' });
  v.segs = segs; v.segReady = true;
  // Fortgesetzt hinter Intro/Rückblick → dafür nicht mehr fragen
  if (v.startAt > 0) for (const sg of segs) if (sg.kind !== 'outro' && v.startAt > sg.from + 2) v.used[sg.kind] = true;
  checkSkip();
}
/** Kapitelmarken des Streams (WebVTT-Kapitel, im Browser-Player): „Intro“, „Vorspann“, „Rückblick“, „Abspann“ … */
function chapterSegs(d) {
  if (NV.on) return null;   // nativer Player liefert keine Kapitel
  try {
    const out = {};
    for (const tr of video.textTracks || []) {
      if (tr.kind !== 'chapters') continue;
      if (tr.mode === 'disabled') tr.mode = 'hidden';
      for (const c of tr.cues || []) {
        const n = String(c.text || c.id || '').toLowerCase(), s = c.startTime, e = c.endTime;
        if (!(e > s)) continue;
        if (!out.intro && /intro|opening|vorspann|titelsequenz/.test(n) && e < d * 0.5) out.intro = { s, e };
        else if (!out.recap && /recap|previously|rückblick|zuvor/.test(n) && e < d * 0.5) out.recap = { s, e };
        else if (!out.credits && /credits|abspann|ending|outro/.test(n) && s > d * 0.5) out.credits = { s, e };
      }
    }
    return out.intro || out.recap || out.credits ? out : null;
  } catch (e) { return null; }
}
/** „Intro-Ende merken“: aktuelle Stelle als Intro-Ende der Serie speichern – gilt für alle Folgen. */
function markIntro() {
  if (!vod || vod.ep.movie) { toast('Intro-Ende lässt sich nur bei Serien merken'); return; }
  const t = video.currentTime || 0, d = isFinite(video.duration) ? video.duration : 0;
  if (t < 15 || (d && t > Math.min(900, d * 0.5))) { toast('Bitte direkt am Ende des Intros drücken (in der ersten Hälfte der Folge)'); return; }
  SK.mark(serKey(vod), t);
  vod.segs = (vod.segs || []).filter(x => x.kind !== 'intro').concat([{ kind: 'intro', from: Math.max(0, t - MARK_WINDOW), to: t, target: t, src: 'mark' }]);
  vod.used.intro = true;
  if (skipKind === 'intro') hideSkip();
  toast(`Intro-Ende bei ${fmtTime(t)} gemerkt – gilt für alle Folgen dieser Serie`);
  renderVosd();
}
function showSkip(seg) {
  const b = $('#pSkip');
  if (seg.kind === 'outro' && SLEEP.ep) { if (vod) vod.used.outro = true; sleepFire(); return; }
  skipSeg = seg; skipKind = seg.kind; skipShownAt = Date.now();
  // Automatisch überspringen – nur mit bekanntem Ende (TheIntroDB/gelernt), nie bei der Faustregel
  if (seg.kind !== 'outro' && seg.src !== 'auto' && segMode(seg) === 'auto') {
    // gelerntes Intro: erst am tatsächlichen Intro-Beginn springen (der Button erscheint 10 s früher)
    if (seg.start != null && (video.currentTime || 0) < seg.start) { skipSeg = null; skipKind = null; return; }
    toast(seg.kind === 'intro' ? 'Intro übersprungen' : 'Rückblick übersprungen');
    doSkip(true);
    return;
  }
  const next = seg.kind === 'outro' && seg.target == null && hasNext(vod);
  // Folgenliste unvollständig (z. B. „Weiterschauen“ ohne geladene Serie) → nächste Folge nachladen, Button dann umbeschriften
  if (seg.kind === 'outro' && seg.target == null && !next && vod && !vod.ep.movie) {
    const v = vod;
    ensureNext(v).then(ok => { if (ok && vod === v && skipSeg === seg) { skipSeg = null; showSkip(seg); } });
  }
  const autoNext = next && segMode(seg) === 'auto';
  b.innerHTML = seg.kind === 'intro' ? 'Intro überspringen'
    : seg.kind === 'recap' ? 'Rückblick überspringen'
    : next ? (autoNext ? nextLabel(AUTO_NEXT) : 'Nächste Folge') : 'Abspann überspringen';
  b.dataset.src = seg.src;
  clearTimeout(b._out); b.classList.remove('hidden', 'out');
  if (vod && VC.zone !== 'btns' && !SC.on) VC.zone = 'skip';
  if (vod) renderVosd();
  clearTimeout(skipTimer);
  // Intro/Rückblick: nie automatisch springen – nur ausblenden (▲▼ zeigt ihn wieder)
  const hideS = Number(PS.get().hide);
  if (seg.kind !== 'outro' && hideS > 0) skipTimer = setTimeout(() => { if (vod && skipSeg === seg) { vod.hid[seg.kind] = true; hideSkip(); } }, hideS * 1000);
  clearInterval(autoTimer);
  if (autoNext) startAutoNext(seg);
}
const nextLabel = n => `Nächste Folge in ${n} s`;
/** Auto-Play: „Nächste Folge“ nach AUTO_NEXT Sekunden selbst auslösen (pausiert mit dem Video). */
function startAutoNext(seg) {
  autoLeft = AUTO_NEXT;
  autoTimer = setInterval(() => {
    if (!vod || skipSeg !== seg) { clearInterval(autoTimer); return; }
    if (video.paused || menuOpen || SC.on) return;
    autoLeft--;
    if (autoLeft <= 0) { clearInterval(autoTimer); dbg('auto-next'); doSkip(); }
    else $('#pSkip').innerHTML = nextLabel(autoLeft);
  }, 1000);
}
function hideSkip() {
  clearTimeout(skipTimer); clearInterval(autoTimer);
  skipKind = null; skipSeg = null;
  const b = $('#pSkip');
  if (!b.classList.contains('hidden')) { b.classList.add('out'); clearTimeout(b._out); b._out = setTimeout(() => { if (!skipKind) b.classList.add('hidden'); }, 300); }
  if (typeof VC !== 'undefined' && VC.zone === 'skip') { VC.zone = 'bar'; if (vod) renderVosd(); }
}
function checkSkip() {
  if (!vod || menuOpen || !vod.segReady) return;
  const t = video.currentTime || 0;
  const cur = vod.segs.filter(s => t >= s.from && t < s.to - 1 && !vod.used[s.kind] && !vod.hid[s.kind] && segMode(s) !== 'off').sort((a, b) => b.from - a.from)[0] || null;
  if (cur && skipSeg !== cur) showSkip(cur);
  else if (!cur && skipSeg) hideSkip();
}
/** ▲▼: ausgeblendeten „Intro/Rückblick überspringen“-Button wieder einblenden. true = wieder da. */
function reshowSkip() {
  if (!vod || !vod.segReady || skipSeg) return false;
  const t = video.currentTime || 0;
  const seg = vod.segs.find(s => s.kind !== 'outro' && segMode(s) !== 'off' && vod.hid[s.kind] && !vod.used[s.kind] && t >= s.from && t < s.to - 1);
  if (!seg) return false;
  delete vod.hid[seg.kind];
  showSkip(seg);
  VC.zone = 'skip';
  return true;
}
function seekTo(abs) {
  dbg('seekTo', Math.round(abs), 'dur', video.duration, 'seeking', video.seeking);
  if (!vod || !isFinite(video.duration)) return;
  video.currentTime = Math.max(0, Math.min(video.duration - 2, abs));
  updateProg();
}
/** Spulen merken, um daraus das Intro einer Serie zu lernen. */
function noteSeek(from, to, src) {
  if (!vod || vod.ep.movie) return;
  const b = vod.burst, win = b && b.src !== 'user' ? 15000 : 4000;
  if (b && Date.now() - b.at < win) { b.to = to; b.at = Date.now(); if (!src) b.adjusted = true; }
  else vod.burst = { from, to, at: Date.now(), src: src || 'user', adjusted: false };
}
function settleBurst(force) {
  const b = vod && vod.burst;
  if (!b || (!force && Date.now() - b.at < SK.SETTLE)) return;
  vod.burst = null;
  const dbIntro = (vod.segs || []).some(s => s.kind === 'intro' && s.src === 'db');
  const net = b.to - b.from;
  const d = isFinite(video.duration) ? video.duration : 0;
  // Intro: 30 s bis 3 Min. Sprung, Ende in den ersten 15 Min. und im ersten Drittel der Folge
  if (dbIntro || !d || net < 30 || net > 180 || b.to > Math.min(900, d * 0.3)) return;
  if (b.src === 'user' || b.adjusted) SK.learnIntro(serKey(vod), b.from, b.to);
}
/** Am Ende abgebrochen bzw. zur nächsten Folge gesprungen → Abspann-Beginn lernen. */
function noteOutro(v) {
  if (!v || v.ep.movie || !isFinite(video.duration)) return;
  const d = video.duration, P = video.currentTime || 0, off = d - P;
  if ((v.segs || []).some(s => s.kind === 'outro' && s.src === 'db')) return;
  if (P / d >= 0.85 && off >= 15 && off <= 600) SK.learnOutro(serKey(v), off);
}
const dbg = (...a) => { try { console.log('[player]', ...a); } catch (e) {} };
function doSkip(quiet) {
  const seg = skipSeg;
  dbg('skip', seg && seg.kind, seg && seg.src, 'at', Math.round(video.currentTime || 0), 'nv', NV.on);
  hideSkip();
  if (!vod || !seg) return;
  vod.used[seg.kind] = true;
  if (seg.kind !== 'outro' || seg.target != null) {
    const from = video.currentTime || 0, to = seg.target != null ? seg.target : from + introJump();
    seekTo(to);
    if (seg.kind === 'intro' && (seg.src === 'auto' || seg.src === 'learn')) noteSeek(from, to, 'btn');
    if (!quiet) showOsd();
    return;
  }
  // Abspann: zu spät erschienener Button → tatsächlichen Beginn lernen
  if (seg.src !== 'db' && Date.now() - skipShownAt > 5000) noteOutro(vod);
  vod.doneMark = true;
  saveVodPos(true);
  if (!vod.synced) syncWatched(vod);
  playNextOrClose(vod, true);
}
const hasNext = v => !!v && !v.ep.movie && v.idx + 1 < v.list.length;
/** Fehlt die nächste Folge in der Liste, komplette Serie beim Anbieter nachladen (Rückfall: gemerkte nächste Folge). */
async function ensureNext(v) {
  if (!v || v.ep.movie) return false;
  if (hasNext(v)) return true;
  if (v.nextBusy) return v.nextBusy;
  return (v.nextBusy = (async () => {
    const c = v.ctx || {}, acc = c.acc && XS.accounts().find(a => a.key === c.acc);
    if (acc && c.sid) {
      try {
        const info = await Promise.race([XS.info(acc, c.sid), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 12000))]);
        const all = info.seasons.flatMap(s => s.eps), i = all.findIndex(e => e.id === v.ep.id);
        if (i >= 0 && i + 1 < all.length) { v.list = all; v.idx = i; return true; }
        if (i >= 0) return false;   // wirklich letzte Folge
      } catch (e) {}
    }
    const pe = VP.get(v.ep.id), n = pe && pe.m && pe.m.next;
    if (n && n.url && !hasNext(v)) { v.list = [v.ep, { ...n, plot: '' }]; v.idx = 0; return true; }
    return hasNext(v);
  })().finally(() => { v.nextBusy = null; }));
}
/** Am Ende / „Nächste Folge“: nächste Folge abspielen, sonst Player schließen. */
async function playNextOrClose(v, force) {
  if (!v.ep.movie && !hasNext(v)) {
    toast('Lade nächste Folge …');
    await ensureNext(v);
    if (vod !== v || !playerOpen) return;
  }
  if (hasNext(v) && (force || PS.get().next === 'auto')) { if (!force) toast('Nächste Folge'); openVod(v.list, v.idx + 1, v.show, v.ctx); }
  else closePlayer();
}
$('#pSkip').addEventListener('click', e => { e.stopPropagation(); doSkip(); });
/* Position des Buttons an die Leiste koppeln (CSS „~“ wird von der WebView nach dem Ausblenden nicht immer neu berechnet) */
function syncSkipPos() {
  const b = $('#pSkip');
  b.classList.toggle('up-v', !!vod && !$('#vosd').classList.contains('hide'));
  b.classList.toggle('up-l', !vod && !$('#osd').classList.contains('hide'));
}
new MutationObserver(syncSkipPos).observe($('#vosd'), { attributes: true, attributeFilter: ['class'] });
new MutationObserver(syncSkipPos).observe($('#osd'), { attributes: true, attributeFilter: ['class'] });
new MutationObserver(syncSkipPos).observe($('#player'), { attributes: true, attributeFilter: ['class'] });

/* ---------- Watchlist-Sync (ab 90 % gesehen) ---------- */
/** TMDB-ID zu einem Anbieter-Titel suchen, z. B. „The Terminal List (2022) (US) (DIE ABSCHUSSLISTE)“. */
const tmdbGuess = {};
async function guessTmdb(show, movie) {
  const raw = cleanName(String(show || ''));
  const year = (raw.match(/\((19|20)\d{2}\)/) || [])[0];
  const base = raw.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  const k = (movie ? 'm:' : 't:') + base.toLowerCase();
  if (k in tmdbGuess) return tmdbGuess[k];
  if (!base || !TM.key()) return null;
  const type = movie ? 'movie' : 'tv';
  try {
    const j = await TM.get('/search/' + type, { query: base, include_adult: 'false', ...(year ? { [movie ? 'year' : 'first_air_date_year']: year.slice(1, 5) } : {}) });
    const list = TM.picks(j, type);
    const want = XS.norm(base);
    const p = list.find(x => XS.norm(x.title) === want || XS.norm(x.orig) === want) || list[0] || null;
    return (tmdbGuess[k] = p ? type + ':' + p.id : null);
  } catch (e) { return null; }
}
/** Fehlende TMDB-ID an Weiterschauen-Einträgen derselben Serie nachtragen. */
function rememberTmdb(acc, sid, tmdb) {
  const all = VP.all(); let n = 0;
  for (const id in all) { const m = all[id].m; if (m && m.acc === acc && m.sid === sid && !m.tmdb) { m.tmdb = tmdb; n++; } }
  if (n) VP.save();
}
/** Bereits fertig geschaute Folgen ohne Watchlist-Eintrag nachträglich übertragen (einmal pro Folge). */
let backfillBusy = false;
async function backfillWatched() {
  if (backfillBusy || !WL.connected || !TM.key()) return;
  backfillBusy = true;
  let n = 0;
  try {
    const all = VP.all();
    const ids = Object.keys(all).filter(id => all[id].m && !all[id].m.wl && VP.done(id)).sort((a, b) => all[a].at - all[b].at);
    for (const id of ids) {
      const e = all[id], m = e.m;
      let tm = m.tmdb;
      if (!tm) { tm = await guessTmdb(m.show, m.movie); if (tm) rememberTmdb(m.acc, m.sid, tm); }
      if (!tm) { m.wl = 'none'; continue; }
      const t = String(tm).split(':');
      try {
        await WL.markWatched(t[0] === 'movie' ? 'movie' : 'tv', Number(t[1]), Number(m.season) || 0, Number(m.num) || 0);
        m.wl = 1; n++;
      } catch (err) { break; }
    }
    VP.save();
    if (n) { toast(`✓ Watchlist: ${n} gesehene Folge${n > 1 ? 'n' : ''} nachgetragen`); renderHome(); }
  } finally { backfillBusy = false; }
}

async function syncWatched(v) {
  v.synced = true;
  ST.done(v);
  if (!WL.connected) return;
  if (v.ctx && !v.ctx.tmdb) {   // Anbieter-Titel ohne TMDB-ID: per Name suchen
    const tm = await guessTmdb(v.ctx.name || v.show, !!v.ep.movie);
    if (tm) { v.ctx.tmdb = tm; rememberTmdb(v.ctx.acc, v.ctx.sid, tm); }
  }
  const t = v.ctx && v.ctx.tmdb ? String(v.ctx.tmdb).split(':') : null;
  if (!t || !t[1]) return;
  const job = { type: t[0] === 'movie' ? 'movie' : 'tv', id: Number(t[1]), season: Number(v.ep.season) || 0, num: Number(v.ep.num) || 0 };
  try {
    const st = await WL.markWatched(job.type, job.id, job.season, job.num);
    const pe = VP.get(v.ep.id); if (pe && pe.m) { pe.m.wl = 1; VP.save(); }
    // bewusst keine Meldung – würde beim Schauen (ab 90 %) oben ins Bild ploppen
  } catch (e) {
    WL.queue(job);   // wird still später übertragen
  }
}
/* ---------- Weiterschauen ---------- */
let resumeBusy = false;
async function playResume(id) {
  const v = VP.entry(id);
  if (!v || !v.m || resumeBusy) return;
  const m = v.m;
  let list = [{ id, num: m.num, season: m.season, title: m.title, url: m.url, dur: v.dur, plot: '' }], idx = 0;
  const acc = XS.accounts().find(a => a.key === m.acc);
  if (m.movie) list[0].movie = true;
  else if (acc) {   // komplette Folgenliste holen, damit ▲▼ und „Nächste Folge“ funktionieren
    resumeBusy = true;
    const cached = XS.info_[acc.key + ':' + m.sid];
    if (!cached) toast('Lade Folgen …');
    try {
      const info = cached || await Promise.race([XS.info(acc, m.sid), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 8000))]);
      const all = info.seasons.flatMap(s => s.eps), i = all.findIndex(e => e.id === id);
      if (i >= 0) { list = all; idx = i; }
    } catch (e) {} finally { resumeBusy = false; }
  }
  if (playerOpen) return;
  openVod(list, idx, m.show, { acc: m.acc, sid: m.sid, img: m.img, src: m.src, name: m.show, tmdb: m.tmdb });
}
/** Weiterschauen-Kachel: Folgenauswahl der Serie öffnen (Hauptknopf „Weiterschauen“). */
function openResumeSheet(id) {
  const v = VP.entry(id);
  if (!v || !v.m || sheetOpen) return;
  const m = v.m, acc = XS.accounts().find(a => a.key === m.acc);
  if (!acc) return playResume(id);   // Quelle nicht mehr vorhanden → direkt abspielen
  const movie = !!m.movie, kind = movie ? 'vod' : 'series', sid = String(m.sid || '').replace(/^m/, '');
  const hit = CAT[kind].items && CAT[kind].items.find(x => x.acc.key === acc.key && String(x.it.sid) === sid);
  const it = hit ? hit.it : { sid, name: m.show, n: XS.norm(m.show), t: [], year: '', tmdb: 0, cover: m.img || '', cat: '',
    ext: (String(m.url || '').match(/\.(\w+)$/) || [])[1] || 'mp4' };
  const tid = Number(String(m.tmdb || '').split(':')[1]) || it.tmdb || 0;
  lastFocus = document.activeElement; sheetOpen = true;
  pushOverlay('sheet');
  $('#sheet').classList.add('open');
  sheetAnim();
  const bg = m.img || it.cover;
  $('#sheetBd').style.backgroundImage = bg ? `url("${bg.replace(/"/g, '%22')}")` : 'none';
  const p = { type: movie ? 'movie' : 'tv', id: tid, title: m.show, backdrop: null, poster: null };
  ip = { p, d: null, status: 'loadingShow', msg: '', hits: [{ acc, it, s: 100 }], sel: null, info: null, season: null, token: Date.now(), cat: true };
  pushOverlay('iptv');
  $('#sheet').classList.add('iptv');
  selectHit(0);
}
/* OK gedrückt halten auf einer Weiterschauen-Kachel = entfernen, kurz = Folgenauswahl */
const HOLD = { id: null, kind: '', el: null, timer: null, done: false };
document.addEventListener('keyup', e => {
  if (e.key !== 'Enter' || !HOLD.id) return;
  clearTimeout(HOLD.timer);
  const id = HOLD.id, done = HOLD.done;
  HOLD.id = null;
  if (done) return;
  if (HOLD.kind === 'resume') openResumeSheet(id);
  else if (HOLD.kind === 'ctx') { if (HOLD.el && HOLD.el.isConnected) HOLD.el.click(); }
  else openSheet(id);
});
function holdStart(a, kind, id) {
  HOLD.id = id; HOLD.kind = kind; HOLD.el = a; HOLD.done = false;
  HOLD.timer = setTimeout(() => {
    if (!HOLD.id) return;
    HOLD.done = true;
    if (kind === 'resume') hideResume(HOLD.id);
    else if (kind === 'ctx') openCtx(HOLD.el);
    else startMove(HOLD.el);
  }, 650);
}
function hideResume(id) {
  VP.hide(id);
  const tiles = $$('[data-resume]'), i = tiles.findIndex(t => t.dataset.resume === id);
  renderHome();
  const rest = $$('[data-resume]');
  const next = rest[Math.min(i, rest.length - 1)] || $('#homeTop .focusable') || $('.tabbar .active');
  if (next) next.focus({ preventScroll: true });
  toast('Aus „Weiterschauen“ entfernt');
}
function updateProg() {
  if (!vod) return;
  renderVosd();
  const d = isFinite(video.duration) ? video.duration : 0, t = video.currentTime || 0;
  $('#pBar').style.width = d ? (t / d * 100).toFixed(2) + '%' : '0';
  $('#pTime').textContent = d ? `${fmtTime(t)} / ${fmtTime(d)}` : '';
}
/* ---------- Netflix-Bedienung: Leiste, Vorschau-Spulen, Tastenreihe ---------- */
const VC = { zone: 'bar', sel: 0 };
const SC = { on: false, pos: 0, from: 0, holdStart: 0, last: 0, t: null };
/** Intro/Rückblick/Abspann als Striche + helle Bereiche auf der Zeitleiste (nur mit bekannten Zeiten, nicht bei der Faustregel). */
let vMarkSig = '';
function renderMarks(d) {
  const box = $('#vMarks');
  if (!box || !vod) return;
  const segs = d && vod.segReady ? vod.segs.filter(x => x.src !== 'auto') : [];
  const sig = d ? segs.map(x => [x.kind, x.start != null ? x.start : x.from, x.target != null ? x.target : x.to].map(v => typeof v === 'number' ? Math.round(v) : v).join(':')).join('|') + '@' + Math.round(d) : '';
  if (sig === vMarkSig) return;
  vMarkSig = sig;
  const pct = x => Math.max(0, Math.min(100, x / d * 100)).toFixed(2) + '%';
  box.innerHTML = segs.map(x => {
    const a = x.start != null ? x.start : x.from, b = x.target != null ? x.target : x.to;
    if (!(b > a) || !isFinite(b)) return '';
    if (x.src === 'mark') return `<i style="left:${pct(b)}" title="Gemerktes Intro-Ende"></i>`;   // nur das Ende ist bekannt
    return `<u style="left:${pct(a)};width:calc(${pct(b)} - ${pct(a)})" title="${x.kind === 'intro' ? 'Intro' : x.kind === 'recap' ? 'Rückblick' : 'Abspann'}"></u><i style="left:${pct(a)}"></i><i style="left:${pct(b)}"></i>`;
  }).join('');
}
function vButtons() {
  const next = vod && !vod.ep.movie && (hasNext(vod) || (vod.ctx && vod.ctx.sid && vod.list.length === 1));
  $('#vNext').classList.toggle('hidden', !next);
  // „Intro-Ende merken“ nur bei Serien in den ersten Minuten (danach ergibt es keinen Sinn mehr)
  const t = video.currentTime || 0, d = isFinite(video.duration) ? video.duration : 0;
  $('#vMark').classList.toggle('hidden', !vod || vod.ep.movie || t < 15 || t > Math.min(900, (d || 1800) * 0.5));
  return $$('#vosd .v-btns .vb').filter(b => !b.classList.contains('hidden'));
}
function renderVosd() {
  if (!vod) return;
  const o = $('#vosd'), d = isFinite(video.duration) ? video.duration : 0, cur = video.currentTime || 0;
  const t = SC.on ? SC.pos : cur, pct = x => d ? Math.max(0, Math.min(100, x / d * 100)).toFixed(2) + '%' : '0';
  o.classList.toggle('scrub', SC.on);
  o.classList.toggle('zbar', VC.zone === 'bar');
  o.classList.toggle('paused', video.paused && !SC.on);
  $('#vFill').style.width = pct(SC.on ? Math.min(t, cur) : t);
  $('#vGhost').style.width = SC.on ? pct(Math.max(t, cur)) : '0';
  $('#vKnob').style.left = pct(t);
  $('#vRem').textContent = d ? '−' + fmtTime(Math.max(0, d - t)) : '';
  $('#vCur').textContent = d ? fmtTime(t) : '';
  // „Endet um …“ (wie Abyss) – nur bei bekannter Länge
  const endAt = d ? new Date(Date.now() + Math.max(0, d - cur) * 1000 / (video.playbackRate || 1)) : null;
  const endTxt = endAt ? 'Endet um ' + endAt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
  if ($('#vTitle').textContent !== endTxt) $('#vTitle').textContent = endTxt;
  renderMarks(d);
  if (SC.on) {
    const delta = Math.round(t - SC.from);
    $('#vBubble').innerHTML = `${fmtTime(t)}<small>${delta >= 0 ? '+' : '−'}${fmtTime(Math.abs(delta))}</small>`;
  }
  $('#vCenter').textContent = video.paused && !SC.on && d ? '❚❚' : '';
  const pi = video.paused ? 'play' : 'pause';
  if ($('#vPlay').dataset.i !== pi) { $('#vPlay').dataset.i = pi; $('#vPlay').innerHTML = ICO.x(pi); }
  const btns = vButtons();
  if (VC.sel >= btns.length) VC.sel = btns.length - 1;
  btns.forEach((b, i) => b.classList.toggle('sel', VC.zone === 'btns' && i === VC.sel));
  $('#pSkip').classList.toggle('sel', VC.zone === 'skip' && !!skipKind);
  $('#vSet').classList.toggle('sel', VC.zone === 'gear');
}
/** ◀▶: kurz = 10 s, gedrückt halten = immer schneller. Gesprungen wird erst beim Loslassen. */
function scrubKey(dir, e) {
  const d = video.duration;
  if (!vod || !isFinite(d)) return;
  const now = performance.now();
  const held = SC.on && !!e && (e.repeat || now - SC.last < 160);
  if (!SC.on) { SC.on = true; SC.from = SC.pos = video.currentTime || 0; }
  if (!held) { SC.pos += dir * 10; SC.holdStart = now; }
  else {
    const h = now - SC.holdStart, dt = Math.min(0.25, (now - SC.last) / 1000);
    const vel = h < 1200 ? 30 : h < 3000 ? 90 : Math.max(240, d / 40);   // Sekunden pro Sekunde
    SC.pos += dir * vel * dt;
  }
  SC.last = now;
  SC.pos = Math.max(0, Math.min(d - 2, SC.pos));
  clearTimeout(SC.t);
  SC.t = setTimeout(scrubCommit, 800);
  renderVosd();
}
function scrubCommit() {
  clearTimeout(SC.t);
  if (!SC.on) return;
  dbg('scrub', Math.round(SC.from), '->', Math.round(SC.pos));
  SC.on = false;
  if (vod && isFinite(video.duration) && Math.abs(SC.pos - (video.currentTime || 0)) > 0.5) {
    const from = SC.from;
    video.currentTime = SC.pos;
    noteSeek(from, SC.pos);
  }
  if (skipKind && VC.zone === 'bar') VC.zone = 'skip';
  renderVosd();
  if (vod) showOsd();
}
function scrubCancel() { clearTimeout(SC.t); SC.on = false; }
function vodButton(id) {
  if (id === 'play') togglePlay();
  else if (id === 'rew') seek(-10);
  else if (id === 'fwd') seek(10);
  else if (id === 'next') { zap(1); return; }
  else if (id === 'mark') { markIntro(); return; }
  else if (id === 'menu') { openMenu(); return; }
  else if (id === 'set') { openMenu('play'); return; }
  else if (id === 'close') { closePlayer(); return; }
  else if (id === 'fs') { if (window.WEBX) WEBX.fullscreen(); return; }
  setTimeout(renderVosd, 50);
}
/** Tasten im Serien-/Film-Player. true = verarbeitet. */
function vodKey(e) {
  const k = e.key, shown = osdShown();
  if (k === 'MediaPlayPause') { togglePlay(); showOsd(); return true; }
  if (k === 'MediaRewind' || k === 'MediaFastForward') { VC.zone = 'bar'; scrubKey(k === 'MediaRewind' ? -1 : 1, e); showOsd(); return true; }
  if (['ChannelUp', 'PageUp', 'ChannelDown', 'PageDown'].includes(k)) { zap(k === 'ChannelUp' || k === 'PageUp' ? -1 : 1); return true; }
  if (['Escape', 'Backspace', 'GoBack', 'BrowserBack'].includes(k) && SC.on) { scrubCancel(); renderVosd(); showOsd(); return true; }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' '].includes(k)) return false;
  // Ausgeblendet: ◀▶ spult sofort, OK pausiert, ▲▼ blendet ein
  if (VC.zone === 'skip' && !skipKind) VC.zone = 'bar';
  if (VC.zone === 'skip') {   // „Intro überspringen“ ist ausgewählt
    if (k === 'ArrowRight' && !e.repeat) { doSkip(); return true; }   // ▶ auf dem Button = überspringen
    if (k === 'ArrowLeft' || k === 'ArrowRight') { VC.zone = 'bar'; scrubKey(k === 'ArrowLeft' ? -1 : 1, e); }
    else if (k === 'ArrowDown') VC.zone = shown ? 'btns' : 'bar';
    else if (k === 'ArrowUp' && shown) VC.zone = 'gear';
    if (k === 'ArrowDown' && VC.zone === 'btns') VC.sel = 0;
    showOsd();
    return true;
  }
  if (!shown) {
    VC.zone = 'bar';
    if (k === 'ArrowLeft' || k === 'ArrowRight') scrubKey(k === 'ArrowLeft' ? -1 : 1, e);
    else if (k === 'Enter' || k === ' ') togglePlay();
    showOsd();
    return true;
  }
  if (VC.zone === 'gear') {   // Zahnrad oben rechts
    if (k === 'Enter' || k === ' ') { openMenu('play'); return true; }
    if (k === 'ArrowDown') VC.zone = skipKind ? 'skip' : 'bar';
  } else if (VC.zone === 'bar') {
    if (k === 'ArrowLeft' || k === 'ArrowRight') scrubKey(k === 'ArrowLeft' ? -1 : 1, e);
    else if (k === 'Enter' || k === ' ') { if (SC.on) scrubCommit(); else togglePlay(); }
    else if (k === 'ArrowDown') { scrubCommit(); VC.zone = 'btns'; VC.sel = 0; }
    else if (k === 'ArrowUp' && !SC.on) VC.zone = skipKind ? 'skip' : 'gear';
  } else {
    const btns = vButtons();
    if (k === 'ArrowLeft') VC.sel = Math.max(0, VC.sel - 1);
    else if (k === 'ArrowRight') VC.sel = Math.min(btns.length - 1, VC.sel + 1);
    else if (k === 'ArrowUp') VC.zone = skipKind ? 'skip' : 'bar';
    else if (k === 'Enter' || k === ' ') { const b = btns[VC.sel]; if (b) vodButton(b.dataset.vb); }
  }
  showOsd();
  return true;
}
$('#vosd').addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('[data-vb]'); if (b) vodButton(b.dataset.vb); else showOsd(); });
$('#vBar').addEventListener('click', e => {
  e.stopPropagation();
  const r = $('#vBar').getBoundingClientRect(), d = video.duration;
  if (!vod || !isFinite(d)) return;
  const from = video.currentTime, to = Math.max(0, Math.min(d - 2, (e.clientX - r.left) / r.width * d));
  video.currentTime = to; noteSeek(from, to); renderVosd(); showOsd();
});
video.addEventListener('play', () => { if (vod) renderVosd(); });
video.addEventListener('pause', () => { if (vod) { renderVosd(); showOsd(); } });
function seek(sec) {
  if (!vod || !isFinite(video.duration)) return;
  const from = video.currentTime;
  video.currentTime = Math.max(0, Math.min(video.duration - 2, video.currentTime + sec));
  noteSeek(from, video.currentTime);
  updateProg();
}
video.addEventListener('loadedmetadata', () => applyTrackPref());
if (video.textTracks) video.textTracks.addEventListener('addtrack', () => applyTrackPref());
if (video.audioTracks) video.audioTracks.addEventListener('addtrack', () => applyTrackPref());
video.addEventListener('loadedmetadata', () => {
  if (!vod || vod.resumed) return;
  vod.resumed = true;
  const v0 = vod;
  const v = VP.get(vod.ep.id);
  const resume = !!(v && v.pos > 30 && !VP.done(vod.ep.id) && isFinite(video.duration));
  v0.startAt = resume ? v.pos : 0;
  setTimeout(() => { if (vod === v0 && !v0.segReady) loadSegments(v0); }, 0);
  if (resume) {
    video.currentTime = v.pos;
    toast('Fortgesetzt bei ' + fmtTime(v.pos));
  }
});
let vodSaveAt = 0;
video.addEventListener('timeupdate', () => {
  if (!vod) return;
  updateProg();
  if (!vod.synced && isFinite(video.duration) && video.duration > 60 && video.currentTime / video.duration >= 0.9) syncWatched(vod);
  if (!vod.segReady && !vod.segLoading && vod.resumed) loadSegments(vod);   // Dauer war beim Start noch unbekannt
  checkSkip();
  settleBurst(false);
  if (Date.now() - vodSaveAt > 10000) { vodSaveAt = Date.now(); saveVodPos(); }
});
video.addEventListener('ended', () => {
  if (!vod) return;
  saveVodPos();
  if (!vod.synced) syncWatched(vod);
  if (SLEEP.ep) { sleepFire(); return; }
  if (!vod.ep.movie && PS.get().next === 'auto') playNextOrClose(vod, false);
  else closePlayer();
});
function closePlayer(fromPop) {
  if (!playerOpen) return;
  if (menuOpen || clistOpen) {   // Menü/Senderliste liegt noch auf dem Verlauf → beide Einträge auf einmal entfernen
    const sub = menuOpen ? 'pmenu' : 'clist';
    menuOpen = false; clistOpen = false;
    $('#pMenu').classList.add('hidden'); $('#pList').classList.add('hidden');
    const i = overlays.lastIndexOf(sub); if (i >= 0) overlays.splice(i, 1);
    if (!fromPop) { const j = overlays.lastIndexOf('player'); if (j >= 0) overlays.splice(j, 1); skipPops++; history.go(-2); fromPop = true; }
  }
  const wasVod = !!vod;
  if (vod && !vod.doneMark) noteOutro(vod);
  setVod(null);
  playerOpen = false;
  playToken++;
  clearTimeout(RC.timer); RC.waiting = false; RC.dead = false; RC.url = '';
  stopStream();
  setStatus('');
  $('#player').classList.remove('open');
  if (!fromPop) popOverlay('player');
  if (wasVod && ip && ip.status === 'show') { renderHome(); renderIptv(true); return; }
  const sel = focusSel(playerFocus), wasResume = !!(playerFocus && playerFocus.dataset && playerFocus.dataset.resume);
  renderHome();
  const target = playerFocus && playerFocus.isConnected ? playerFocus
    : (sel && visibleOf(sel)) || (wasResume && visibleOf('[data-resume]')) || null;
  if (target) target.focus({ preventScroll: true });
}
function zap(step) {
  if (vod) {
    if (vod.ep.movie) return;
    if (step > 0) noteOutro(vod);
    if (step > 0 && !hasNext(vod)) {
      const v = vod;
      toast('Lade nächste Folge …');
      ensureNext(v).then(ok => { if (vod !== v) return; ok ? openVod(v.list, v.idx + 1, v.show, v.ctx) : toast('Letzte Folge'); });
      return;
    }
    const i = vod.idx + step;
    if (i < 0 || i >= vod.list.length) { toast(step > 0 ? 'Letzte Folge' : 'Erste Folge'); return; }
    return openVod(vod.list, i, vod.show, vod.ctx);
  }
  const list = visibleChannels();
  if (!list.length) return;
  const i = list.findIndex(c => c.id === currentId);
  openPlayer(list[(i + step + list.length) % list.length].id);
}
function togglePlay() { video.paused ? safePlay(video) : video.pause(); }
function playerKey(e) {
  const k = e.key;
  dbg('key', k, e.repeat ? 'rep' : '', 'zone', typeof VC !== 'undefined' ? VC.zone : '', 'skip', skipKind || '-', 'osd', osdShown());
  if (menuOpen) return menuKey(e);
  if (clistOpen) return clistKey(e);
  if (!vod && currentId && liveOsdKey(e)) return;
  // Faustregel-Intro (Zeitpunkt unbekannt): auch ⏩ überspringt
  if (skipSeg && skipSeg.src === 'auto' && k === 'MediaFastForward') { e.preventDefault(); doSkip(); return; }
  if (skipKind && ['Enter', ' '].includes(k) && (!vod || VC.zone === 'skip')) { e.preventDefault(); doSkip(); return; }
  // Tastenkürzel (Tastatur/Web): S = überspringen, I = Intro-Ende merken
  if (vod && skipKind && (k === 's' || k === 'S')) { e.preventDefault(); doSkip(); return; }
  if (vod && (k === 'i' || k === 'I')) { e.preventDefault(); markIntro(); return; }
  if (vod && k !== 'ContextMenu' && k !== 'm' && k !== 'M') {
    if (['Escape', 'Backspace', 'GoBack', 'BrowserBack'].includes(k) && !SC.on) { e.preventDefault(); closePlayer(); return; }
    if ((k === 'ArrowUp' || k === 'ArrowDown') && !SC.on && reshowSkip()) { e.preventDefault(); vod.touched = true; showOsd(); return; }
    if (vodKey(e)) { e.preventDefault(); vod && (vod.touched = true); checkSkip(); return; }
  }
  if (k === 'ContextMenu' || k === 'm' || k === 'M') { e.preventDefault(); openMenu(); return; }
  if (['Escape', 'Backspace', 'GoBack', 'BrowserBack'].includes(k)) { e.preventDefault(); closePlayer(); return; }
  if (vod && ['ArrowLeft', 'MediaRewind'].includes(k)) seek(k === 'MediaRewind' ? -30 : -10);
  else if (vod && ['ArrowRight', 'MediaFastForward'].includes(k)) seek(k === 'MediaFastForward' ? 30 : 10);
  else if (['ArrowUp', 'ChannelUp', 'PageUp'].includes(k)) zap(-1);
  else if (['ArrowDown', 'ChannelDown', 'PageDown'].includes(k)) zap(1);
  else if (['Enter', ' ', 'MediaPlayPause'].includes(k)) { if (RC.dead || RC.waiting) retryNow(); else togglePlay(); }
  else if (['f', 'F'].includes(k)) toggleFav(currentId);
  else return;
  e.preventDefault();
  if (vod) vod.touched = true;
  showOsd();
}
video.addEventListener('pause', () => checkSkip());
video.addEventListener('play', () => checkSkip());
video.addEventListener('waiting', () => { if (engine && !RC.waiting) setStatus('Puffern …'); });
video.addEventListener('seeking', () => { RC.lastMove = Date.now(); RC.lastT = -1; if (vod && engine && !RC.waiting) setStatus('Lädt …'); });
video.addEventListener('seeked', () => { RC.lastMove = Date.now(); if (vod && !video.paused && /^(Lädt|Puffern)/.test($('#status').textContent)) setTimeout(() => { if (!video.seeking) setStatus(''); }, 300); });
video.addEventListener('playing', () => {
  clearTimeout(startTimer); setStatus('');
  if (!RC.played && window.WEBX) WEBX.worked(RC.url, curUrl);
  RC.played = RC.loadPlayed = true; RC.eng = engine; RC.tries = 0; RC.rounds = 0; RC.dead = false; RC.lastMove = Date.now();
});
video.addEventListener('loadedmetadata', () => {   // nach Reconnect an derselben Stelle weiter
  if (vod && RC.resumeAt > 1 && isFinite(video.duration)) { video.currentTime = Math.min(RC.resumeAt, video.duration - 3); RC.resumeAt = 0; }
});
video.addEventListener('ended', () => { if (!vod && playerOpen && RC.loadPlayed) reconnect('Stream beendet'); });
video.addEventListener('error', () => { if ((engine === 'native' || engine === 'remux') && failCb) failCb(); });
$('#player').addEventListener('click', e => { if (!e.target.closest('#osd')) { togglePlay(); showOsd(); } });

/* ================= Senderliste im Player (◀) ================= */
let clistOpen = false;
const cl = { ids: [], sel: 0, group: '' };
const CL_ROWS = 8;
function openClist() {
  const ch = byId(currentId);
  if (!ch || clistOpen) return;
  cl.group = ch.group;
  cl.ids = state.channels.filter(c => c.group === ch.group).map(c => c.id);   // aktuelle Kategorie, auch wenn ausgeblendet
  cl.sel = Math.max(0, cl.ids.indexOf(currentId));
  clistOpen = true;
  osdSel = -1; markOsd();
  pushOverlay('clist');
  $('#osd').classList.add('hide');
  $('#pList').classList.remove('hidden');
  renderClist();
}
function closeClist(fromPop) {
  if (!clistOpen) return;
  clistOpen = false;
  $('#pList').classList.add('hidden');
  if (!fromPop) popOverlay('clist');
  showOsd();
}
function renderClist() {
  const n = cl.ids.length;
  const a = Math.max(0, Math.min(cl.sel - Math.floor(CL_ROWS / 2), n - CL_ROWS)), b = Math.min(n, a + CL_ROWS);
  let rows = '';
  for (let i = a; i < b; i++) {
    const c = byId(cl.ids[i]);
    if (!c) continue;
    const ep = EPG.now(c.id), prog = ep && ep.cur ? ep.cur.t : '';
    EPG.want(c);
    rows += `<div class="cl-row ${i === cl.sel ? 'on' : ''} ${c.id === currentId ? 'cur' : ''}" data-cl="${i}">
      <div class="cl-logo"><span>${esc(initials(c.name))}</span>${c.logo ? `<img src="${esc(c.logo)}" alt="" onerror="this.remove()">` : ''}</div>
      <div class="cl-txt"><b>${esc(c.name)}</b>${prog ? `<small>${esc(prog)}</small>` : ''}</div>
      ${c.id === currentId ? '<span class="cl-live">LIVE</span>' : ''}
    </div>`;
  }
  $('#pList').innerHTML = `<div class="cl-head"><span class="eyebrow">${esc(cl.group)}</span><span class="cl-pos">${n ? cl.sel + 1 : 0} / ${n}</span></div>
    ${a > 0 ? '<div class="cl-more">▲</div>' : ''}<div class="cl-rows">${rows}</div>${b < n ? '<div class="cl-more">▼</div>' : ''}`;
}
function clistMove(d) {
  const n = cl.ids.length;
  if (!n) return;
  cl.sel = Math.max(0, Math.min(n - 1, cl.sel + d));
  renderClist();
}
function clistKey(e) {
  const k = e.key;
  e.preventDefault();
  if (['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'ArrowLeft'].includes(k)) return closeClist();
  if (k === 'ArrowUp') return clistMove(-1);
  if (k === 'ArrowDown') return clistMove(1);
  if (['PageUp', 'ChannelUp', 'MediaRewind'].includes(k)) return clistMove(-CL_ROWS);
  if (['PageDown', 'ChannelDown', 'MediaFastForward'].includes(k)) return clistMove(CL_ROWS);
  if (k === 'Enter' || k === ' ') {
    const id = cl.ids[cl.sel];
    if (id && id !== currentId) openPlayer(id);
    renderClist();
  }
}
$('#pList').addEventListener('click', e => {
  e.stopPropagation();
  const r = e.target.closest('[data-cl]');
  if (!r) return;
  cl.sel = Number(r.dataset.cl);
  const id = cl.ids[cl.sel];
  if (id && id !== currentId) openPlayer(id);
  renderClist();
});

/* ================= Tonspur & Untertitel (Menü-Taste ≡) ================= */
let menuOpen = false;
const TRK = { KEY: 'streamtv.tracks', p: null };
const LANG3 = { ger: 'de', deu: 'de', eng: 'en', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', tur: 'tr', pol: 'pl', rus: 'ru', ara: 'ar', dut: 'nl', nld: 'nl', por: 'pt', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh' };
const LANGN = { de: 'Deutsch', en: 'Englisch', fr: 'Französisch', es: 'Spanisch', it: 'Italienisch', tr: 'Türkisch', pl: 'Polnisch', ru: 'Russisch', ar: 'Arabisch', nl: 'Niederländisch', pt: 'Portugiesisch', ja: 'Japanisch', ko: 'Koreanisch', zh: 'Chinesisch' };
function langOf(l) { l = String(l || '').toLowerCase().split(/[-_]/)[0]; return LANG3[l] || l; }
function trkPref() { if (!TRK.p) { try { TRK.p = JSON.parse(localStorage.getItem(TRK.KEY) || '{}'); } catch (e) { TRK.p = {}; } } return TRK.p; }
function trkSave(k, v) { trkPref()[k] = v; try { localStorage.setItem(TRK.KEY, JSON.stringify(TRK.p)); } catch (e) {} }
const trkLabel = (name, lang, i) => {
  const l = langOf(lang), n = String(name || '').trim();
  return n && !/^(track|spur|audio|subtitle)?\s*\d*$/i.test(n) ? n : LANGN[l] || (l ? l.toUpperCase() : `Spur ${i + 1}`);
};
/** Verfügbare Spuren der aktuellen Wiedergabe (hls.js oder nativ). */
function getTracks() {
  const audio = [], subs = [];
  if (engine === 'exo') {
    const au = NV.tracks.filter(t => t.type === 'audio'), tx = NV.tracks.filter(t => t.type === 'text');
    au.forEach((t, i) => audio.push({ label: trkLabel(t.label, t.lang, i) + (t.ch > 2 ? ` · ${t.ch === 6 ? '5.1' : t.ch === 8 ? '7.1' : t.ch + ' Kanäle'}` : '') + (t.ok ? '' : ' (nicht unterstützt)'),
      lang: langOf(t.lang), sel: t.sel, set: () => bridge.nvSelect('audio', t.g, t.i) }));
    // „Aus“ blendet nur aus: ein Spurwechsel würde den Stream neu anfragen (Anbieter blockt das oft → kein Ton)
    tx.forEach((t, i) => subs.push({ label: trkLabel(t.label, t.lang, i), lang: langOf(t.lang), sel: t.sel && !NV.subHide,
      set: () => { NV.subHide = false; if (t.sel) NV.cue(NV.lastCue); else { NV.cue(''); bridge.nvSelect('text', t.g, t.i); } } }));
    return { audio, subs, off: () => { NV.subHide = true; NV.cue(NV.lastCue); }, offSel: NV.subHide || !tx.some(t => t.sel) };
  }
  if (engine === 'hls' && hls) {
    (hls.audioTracks || []).forEach((t, i) => audio.push({ label: trkLabel(t.name, t.lang, i), lang: langOf(t.lang), sel: hls.audioTrack === i, set: () => { hls.audioTrack = i; } }));
    (hls.subtitleTracks || []).forEach((t, i) => subs.push({ label: trkLabel(t.name, t.lang, i), lang: langOf(t.lang), sel: hls.subtitleTrack === i && hls.subtitleDisplay !== false,
      set: () => { hls.subtitleTrack = i; hls.subtitleDisplay = true; } }));
    return { audio, subs, off: () => { hls.subtitleTrack = -1; }, offSel: hls.subtitleTrack < 0 };
  }
  const at = video.audioTracks;   // nur wenn die WebView es unterstützt
  if (at && at.length) for (let i = 0; i < at.length; i++) {
    const t = at[i];
    audio.push({ label: trkLabel(t.label, t.language, i), lang: langOf(t.language), sel: t.enabled, set: () => { for (let j = 0; j < at.length; j++) at[j].enabled = j === i; } });
  }
  const tt = [...(video.textTracks || [])].filter(t => t.kind === 'subtitles' || t.kind === 'captions');
  tt.forEach((t, i) => subs.push({ label: trkLabel(t.label, t.language, i), lang: langOf(t.language), sel: t.mode === 'showing',
    set: () => tt.forEach(x => { x.mode = x === t ? 'showing' : 'disabled'; }) }));
  return { audio, subs, off: () => tt.forEach(x => { x.mode = 'disabled'; }), offSel: !tt.some(t => t.mode === 'showing') };
}
/** Gemerkte Sprache automatisch wählen. */
function applyTrackPref() {
  // Nativer Player wählt die gemerkten Sprachen schon beim Start (Umschalten während des Ladens bricht manche Folgen ab)
  if (engine === 'exo' && vod) return;
  const p = trkPref(), t = getTracks();
  if (p.audio && t.audio.length > 1) { const a = t.audio.find(x => x.lang === p.audio); if (a && !a.sel) a.set(); }
  if (p.sub && t.subs.length) {
    if (p.sub === 'off') { if (!t.offSel) t.off(); }
    else { const s = t.subs.find(x => x.lang === p.sub); if (s && !s.sel) s.set(); }
  }
}
const canExternal = () => { try { return !!(bridge && typeof bridge.openExternal === 'function' && bridge.hasExternalPlayer()); } catch (e) { return false; } };
let menuActs = [], menuMode = 'tracks';
/* Bildschirm dimmen (z. B. zum Einschlafen): schwarze Ebene über dem Bild, gilt bis zum App-Neustart */
const DIM_LV = [25, 50, 75, 100], DIM_NAMES = ['Dunkel', 'Gedimmt', 'Mittel', 'Normal'];
let dimIdx = 3;
function setDim(j) {
  dimIdx = Math.max(0, Math.min(DIM_LV.length - 1, j));
  $('#pDim').style.opacity = String(1 - DIM_LV[dimIdx] / 100);
}
const PS_VALS = ['off', 'show', 'auto'], PS_NAMES = ['Aus', 'Anzeigen', 'Automatisch'];
const psRow = (k, label, desc) => ({ label, desc, names: PS_NAMES, get: () => Math.max(0, PS_VALS.indexOf(PS.get()[k])), set: j => PS.set(k, PS_VALS[j]), skip: true });
const psNum = (k, label, vals, name, desc) => ({ label, desc: vals.map(desc), names: vals.map(name), get: () => Math.max(0, vals.indexOf(Number(PS.get()[k]))), set: j => PS.set(k, vals[j]), skip: true });
const PS_ROWS = [
  { label: 'Helligkeit', desc: DIM_LV.map(v => v === 100 ? 'Normale Helligkeit' : `Bild auf ${v} % gedimmt`), names: DIM_NAMES, get: () => dimIdx, set: setDim },
  psRow('intro', 'Intro überspringen', ['Kein Button', 'Button wird angezeigt', 'Wird automatisch übersprungen (wenn das Ende bekannt ist)']),
  psRow('recap', 'Rückblick überspringen', ['Kein Button', 'Button wird angezeigt', 'Wird automatisch übersprungen (wenn das Ende bekannt ist)']),
  psRow('next', 'Abspann · Nächste Folge', ['Kein Button, kein Auto-Play', 'Button ohne Countdown', 'Startet automatisch nach 10 s']),
  psNum('hide', 'Button ausblenden nach', [5, 10, 20, 0], n => n ? n + ' s' : 'Nie', n => n ? `„Überspringen“ verschwindet nach ${n} s (▲▼ holt ihn zurück)` : '„Überspringen“ bleibt sichtbar, solange das Intro läuft'),
  psNum('jump', 'Sprung ohne Daten', [60, 85, 90, 120], n => '+' + n + ' s', n => `Ohne bekannte Intro-Zeiten springt „Intro überspringen“ ${n} s weiter`)
];
function renderPlaySettings(focusIdx) {
  const rows = PS_ROWS.map((r, ri) => {
    const i = r.get(), n = r.names.length;
    return `<button class="pm-item ps-row" data-ps="${ri}"><span class="ps-l">${r.label}</span>
      <span class="ps-seg" style="--i:${i};--n:${n}"><i></i>${r.names.map((nm, j) => `<span class="${j === i ? 'on' : ''}" data-pv="${j}">${nm}</span>`).join('')}</span>
      <span class="ps-d">${r.desc[i]}</span></button>`;
  });
  const sk = vod && !vod.ep.movie ? serKey(vod) : null, mk = sk && SK.marked(sk);
  const acts = sk ? `<div class="pm-h">Intro dieser Serie</div>
    <button class="pm-item" data-psact="mark"><span class="ck">⚑</span>Intro-Ende hier merken<small class="pm-sub">${mk ? 'Gemerkt: ' + fmtTime(mk) + ' – gilt für alle Folgen' : 'An der Stelle drücken, an der die Folge beginnt (Taste I)'}</small></button>
    ${mk ? '<button class="pm-item" data-psact="unmark"><span class="ck">✕</span>Gemerktes Intro-Ende löschen</button>' : ''}` : '';
  $('#pMenu').innerHTML = `<div class="pm-title">Wiedergabe</div>${rows.join('')}${acts}<button class="pm-item muted" data-pclose>Schließen</button>`;
  const btns = $$('#pMenu .pm-item'), f = btns[Math.max(0, Math.min(btns.length - 1, focusIdx || 0))];
  if (f) f.focus({ preventScroll: true });
}
function psAction(a) {
  if (a === 'mark') { closeMenu(); markIntro(); }
  else if (a === 'unmark') { SK.unmark(serKey(vod)); toast('Gemerktes Intro-Ende gelöscht'); renderPlaySettings(PS_ROWS.length); }
}
function setPs(ri, j) {
  const r = PS_ROWS[ri], n = r.names.length;
  r.set((j + n) % n);
  renderPlaySettings(ri);
  if (r.skip && vod) { hideSkip(); delete vod.hid.intro; delete vod.hid.recap; }   // greift sofort, sobald das Menü zu ist
}
function settingsKey(e) {
  const k = e.key, btns = $$('#pMenu .pm-item'), i = btns.indexOf(document.activeElement);
  e.preventDefault();
  if (['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'ContextMenu', 'm', 'M'].includes(k)) return closeMenu();
  if (k === 'ArrowDown' || k === 'ArrowUp') {
    const n = btns[Math.max(0, Math.min(btns.length - 1, (i < 0 ? 0 : i + (k === 'ArrowDown' ? 1 : -1))))];
    if (n) n.focus({ preventScroll: true });
    return;
  }
  const b = document.activeElement, ri = b && b.dataset.ps != null ? Number(b.dataset.ps) : -1;
  if (ri < 0) { if (k === 'Enter' || k === ' ') { if (b && b.dataset.psact) psAction(b.dataset.psact); else closeMenu(); } return; }
  const cur = PS_ROWS[ri].get(), max = PS_ROWS[ri].names.length - 1;
  if (k === 'ArrowLeft') { if (cur > 0) setPs(ri, cur - 1); }
  else if (k === 'ArrowRight') { if (cur < max) setPs(ri, cur + 1); }
  else if (k === 'Enter' || k === ' ') setPs(ri, cur + 1);   // OK klickt reihum durch
}
function renderMenu(focusIdx) {
  if (menuMode === 'play') return renderPlaySettings(focusIdx);
  const t = getTracks(), rows = [];
  menuActs = [];
  const item = (label, sel, fn, cls = '') => { menuActs.push(fn); return `<button class="pm-item ${sel ? 'sel' : ''} ${cls}" data-pm="${menuActs.length - 1}"><span class="ck">${sel ? '✓' : ''}</span><span>${esc(label)}</span></button>`; };
  if (t.audio.length > 1) {
    rows.push('<div class="pm-h">Tonspur</div>');
    t.audio.forEach(a => rows.push(item(a.label, a.sel, () => { a.set(); trkSave('audio', a.lang); toast('Tonspur: ' + a.label); })));
  }
  if (t.subs.length) {
    rows.push('<div class="pm-h">Untertitel</div>');
    rows.push(item('Aus', t.offSel, () => { t.off(); trkSave('sub', 'off'); toast('Untertitel aus'); }));
    t.subs.forEach(s => rows.push(item(s.label, s.sel, () => { s.set(); trkSave('sub', s.lang); toast('Untertitel: ' + s.label); })));
  }
  if (!t.audio.length && !t.subs.length || (t.audio.length < 2 && !t.subs.length)) {
    rows.push(`<p class="pm-note">${engine === 'native'
      ? 'Ton- und Untertitelspuren in MKV/MP4-Dateien kann der eingebaute Player nicht umschalten.' + (canExternal() ? ' Dafür „In anderem Player öffnen“ wählen.' : '')
      : 'Keine weiteren Ton- oder Untertitelspuren.'}</p>`);
  }
  if (!vod) {
    rows.push('<div class="pm-h">Helligkeit</div>');
    DIM_LV.forEach((v, j) => rows.push(item(`${DIM_NAMES[j]}${v < 100 ? ` (${v} %)` : ''}`, dimIdx === j, () => setDim(j))));
  }
  const sl = sleepLabel();
  rows.push(`<div class="pm-h">Schlaf-Timer${sl ? ' · ' + esc(sl) : ''}</div>`);
  rows.push(item('Aus', !SLEEP.end && !SLEEP.ep, () => sleepSet(0, false)));
  if (vod) rows.push(item(vod.ep.movie ? 'Nach diesem Film' : 'Nach dieser Folge', SLEEP.ep, () => sleepSet(0, true)));
  SLEEP_OPTS.forEach(m => rows.push(item(`${m} Minuten`, false, () => sleepSet(m, false))));
  rows.push(`<div class="pm-h">Mehr · ${engine === 'exo' ? 'Systemplayer' : engine === 'native' ? 'Browser-Player' : engine === 'hls' ? 'HLS-Player' : engine === 'ts' ? 'TS-Player' : 'Player'}</div>`);
  if (!vod && currentId) rows.push(item(isFav(currentId) ? '★ Aus Favoriten entfernen' : '☆ Zu Favoriten hinzufügen', false, () => toggleFav(currentId)));
  if (vod && canExternal()) rows.push(item('In anderem Player öffnen (z. B. VLC)', false, () => openExternalPlayer()));
  rows.push(item('Schließen', false, () => {}, 'muted'));
  $('#pMenu').innerHTML = `<div class="pm-title">Optionen</div>${rows.join('')}`;
  const btns = $$('#pMenu .pm-item');
  const f = btns[Math.max(0, Math.min(btns.length - 1, focusIdx == null ? btns.findIndex(b => b.classList.contains('sel')) : focusIdx))] || btns[0];
  if (f) { f.focus({ preventScroll: true }); f.scrollIntoView({ block: 'nearest' }); }
}
function openMenu(mode) {
  if (menuOpen) return;
  menuOpen = true;
  menuMode = mode === 'play' ? 'play' : 'tracks';
  pushOverlay('pmenu');
  $('#pMenu').classList.remove('hidden');
  $('#osd').classList.add('hide'); $('#vosd').classList.add('hide');
  renderMenu();
}
function closeMenu(fromPop) {
  if (!menuOpen) return;
  menuOpen = false;
  $('#pMenu').classList.add('hidden');
  if (document.activeElement) document.activeElement.blur();
  if (!fromPop) popOverlay('pmenu');
}
function menuKey(e) {
  if (menuMode === 'play') return settingsKey(e);
  const k = e.key, btns = $$('#pMenu .pm-item'), i = btns.indexOf(document.activeElement);
  e.preventDefault();
  if (['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'ContextMenu', 'ArrowLeft', 'm', 'M'].includes(k)) return closeMenu();
  if (k === 'ArrowDown' || k === 'ArrowUp') {
    const n = btns[Math.max(0, Math.min(btns.length - 1, (i < 0 ? 0 : i + (k === 'ArrowDown' ? 1 : -1))))];
    if (n) { n.focus({ preventScroll: true }); n.scrollIntoView({ block: 'nearest' }); }
    return;
  }
  if (k === 'Enter' || k === ' ') {
    const b = document.activeElement && document.activeElement.closest('[data-pm]');
    if (!b) return;
    const fn = menuActs[Number(b.dataset.pm)];
    closeMenu();
    if (fn) fn();
  }
}
function openExternalPlayer() {
  if (!vod) return;
  const name = (vod.ctx && vod.ctx.name) || vod.show;
  const url = vod.ep.url, title = vod.ep.movie ? name : `${name} – S${vod.ep.season} E${vod.ep.num}`;
  const pos = isFinite(video.currentTime) ? video.currentTime * 1000 : 0;
  saveVodPos();
  if (!bridge.openExternal(url, title, pos)) toast('Kein anderer Player gefunden');
}
$('#pMenu').addEventListener('click', e => {
  if (menuMode !== 'play') return;
  e.stopPropagation();
  const r = e.target.closest('[data-ps]'), v = e.target.closest('[data-pv]');
  if (r) setPs(Number(r.dataset.ps), v ? Number(v.dataset.pv) : PS_ROWS[Number(r.dataset.ps)].get() + 1);
  else if (e.target.closest('[data-psact]')) psAction(e.target.closest('[data-psact]').dataset.psact);
  else if (e.target.closest('[data-pclose]')) closeMenu();
});
$('#pMenu').addEventListener('click', e => { if (menuMode === 'play') return; const b = e.target.closest('[data-pm]'); if (!b) return; const fn = menuActs[Number(b.dataset.pm)]; closeMenu(); if (fn) fn(); });

/* ================= Statistik („Dein Rückblick“) ================= */
const STV = { period: 'month', fetched: new Set() };
const ST_PERIODS = [['week', '7 Tage'], ['month', 'Dieser Monat'], ['year', 'Dieses Jahr'], ['all', 'Gesamt']];
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const WDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
function fmtDur(sec) {
  const m = Math.round((sec || 0) / 60);
  if (m < 60) return `${m} Min.`;
  const h = Math.floor(m / 60), r = m % 60;
  return r && h < 10 ? `${h} Std. ${r} Min.` : `${h} Std.`;
}
function openStats() { show('stats'); renderStats(); const c = $(`#stChips [data-stp="${STV.period}"]`); if (c) c.focus({ preventScroll: true }); }
function closeStats() {
  show('settings');
  const b = $('#statsOpen');
  if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'center' }); }
}
function stRange(per) {
  const now = new Date(), today = ST.day();
  if (per === 'week') return [ST.day(Date.now() - 6 * 864e5), today];
  if (per === 'month') return [ST.day(new Date(now.getFullYear(), now.getMonth(), 1)), today];
  if (per === 'year') return [`${now.getFullYear()}-01-01`, today];
  return ['0000-00-00', today];
}
/** Balken: Tage (7 Tage, Monat) bzw. Monate (Jahr, Gesamt). */
function stBars(per, byDay) {
  const out = [], now = new Date();
  if (per === 'week' || per === 'month') {
    const n = per === 'week' ? 7 : now.getDate();
    for (let i = n - 1; i >= 0; i--) {
      const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i), k = ST.day(t);
      out.push({ l: per === 'week' ? WDAYS[t.getDay()] : String(t.getDate()), v: byDay[k] || 0, now: i === 0 });
    }
  } else {
    let y = now.getFullYear(), m = per === 'year' ? 0 : now.getMonth() - 11;
    const first = ST.firstDay(), fy = Number(first.slice(0, 4)), fm = Number(first.slice(5, 7)) - 1;
    if (per === 'all') { const d0 = new Date(y, m, 1); if (fy * 12 + fm > d0.getFullYear() * 12 + d0.getMonth()) { y = fy; m = fm; } }
    for (let d = new Date(y, m, 1); d <= now; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const pre = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      let v = 0; for (const k in byDay) if (k.startsWith(pre)) v += byDay[k];
      out.push({ l: MONTHS[d.getMonth()] + (per === 'all' && d.getMonth() === 0 ? ` ${String(d.getFullYear()).slice(2)}` : ''), v, now: d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() });
    }
  }
  return out;
}
function stFavTime(h) {
  const parts = [['nachts', [23, 0, 1, 2, 3, 4]], ['morgens', [5, 6, 7, 8, 9, 10]], ['mittags', [11, 12, 13]], ['nachmittags', [14, 15, 16, 17]], ['abends', [18, 19, 20, 21, 22]]];
  let best = null, bv = 0;
  for (const [n, hs] of parts) { const v = hs.reduce((a, i) => a + (h[i] || 0), 0); if (v > bv) { bv = v; best = n; } }
  const peak = h.indexOf(Math.max(...h));
  return best ? { n: best, peak } : null;
}
function stTile(key, m, sec, eps, rank) {
  const sub = [fmtDur(sec), eps ? `${eps} ${m.k === 'm' ? 'Mal' : eps > 1 ? 'Folgen' : 'Folge'}` : ''].filter(Boolean).join(' · ');
  if (m.tm && /^(tv|movie):\d+$/.test(m.tm)) {
    const [type, id] = m.tm.split(':');
    return showTileHTML({ type, id: Number(id), title: m.n || '', orig: '', poster: m.p || null, backdrop: m.bd || null, overview: '', year: '', vote: 0, reason: sub }, rank);
  }
  return `<div class="tile show poster focusable" tabindex="0" data-stat="${esc(key)}">
    <div class="art">${m.img ? `<img class="cov" src="${esc(m.img)}" alt="" loading="lazy" onerror="this.remove()">` : `<span class="ini">${esc(initials(m.n || '?'))}</span>`}
      ${rank ? `<span class="rank">${rank}</span>` : ''}</div>
    <div class="caption">${esc(m.n || '')}</div><div class="sub">${esc(sub)}</div></div>`;
}
function renderStats() {
  const per = STV.period, [from, to] = stRange(per), S = ST.sum(from, to), meta = ST.load().meta;
  $('#stChips').innerHTML = ST_PERIODS.map(([k, l]) => `<button class="chip focusable ${k === per ? 'active' : ''}" data-stp="${k}">${l}</button>`).join('');
  const rows = Object.keys(S.t).map(k => ({ k, m: meta[k] || { n: k.replace(/^[a-z]+:/, ''), k: k.startsWith('l:') ? 'l' : 's' }, s: S.t[k], e: S.e[k] || 0 }));
  const by = kind => rows.filter(r => r.m.k === kind).sort((a, b) => b.s - a.s);
  const ser = by('s'), mov = by('m'), live = by('l');
  const tot = rows.reduce((a, r) => a + r.s, 0), sum = l => l.reduce((a, r) => a + r.s, 0);
  const eps = ser.reduce((a, r) => a + r.e, 0), films = mov.filter(r => r.e > 0).length;
  if (tot < 60) {
    $('#stBody').innerHTML = `<p class="empty">Für diesen Zeitraum gibt es noch keine Daten. Ab jetzt zählt StreamTV mit, was du schaust – auf allen Geräten mit deinem StreamTV-Konto.</p>`;
    return;
  }
  // Nachladen fehlender Poster/Bilder (einmal pro Titel)
  const need = rows.filter(r => r.m.tm && !r.m.p && !STV.fetched.has(r.m.tm) && TM.key()).slice(0, 12);
  if (need.length) {
    need.forEach(r => STV.fetched.add(r.m.tm));
    Promise.all(need.map(r => { const [type, id] = r.m.tm.split(':'); return TM.details(type, Number(id)).then(d => { ST.meta[r.k] = Object.assign({}, meta[r.k], { p: d.poster_path || null, bd: d.backdrop_path || null }); }).catch(() => {}); }))
      .then(() => { ST.flush(); if (state.view === 'stats') keepFocus(renderStats); });
  }
  const top = ser[0] || mov[0], tm = top && top.m;
  const ft = stFavTime(S.h);
  const bars = stBars(per, S.byDay), bmax = Math.max(1, ...bars.map(b => b.v));
  const kpi = (v, l) => `<div class="st-kpi"><b>${v}</b><span>${l}</span></div>`;
  const rail = (title, list, max) => list.length ? railHTML(title, list.slice(0, max).map((r, i) => stTile(r.k, r.m, r.s, r.e, i + 1)).join('')) : '';
  const liveRows = live.slice(0, 12).map((r, i) => {
    const ch = state.channels.find(c => c.name === r.m.n);
    return `<div class="tile ${ch ? 'focusable' : ''}" ${ch ? `tabindex="0" data-card="${esc(ch.id)}"` : ''}>
      <div class="art"><span class="ini">${esc(initials(r.m.n || '?'))}</span>${r.m.img ? `<img class="logo" src="${esc(r.m.img)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span class="rank st-rk">${i + 1}</span></div>
      <div class="caption">${esc(r.m.n || '')}</div><div class="sub">${fmtDur(r.s)}</div></div>`;
  }).join('');
  $('#stBody').innerHTML = `
    ${tm ? `<div class="pad"><div class="st-top">${tm.bd ? `<div class="st-top-bg" style="background-image:url('${TM.IMG}w1280${tm.bd}')"></div>` : ''}
      <div class="st-top-in"><small>Deine Nr. 1 · ${esc(ST_PERIODS.find(x => x[0] === per)[1])}</small><h2>${esc(tm.n || '')}</h2>
      <span>${fmtDur(top.s)}${top.e ? ` · ${top.e} ${tm.k === 'm' ? 'Mal gesehen' : top.e > 1 ? 'Folgen' : 'Folge'}` : ''}</span></div></div></div>` : ''}
    <div class="pad"><div class="st-kpis">
      ${kpi(fmtDur(tot), 'insgesamt geschaut')}
      ${kpi(fmtDur(sum(ser)), `Serien · ${eps} Folge${eps === 1 ? '' : 'n'}`)}
      ${kpi(fmtDur(sum(mov)), `Filme · ${films} gesehen`)}
      ${kpi(fmtDur(sum(live)), 'Live-TV')}
      ${ft ? kpi(ft.n[0].toUpperCase() + ft.n.slice(1), `am liebsten · meist gegen ${ft.peak} Uhr`) : ''}
    </div></div>
    <div class="pad"><div class="st-chart">${bars.map(b => `<div class="st-bar${b.now ? ' now' : ''}"><i style="height:${Math.max(b.v ? 3 : 0, b.v / bmax * 100).toFixed(1)}%"></i><span>${esc(b.l)}</span></div>`).join('')}</div></div>
    ${rail('Meistgeschaute Serien', ser, 15)}
    ${rail('Meistgeschaute Filme', mov, 15)}
    ${liveRows ? railHTML('Meistgeschaute Sender', liveRows) : ''}`;
}

/* ================= Schlaf-Timer ================= */
// Im Player-Menü (Optionen): nach X Minuten oder am Ende der Folge/des Films stoppen,
// dann schwarzer „Gute Nacht“-Bildschirm; der Fernseher darf in seinen Standby gehen.
const SLEEP = { end: 0, ep: false, warned: false, on: false, fadeT: null };
const SLEEP_OPTS = [15, 30, 45, 60, 90, 120];
function sleepLabel() {
  if (SLEEP.ep) return vod && vod.ep.movie ? 'nach dem Film' : 'nach der Folge';
  if (SLEEP.end) return `noch ${Math.max(1, Math.ceil((SLEEP.end - Date.now()) / 60000))} Min.`;
  return '';
}
function sleepSet(min, ep) {
  SLEEP.end = min ? Date.now() + min * 60000 : 0;
  SLEEP.ep = !min && !!ep;
  SLEEP.warned = false;
  toast(min ? `🌙 Schlaf-Timer: ${min} Minuten` : SLEEP.ep ? `🌙 Schlaf-Timer: ${vod && vod.ep.movie ? 'nach diesem Film' : 'nach dieser Folge'}` : 'Schlaf-Timer aus');
}
function sleepFire() {
  SLEEP.end = 0; SLEEP.ep = false; SLEEP.warned = false;
  if (playerOpen) { try { saveVodPos(); video.pause(); } catch (e) {} closePlayer(); }
  if (saverOpen) closeSaver();
  SLEEP.on = true;
  const el = $('#sleepScr');
  el.classList.remove('hidden', 'dim');
  clearTimeout(SLEEP.fadeT);
  SLEEP.fadeT = setTimeout(() => el.classList.add('dim'), 12000);   // Hinweis ausblenden → ganz schwarz
  if (document.activeElement) document.activeElement.blur();
  try { if (bridge && typeof bridge.keepAwake === 'function') bridge.keepAwake(false); } catch (e) {}
}
function sleepWake() {
  SLEEP.on = false; clearTimeout(SLEEP.fadeT);
  $('#sleepScr').classList.add('hidden');
  try { if (bridge && typeof bridge.keepAwake === 'function') bridge.keepAwake(true); } catch (e) {}
  lastInput = Date.now();
  const t = $('.tabbar button.active');
  if (t) t.focus({ preventScroll: true });
}
setInterval(() => {
  if (!SLEEP.end) return;
  const left = SLEEP.end - Date.now();
  if (left <= 60000 && !SLEEP.warned) { SLEEP.warned = true; if (playerOpen) toast('🌙 Schlaf-Timer: noch 1 Minute – Menü-Taste zum Verlängern'); }
  if (left <= 0) sleepFire();
}, 5000);
document.addEventListener('keydown', e => { if (SLEEP.on) { e.preventDefault(); e.stopImmediatePropagation(); sleepWake(); } }, true);
['click', 'touchstart'].forEach(ev => document.addEventListener(ev, e => { if (SLEEP.on) { e.preventDefault(); e.stopPropagation(); sleepWake(); } }, true));

/* ================= Navigation per Fernbedienung ================= */
/* Zuletzt fokussiertes Element merken: Wird es beim Neuzeichnen ersetzt oder gesperrt (z. B. „Jetzt prüfen“),
   geht der Fokus an dasselbe bzw. das nächstgelegene Element – statt zurück oben in die Menüleiste. */
const FM = { sig: null, x: 0, y: 0, head: false };
function focusSig(el) {
  if (!el || !el.dataset) return null;
  if (el.id) return '#' + CSS.escape(el.id);
  if (el.dataset.ipk) return `[data-ipk="${CSS.escape(el.dataset.ipk)}"]`;
  return focusSel(el);
}
document.addEventListener('focusin', e => {
  const t = e.target;
  if (!t || !t.classList || !t.classList.contains('focusable')) return;
  const r = t.getBoundingClientRect();
  Object.assign(FM, { sig: focusSig(t), x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, head: !!t.closest('header') });
});
function navNodes() {
  const nodes = sheetOpen ? $('#sheet').querySelectorAll('.focusable') : document.querySelectorAll('header .focusable, .view.active .focusable');
  return [...nodes].filter(el => el.getClientRects().length && !el.disabled);
}
function recoverFocus(all) {
  if (!FM.sig) return null;
  const eq = all.find(el => el.matches(FM.sig));
  if (eq) return { el: eq, same: true };
  let best = null, bd = Infinity;
  for (const el of all) {
    if (!FM.head && el.closest('header')) continue;
    const r = el.getBoundingClientRect(), d = Math.hypot((r.left + r.right) / 2 - FM.x, (r.top + r.bottom) / 2 - FM.y);
    if (d < bd) { bd = d; best = el; }
  }
  return best ? { el: best, same: false } : null;
}
let navFast = false, navLast = 0;
function navigate(dir) {
  const all = navNodes();
  if (!all.length) return;
  let cur = document.activeElement;
  if (!all.includes(cur)) {
    const r = recoverFocus(all);
    if (!r) { all[0].focus({ preventScroll: true }); return; }
    r.el.focus({ preventScroll: true });
    if (!r.same) { r.el.scrollIntoView({ block: 'nearest' }); return; }
    cur = r.el;   // gleiches Element, nur neu gezeichnet → normal weiter navigieren
  }
  // Sticky-Kopfzeile: für Hoch/Runter an ihrer echten Position am Seitenanfang werten
  const vert = dir === 'ArrowUp' || dir === 'ArrowDown';
  const rectOf = el => {
    const r = el.getBoundingClientRect();
    if (!vert || sheetOpen || !el.closest('header')) return r;
    return { left: r.left, right: r.right, top: r.top - window.scrollY, bottom: r.bottom - window.scrollY };
  };
  const c = rectOf(cur);
  const ccx = (c.left + c.right) / 2, ccy = (c.top + c.bottom) / 2;
  // Suche: ▲▼ innerhalb der Ergebnisse bleibt in den Ergebnissen (Sender ↔ Serien ↔ Filme),
  // statt in die Tastatur links zu springen
  let pool0 = all;
  const res = vert && !sheetOpen && cur.closest('.search-res');
  if (res) {
    const inRes = all.filter(el => res.contains(el));
    const ahead = inRes.some(el => { const r = el.getBoundingClientRect(); return dir === 'ArrowUp' ? r.bottom <= c.top + 2 : r.top >= c.bottom - 2; });
    if (ahead) pool0 = inRes;
  }
  // Einstellungen: ▲▼ rechts bleibt rechts – die Bereichsliste links liegt sonst oft näher
  // als die nächste Einstellung (z. B. „Jetzt herunterladen & installieren“ unter „Jetzt prüfen“)
  const spane = vert && !sheetOpen && cur.closest('.set-pane');
  if (spane) {
    const inP = all.filter(el => spane.contains(el));
    const ahead = inP.some(el => { const r = el.getBoundingClientRect(); return dir === 'ArrowUp' ? r.bottom <= c.top + 2 : r.top >= c.bottom - 2; });
    pool0 = ahead ? inP : all.filter(el => !el.closest('.set-side'));
  }
  // Folgenliste: ▲▼ bleibt bei den Folgen, solange es in der Richtung noch welche gibt
  // (die oben stehende Staffel-Leiste liegt sonst manchmal näher als die Folge darüber)
  const epl = vert && sheetOpen && cur.closest('.ep-list');
  if (epl) {
    const inL = all.filter(el => epl.contains(el));
    const ahead = inL.some(el => { const r = el.getBoundingClientRect(); return dir === 'ArrowUp' ? r.bottom <= c.top + 2 : r.top >= c.bottom - 2; });
    if (ahead) pool0 = inL;
  }
  const cands = [];
  for (const el of pool0) {
    if (el === cur) continue;
    const r = rectOf(el);
    const rcx = (r.left + r.right) / 2, rcy = (r.top + r.bottom) / 2;
    let main, gap, align;
    if (vert) {
      if (dir === 'ArrowUp' ? rcy >= ccy - 2 : rcy <= ccy + 2) continue;
      main = dir === 'ArrowUp' ? c.top - r.bottom : r.top - c.bottom;
      gap = Math.max(0, r.left - c.right, c.left - r.right);
      align = Math.abs(rcx - ccx);
    } else {
      if (dir === 'ArrowLeft' ? rcx >= ccx - 2 : rcx <= ccx + 2) continue;
      main = dir === 'ArrowLeft' ? c.left - r.right : r.left - c.right;
      gap = Math.max(0, r.top - c.bottom, c.top - r.bottom);
      align = Math.abs(rcy - ccy);
    }
    cands.push({ el, main: Math.max(main, 0), gap, align });
  }
  // ◀▶ in einer Reihe (Kacheln, Kategorie-Chips) bleibt in dieser Reihe: am Ende passiert nichts,
  // statt schräg in eine andere Reihe oder in die Kopfzeile zu springen
  const line = !vert && cur.closest('.rail, .chips');
  if (line) { for (let i = cands.length - 1; i >= 0; i--) if (!line.contains(cands[i].el)) cands.splice(i, 1); }
  // 1. nur die direkt angrenzende Zeile/Spalte  2. darin das am besten passende Element
  let best = null;
  if (cands.length) {
    const sameLine = cands.filter(x => x.gap === 0);
    const pool = !vert && sameLine.length ? sameLine : cands;
    const nearest = Math.min(...pool.map(x => x.main));
    const band = pool.filter(x => x.main <= nearest + 24);
    band.sort((x, y) => x.gap - y.gap || x.align - y.align);
    best = band[0].el;
    // Von den Buttons in die Staffel-Reiter → immer die aktive Staffel
    if (best.closest('.ep-seasons') && !cur.closest('.ep-seasons, .ep-list')) best = $('#sheet .ep-season.active') || best;
  }
  if (!best) return;
  if (best.closest('.tabbar') && !cur.closest('.tabbar')) best = $('.tabbar button.active') || best;
  if (best.closest('#heroContent') && !cur.closest('#heroContent')) best = $('#heroContent .focusable') || best;   // Leiste immer beim ersten Button betreten
  if (best.closest('.ep-seasons') && cur.closest('.ep-list')) best = $('#sheet .ep-season.active') || best;
  best.focus({ preventScroll: true });
  if (sheetOpen) {
    // Oberstes Element der Detailansicht → ganz nach oben (Titel, Logo, Beschreibung wieder sichtbar)
    const box = best.closest('.inner');
    if (dir === 'ArrowUp' && box && box.scrollHeight > box.clientHeight) {
      const bt = best.getBoundingClientRect().top;
      if (!all.some(el => el !== best && el.getBoundingClientRect().top < bt - 4)) { sheetScrollTo(box, 0); scrollInRow(best); return; }
    }
    scrollInRow(best);
    if (box) sheetScrollToEl(box, best); else best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: scrollMode() });
    return;
  }
  // In die Kopfzeile oder in die oberste Zeile der Seite → immer ganz nach oben
  if (best.closest('header')) { pageScrollTo(0); return; }
  if (PV.on && pvEligible(best)) {
    // Hoch: ohne Gleiten springen – die Reihe käme sonst von oben durch Titel und großes Bild gerutscht
    if (dir === 'ArrowUp') navFast = true;
    scrollToFocus(best); return;
  }
  if (dir === 'ArrowUp') {
    const bt = best.getBoundingClientRect().top;
    if (!all.some(el => el !== best && !el.closest('header') && el.getBoundingClientRect().top < bt - 4)) { scrollInRow(best); pageScrollTo(0); return; }
  }
  // Unterste Zeile erreicht → ganz nach unten (Fußnoten sichtbar)
  if (dir === 'ArrowDown') {
    const bb = best.getBoundingClientRect().bottom;
    if (!all.some(el => el !== best && !el.closest('header') && el.getBoundingClientRect().bottom > bb + 4)) { scrollInRow(best); pageScrollTo(1e9); return; }
  }
  scrollToFocus(best);
}
/* ---------- Scrollen zum Fokus ----------
   Eigene Berechnung statt scrollIntoView + scrollBy: Zwei gleichzeitige weiche Scrollvorgänge haben sich
   gegenseitig abgebrochen (Seite blieb auf halber Strecke stehen, oben nicht ganz sichtbar). Hier wird immer
   vom Ziel des laufenden Scrollvorgangs aus gerechnet und nur ein einziger Scrollbefehl abgesetzt. */
const scrollMode = () => state.settings.lite || navFast ? 'auto' : 'smooth';
function pageScrollTo(y) {
  const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  y = Math.round(Math.max(0, Math.min(max, y)));
  navY = y; navYAt = Date.now();
  if (Math.abs(window.scrollY - y) < 1) return;
  window.scrollTo({ top: y, behavior: scrollMode() });
}
/** Wo die Seite gleich steht (Ziel eines noch laufenden Scrollvorgangs). */
const pageY = () => Date.now() - navYAt < 700 ? navY : window.scrollY;
/** Waagrecht in Reihe/Chips scrollen, mit Rand für Zoom und Schatten. */
function scrollInRow(el) {
  const row = el.closest('.rail, .chips, .ep-list, .ep-seasons');
  if (!row || row.scrollWidth <= row.clientWidth + 1) return;
  const rr = row.getBoundingClientRect(), er = el.getBoundingClientRect();
  const pad = Math.max(32, rr.width * 0.045);
  const now = row.scrollLeft, base = row._navAt && Date.now() - row._navAt < 700 ? row._navX : now;
  const absL = now + er.left - rr.left, absR = now + er.right - rr.left;
  let x = base;
  if (absL - x < pad) x = absL - pad;
  else if (absR - x > rr.width - pad) x = absR - rr.width + pad;
  x = Math.max(0, Math.min(row.scrollWidth - row.clientWidth, Math.round(x)));
  row._navX = x; row._navAt = Date.now();
  if (Math.abs(x - now) >= 1) row.scrollTo({ left: x, behavior: scrollMode() });
}
/** Detailansicht senkrecht scrollen – wie pageScrollTo vom Ziel des laufenden Scrollvorgangs aus gerechnet,
    damit sich bei schnellem Drücken keine weichen Scrollvorgänge gegenseitig abbrechen (Bild wackelte). */
function sheetScrollTo(box, y) {
  y = Math.round(Math.max(0, Math.min(box.scrollHeight - box.clientHeight, y)));
  box._navY = y; box._navAt = Date.now();
  if (Math.abs(box.scrollTop - y) >= 1) box.scrollTo({ top: y, behavior: scrollMode() });
}
function sheetScrollToEl(box, el) {
  const br = box.getBoundingClientRect(), er = el.getBoundingClientRect();
  const now = box.scrollTop, base = box._navAt && Date.now() - box._navAt < 700 ? box._navY : now;
  const top = now + er.top - br.top, bot = now + er.bottom - br.top, pad = 24;
  let y = base;
  if (top - y < pad) y = top - pad;
  else if (bot - y > box.clientHeight - pad) y = bot - box.clientHeight + pad;
  if (y !== base) sheetScrollTo(box, y);
}
function scrollToFocus(el) {
  scrollInRow(el);
  if (PV.on && pvEligible(el)) {
    const sec = el.closest('section');
    pageScrollTo(window.scrollY + sec.getBoundingClientRect().top - PV.line);
    return;
  }
  const hb = $('header').getBoundingClientRect().bottom;
  const now = window.scrollY, y0 = pageY();
  // Zeilenüberschrift mit sichtbar halten (nicht unter der Kopfzeile verstecken)
  const sec = el.closest('.rail') ? el.closest('section') : null;
  const top = now + (sec || el).getBoundingClientRect().top, bot = now + el.getBoundingClientRect().bottom;
  const topLim = hb + 16, botLim = window.innerHeight - 28;
  let y = y0;
  if (top - y < topLim) y = top - topLim;
  else if (bot - y > botLim) y = Math.min(bot - botLim, top - topLim);
  if (y !== y0) pageScrollTo(y);
}
/* ---------- Eingabefelder: Tastatur erst nach OK ----------
   Auf dem Fernseher öffnet schon das Fokussieren eines Feldes die Bildschirmtastatur.
   Felder sind deshalb gesperrt (readonly), solange man nur darüber navigiert;
   OK entsperrt das Feld und öffnet die Tastatur, beim Verlassen wird es wieder gesperrt. */
const LOCK_SKIP = new Set(['checkbox', 'radio', 'file', 'range', 'button', 'submit', 'hidden', 'color']);
function lockable(el) {
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.id !== 'q' && !LOCK_SKIP.has((el.type || '').toLowerCase()) && el.dataset.nolock === undefined;
}
function lockField(el) {
  if (!lockable(el)) return;
  el.readOnly = true; el.dataset.locked = '1';
  el.setAttribute('inputmode', 'none');
}
function unlockField(el) {
  if (!el || el.dataset.locked !== '1') return;
  el.readOnly = false; delete el.dataset.locked;
  el.removeAttribute('inputmode');
  el.classList.add('editing');
  // neu fokussieren, damit das System die Tastatur öffnet
  el.blur(); el.focus({ preventScroll: true });
  try { const n = el.value.length; el.setSelectionRange(n, n); } catch (e) {}
}
function lockAll(root) {
  if (!root || !root.querySelectorAll) return;
  if (root.tagName === 'INPUT' || root.tagName === 'TEXTAREA') lockField(root);
  root.querySelectorAll('input, textarea').forEach(lockField);
}
lockAll(document.body);
new MutationObserver(ms => { for (const m of ms) m.addedNodes.forEach(n => n.nodeType === 1 && lockAll(n)); })
  .observe(document.body, { childList: true, subtree: true });
document.addEventListener('focusout', e => {
  const t = e.target;
  if (lockable(t) && t.dataset.locked !== '1') { t.classList.remove('editing'); setTimeout(() => { if (document.activeElement !== t) lockField(t); }, 0); }
}, true);
document.addEventListener('keydown', e => {
  const a = document.activeElement;
  if (playerOpen || !a || a.dataset.locked !== '1') return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopImmediatePropagation(); unlockField(a); }
}, true);
document.addEventListener('click', e => { if (e.target && e.target.dataset && e.target.dataset.locked === '1') unlockField(e.target); }, true);

document.addEventListener('keydown', e => {
  if (playerOpen) { playerKey(e); return; }
  if (TABP.t && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') tabCommit(true);   // erst wechseln, dann weiter (z. B. ▼ in die Ansicht)
  const a = document.activeElement;
  const typing = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && !a.readOnly;
  if (sheetOpen && ['Escape', 'Backspace'].includes(e.key) && !typing) { e.preventDefault(); ip ? closeIptv() : closeSheet(); return; }
  if (typing && !['ArrowUp', 'ArrowDown', 'Escape'].includes(e.key)) return;
  if (HB.cfgOpen && ['Escape', 'Backspace'].includes(e.key) && !typing) { e.preventDefault(); closeHeroCfg(); return; }
  if (state.view === 'cats' && ['Escape', 'Backspace'].includes(e.key) && !typing) { e.preventDefault(); closeCats(); return; }
  if (state.view === 'manage' && ['Escape', 'Backspace'].includes(e.key) && !typing) { e.preventDefault(); closeManage(); return; }
  // Reiterleiste: ◀ ▶ wechselt den Reiter sofort, ohne OK
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && a && a.closest && a.closest('.tabbar') && !sheetOpen) {
    const tabs = $$('.tabbar [data-view]').filter(b => !b.classList.contains('hidden')), nx = tabs[tabs.indexOf(a) + (e.key === 'ArrowRight' ? 1 : -1)];
    if (nx) { e.preventDefault(); tabPreview(nx); return; }
  }
  // Billboard (Top-Empfehlungen): ◀ am ersten / ▶ am letzten Button blättert durch die Titel
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && a && a.closest && a.closest('#heroContent') && heroItems.length > 1 && !sheetOpen) {
    const btns = $$('#heroContent .focusable'), i = btns.indexOf(a), right = e.key === 'ArrowRight';   // ◀ am ersten / ▶ am letzten Button
    if (right ? i === btns.length - 1 : i === 0) { e.preventDefault(); if (!e.repeat || Date.now() - heroFlipAt > 350) heroFlip(right ? 1 : -1, a); return; }
  }
  if (WLM.on) {
    e.preventDefault();
    if (e.repeat && e.key === 'Enter') return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') moveStep(e.key === 'ArrowLeft' ? -1 : 1);
    else if (['Enter', ' ', 'Escape', 'Backspace', 'ArrowUp', 'ArrowDown'].includes(e.key)) endMove();
    return;
  }
  if (NAV_KEYS.includes(e.key)) {
    e.preventDefault();
    const now = Date.now(); navFast = e.repeat || now - navLast < 200; navLast = now;   // schnell/gedrückt → ohne Animation springen
    navigate(e.key); navFast = false; return;
  }
  if (e.key === 'Enter' && a && a.dataset && (a.dataset.resume || (a.dataset.show && a.closest('.wl-row')))) {
    e.preventDefault();
    if (e.repeat || HOLD.id) return;
    holdStart(a, a.dataset.resume ? 'resume' : 'wl', a.dataset.resume || a.dataset.show);
    return;
  }
  if (e.key === 'Enter' && a && a.classList.contains('tile')) {
    e.preventDefault();
    if (e.repeat || HOLD.id) return;
    // OK kurz = öffnen, OK lang = Kontextmenü
    if (a.dataset.card || a.dataset.show || a.dataset.ser) holdStart(a, 'ctx', a.dataset.card || a.dataset.show || a.dataset.ser);
    else a.click();
    return;
  }
  if ((e.key === 'f' || e.key === 'ContextMenu') && a && a.dataset.card) { e.preventDefault(); toggleFav(a.dataset.card); }
  if (e.key === 'ContextMenu' && a && a.dataset.resume) { e.preventDefault(); hideResume(a.dataset.resume); }
  if (e.key === 'ContextMenu' && a && a.dataset.ev) { e.preventDefault(); toggleRemind(a.dataset.ev); }
});

/* ================= Klicks ================= */
document.addEventListener('click', e => {
  const t = e.target;
  if (state.view === 'wl' && typeof WLV !== 'undefined' && t.closest('#wlBody') && WLV.click(t)) return;
  const fav = t.closest('[data-fav]');
  if (fav) { e.stopPropagation(); toggleFav(fav.dataset.fav); return; }
  const ipb = t.closest('[data-ip]');
  if (ipb && ip) { iptvClick(ipb); return; }
  const ipo = t.closest('[data-iptv]');
  if (ipo) { openIptv(ipo.dataset.iptv); return; }
  const ls = t.closest('[data-livesearch]');
  if (ls) { liveSearch(ls.dataset.livesearch); return; }
  if (t.closest('#heroCfg') && heroCfgClick(t)) return;
  if (t.closest('#heroPrev')) { heroFlip(-1); return; }
  if (t.closest('#heroNext')) { heroFlip(1); return; }
  const hd = t.closest('[data-hdot]');
  if (hd) { heroGo(Number(hd.dataset.hdot)); return; }
  const hp = t.closest('[data-hplay]');
  if (hp) { const k = hp.dataset.hplay; openSheet(k).then(() => { if (sheetOpen && !ip) openIptv(k, {}); }); return; }
  const hc = t.closest('[data-hplay-cat]');
  if (hc) { const [k, n] = hc.dataset.hplayCat.split(':'); openCatalogItem(k, Number(n), true); return; }
  const pl = t.closest('[data-play]');
  if (pl) { const k = pl.dataset.play; openSheet(k).then(() => { if (sheetOpen && !ip) openIptv(k); }); return; }
  const shw = t.closest('[data-show]');
  if (shw) { openSheet(shw.dataset.show); return; }
  const cat = t.closest('[data-cat]');
  if (cat) {
    state.cat = cat.dataset.cat;
    if (state.view !== 'live') show('live');
    renderLive();
    const chip = $(`.chip[data-cat="${CSS.escape(state.cat)}"]`);
    if (chip) { chip.focus({ preventScroll: true }); chip.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }); }
    return;
  }
  const view = t.closest('[data-view]');
  if (view) { show(view.dataset.view); return; }
  const act = t.closest('[data-act]');
  if (act) { manageAction(act.dataset.act, act.dataset.id); return; }
  const sa = t.closest('[data-src-act]');
  if (sa) {
    const s = state.sources.find(x => x.id === sa.dataset.id);
    if (sa.dataset.srcAct === 'refresh' && s && !s.loading) refreshSource(s);
    if (sa.dataset.srcAct === 'fmt' && s && !s.loading) {
      s.format = s.format === 'ts' ? 'm3u8' : 'ts';
      toast(`Format: ${s.format === 'ts' ? 'MPEG-TS' : 'HLS'} – Kanäle werden neu geladen`);
      refreshSource(s);
    }
    if (sa.dataset.srcAct === 'del') removeSource(sa.dataset.id);
    return;
  }
  const card = t.closest('[data-card]');
  if (card) { openPlayer(card.dataset.card); return; }
  const evt = t.closest('[data-ev]');
  if (evt) { openSportSheet(evt.dataset.ev); return; }
  const spc = t.closest('[data-spc]');
  if (spc) { SPV.cat = spc.dataset.spc; renderSport(); const c = visibleOf(`[data-spc="${CSS.escape(SPV.cat)}"]`); if (c) { c.focus({ preventScroll: true }); c.scrollIntoView({ block: 'nearest', inline: 'center' }); } return; }
  if (t.closest('#spRem')) { const id = $('#spRem').dataset.id; toggleRemind(id); return; }
  if (t.closest('#spClose')) { closeSheet(); return; }
  if (t.closest('#spRetry')) { SP.refresh(true); return; }
  const rs = t.closest('[data-resume]');
  if (rs) { openResumeSheet(rs.dataset.resume); return; }
  const sc = t.closest('[data-scat]');
  if (sc && sc.dataset.kind && CAT[sc.dataset.kind]) {
    const k = sc.dataset.kind, S = CAT[k];
    S.cat = sc.dataset.scat; renderCatalog(k, true);
    const c = visibleOf(`[data-scat="${CSS.escape(S.cat)}"][data-kind="${k}"]`);
    if (c) { c.focus({ preventScroll: true }); c.scrollIntoView({ block: 'nearest', inline: 'center' }); }
    return;
  }
  const sr = t.closest('[data-ser]');
  if (sr) { const [k, n] = sr.dataset.ser.split(':'); openCatalogItem(k, Number(n)); return; }
  const sv = t.closest('[data-ser-act]');
  if (sv) { if (sv.dataset.serAct === 'retry') loadCatalog(sv.dataset.kind || 'series', true); return; }
  if (t.closest('#manageOpen')) { openManage(); return; }
  if (t.closest('#statsOpen')) { openStats(); return; }
  const stp = t.closest('[data-stp]');
  if (stp) { STV.period = stp.dataset.stp; renderStats(); const c = $(`#stChips [data-stp="${STV.period}"]`); if (c) c.focus({ preventScroll: true }); return; }
  // Serien-Watchlist & TMDB (dynamisch gerendert)
  if (t.closest('#wlLogin')) return wlLogin();
  if (t.closest('#wlLogout')) { WL.logout(); TM.clear(); renderSettings(); loadDiscover(true); toast('Abgemeldet'); return; }
  if (t.closest('#discReset')) { DISC.reset(); DISC.unhideAll(); renderWlGroup(); renderRecs(); toast('Vorschläge zurückgesetzt'); return; }
  if (t.closest('#wlReload')) { toast('Lade Empfehlungen …'); loadDiscover(true); return; }
  if (t.closest('#omdbSave')) {
    state.settings.omdbKey = $('#omdbKey').value.trim(); persist(); RATE.omdb = {};
    toast(state.settings.omdbKey ? 'OMDb-Schlüssel gespeichert' : 'OMDb-Schlüssel entfernt'); return;
  }
  if (t.closest('#tmdbSave')) {
    state.settings.tmdbKey = $('#tmdbKey').value.trim(); persist(); TM.clear();
    toast(state.settings.tmdbKey ? 'TMDB-Schlüssel gespeichert' : 'Eigener Schlüssel entfernt');
    loadDiscover(true); return;
  }
});
let searchT = null;
$('#q').addEventListener('input', () => { if ($('#q').value.trim() !== aiQuery) { aiSeq++; aiQuery = ''; $('#searchAi').innerHTML = ''; } clearTimeout(searchT); searchT = setTimeout(renderSearch, 180); searchShows(); });

/* ---------- Smarte Suche mit Claude (Supabase-Funktion smart-search) + Sprache ---------- */
let aiQuery = '', aiSeq = 0;
function startVoice() {
  if (!bridge || typeof bridge.listen !== 'function') return toast('Spracheingabe nur in der TV-App');
  if (!bridge.listen()) toast('Keine Spracherkennung auf diesem Gerät gefunden');
}
// Aufruf durch die App mit dem erkannten Text
window.onVoice = text => {
  text = String(text || '').trim();
  if (!text) return;
  if (state.view !== 'search') show('search');
  const q = $('#q'); q.value = text.slice(0, 80); q.dispatchEvent(new Event('input'));
  aiSearch(text);
};
function aiContext() {
  const wl = (WL.s.items || []).slice(0, 25).map(o => `${o.title} (${o.status})`);
  const seen = VP.continueList(8).map(v => v.m.show);
  return [wl.length ? 'Watchlist: ' + wl.join(', ') : '', seen.length ? 'Zuletzt: ' + seen.join(', ') : ''].filter(Boolean).join(' | ');
}
/** Bester Treffer im Anbieter-Katalog für einen Titel (Original- oder deutscher Titel). */
function aiCatalogHit(it) {
  const kind = it.type === 'movie' ? 'vod' : 'series';
  for (const t of [it.title_de, it.title].filter(Boolean)) {
    const hits = catalogHits(kind, XS.norm(t));
    if (!hits.length) continue;
    const items = CAT[kind].items, want = XS.norm(t);
    // exakter Name zuerst, sonst passendes Jahr, sonst erster Treffer
    const exact = hits.find(i => items[i].it.n === want);
    const year = it.year && hits.find(i => String(items[i].it.year || '').startsWith(String(it.year)));
    return { kind, i: exact != null ? exact : year != null && year !== false ? year : hits[0] };
  }
  return null;
}
async function aiSearch(text) {
  if (!text) return toast('Erst etwas eintippen oder 🎤 drücken');
  if (!WL.connected) return toast('Claude-Suche braucht das Watchlist-Konto (Einstellungen)');
  const seq = ++aiSeq; aiQuery = text;
  const box = $('#searchAi');
  box.innerHTML = railHTML('✨ Claude denkt nach …', skeletons(8));
  try {
    if (!await WL.ensureToken()) throw new Error('Watchlist: bitte neu anmelden');
    const r = await WL.http('POST', '/functions/v1/smart-search', { q: text, context: aiContext() });
    const j = JSON.parse(r.text || '{}');
    if (r.status < 200 || r.status > 299) throw new Error(j.error || ('Fehler ' + r.status));
    if (seq !== aiSeq) return;
    const xt = XS.accounts().length > 0;
    let html = '';
    // Live-Sender
    const chans = [];
    for (const name of j.channels || []) {
      const n = name.toLowerCase();
      visibleChannels().filter(c => c.name.toLowerCase().includes(n)).slice(0, 4).forEach(c => { if (!chans.includes(c)) chans.push(c); });
    }
    if (chans.length) html += railHTML('Sender', chans.slice(0, 12).map(tileHTML).join(''), chans.length);
    // Serien & Filme
    if (xt) {
      const seen = new Set(), tiles = [];
      for (const it of j.items || []) {
        const h = aiCatalogHit(it);
        if (!h || seen.has(h.kind + h.i)) continue;
        seen.add(h.kind + h.i);
        tiles.push(serTileHTML(h.kind, CAT[h.kind].items[h.i], h.i));
      }
      if (tiles.length) html += railHTML('Bei deinem Anbieter', tiles.join(''), tiles.length);
    } else if (TM.key()) {
      const res = await Promise.all((j.items || []).slice(0, 10).map(it => TM.search(it.title_de || it.title).then(l => l.find(p => p.type === it.type) || l[0]).catch(() => null)));
      const tiles = res.filter(Boolean).map(p => showTileHTML(p));
      if (tiles.length) html += railHTML('Serien & Filme', tiles.join(''), tiles.length);
    }
    if (seq !== aiSeq) return;
    const head = `<p class="ai-answer">✨ ${esc(j.answer || 'Vorschläge von Claude')}</p>`;
    keepFocus(() => { box.innerHTML = head + (html || `<p class="empty">Nichts davon gibt es bei deinem Anbieter.</p>`); });
    const first = box.querySelector('.tile.focusable');
    if (first && document.activeElement && document.activeElement.dataset.key === 'ai') first.focus({ preventScroll: true });
  } catch (e) {
    if (seq === aiSeq) box.innerHTML = `<p class="empty">Claude-Suche: ${esc(e.message)}</p>`;
  }
}

/* ---------- Bildschirmtastatur (wie bei Netflix) ---------- */
const KBD_KEYS = 'abcdefghijklmnopqrstuvwxyzäöüß1234567890'.split('');
function renderKbd() {
  $('#kbd').innerHTML =
    `<button class="key wide ai focusable" data-key="voice" type="button" aria-label="Sprechen">🎤 Sprechen</button>` +
    `<button class="key wide ai focusable" data-key="ai" type="button" aria-label="Mit Claude suchen">✨ Claude</button>` +
    `<button class="key wide focusable" data-key=" " type="button" aria-label="Leerzeichen">␣ Leer</button>` +
    `<button class="key wide focusable" data-key="⌫" type="button" aria-label="Löschen">⌫</button>` +
    KBD_KEYS.map(k => `<button class="key focusable" data-key="${k}" type="button">${k}</button>`).join('') +
    `<button class="key full focusable" data-key="clear" type="button">Leeren</button>`;
}
function kbdInput(k) {
  if (k === 'voice') return startVoice();
  if (k === 'ai') return aiSearch($('#q').value.trim());
  const q = $('#q');
  let v = q.value;
  if (k === '⌫') v = v.slice(0, -1);
  else if (k === 'clear') v = '';
  else if (k === ' ') { if (v && !v.endsWith(' ')) v += ' '; }
  else if (v.length < 40) v += k;
  if (v === q.value) return;
  q.value = v;
  q.dispatchEvent(new Event('input'));
}
renderKbd();
$('#kbd').addEventListener('click', e => { const b = e.target.closest('[data-key]'); if (b) kbdInput(b.dataset.key); });
// Hardware-Tastatur (Bluetooth / PC) tippt ebenfalls in die Suche
document.addEventListener('keydown', e => {
  if (state.view !== 'search' || playerOpen || sheetOpen || e.ctrlKey || e.altKey || e.metaKey) return;
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && !a.readOnly) return;
  if (e.key.length === 1 && /[\p{L}\p{N} .\-']/u.test(e.key)) { e.preventDefault(); kbdInput(e.key === ' ' ? ' ' : e.key.toLowerCase()); }
  else if (e.key === 'Backspace' && $('#q').value) { e.preventDefault(); kbdInput('⌫'); }
});
$('#mq').addEventListener('input', renderManage);
$('#vpnBadge').addEventListener('click', () => { if (bridge) bridge.openVpn(); });

async function wlLogin() {
  const mail = $('#wlMail').value.trim(), pass = $('#wlPass').value;
  if (!mail || !pass) return toast('E-Mail und Passwort eingeben');
  const b = $('#wlLogin'); b.disabled = true; b.textContent = 'Anmelden …';
  try {
    await WL.login(mail, pass);
    SYNC.run(true);
    toast('Angemeldet – lade Empfehlungen …');
    TM.clear(); renderSettings(); loadDiscover(true);
  } catch (e) { toast(e.message); b.disabled = false; b.textContent = 'Anmelden'; }
}

/* ================= Kanäle (manuell) ================= */
const fld = n => $(`#chForm [name="${n}"]`);
function resetForm() { $('#chForm').reset(); editId = null; $('#formTitle').textContent = 'Kanal manuell hinzufügen'; }
function manageAction(act, id) {
  const c = byId(id);
  if (!c) return;
  if (act === 'fav') return toggleFav(id);
  if (act === 'del') {
    if (!confirm(`„${c.name}“ löschen?`)) return;
    state.channels = state.channels.filter(x => x.id !== id);
    pruneRefs(); return refresh();
  }
  if (act === 'edit') {
    editId = id;
    fld('name').value = c.name; fld('group').value = c.group; fld('url').value = c.url; fld('logo').value = c.logo || '';
    $('#formTitle').textContent = 'Kanal bearbeiten';
    fld('name').focus(); fld('name').scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}
$('#chForm').addEventListener('submit', e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const data = { name: (f.get('name') || '').trim(), group: (f.get('group') || '').trim() || 'Sonstige', url: (f.get('url') || '').trim(), logo: (f.get('logo') || '').trim() };
  if (!data.name || !data.url) return;
  if (editId) { const c = byId(editId); if (c) { Object.assign(c, data); chSaved.ref = null; } }
  else state.channels.push({ id: 'manual_' + uid(), src: 'manual', ...data });
  resetForm(); refresh(); toast('Kanal gespeichert');
});
$('#formCancel').addEventListener('click', resetForm);

/* ================= Einstellungen ================= */
function setType(t) {
  $('#formM3u').classList.toggle('hidden', t !== 'm3u');
  $('#formXt').classList.toggle('hidden', t !== 'xt');
  $('#typeM3u').classList.toggle('sel', t === 'm3u');
  $('#typeXt').classList.toggle('sel', t === 'xt');
}
$('#typeM3u').addEventListener('click', () => setType('m3u'));
$('#typeXt').addEventListener('click', () => setType('xt'));
$$('[data-fmt]').forEach(b => b.addEventListener('click', () => {
  xtFmt = b.dataset.fmt;
  $$('[data-fmt]').forEach(x => x.classList.toggle('sel', x === b));
}));
$('#m3uAdd').addEventListener('click', async e => {
  const url = $('#m3uUrl').value.trim();
  if (!/^https?:\/\//i.test(url)) return toast('Bitte einen gültigen http(s)-Link eingeben');
  const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Lädt …';
  $('#m3uErr').textContent = '';
  const src = { id: 's' + uid(), type: 'm3u', name: $('#m3uName').value.trim() || 'M3U-Playlist', url };
  const ok = await addSource(src);
  btn.disabled = false; btn.textContent = 'Hinzufügen & laden';
  if (ok) { $('#m3uName').value = ''; $('#m3uUrl').value = ''; }
  else $('#m3uErr').textContent = 'Fehler: ' + (src.error || 'unbekannt');
});
$('#xtAdd').addEventListener('click', async e => {
  let server = $('#xtServer').value.trim(), user = $('#xtUser').value.trim(), pass = $('#xtPass').value.trim();
  const link = parseXtreamLink(server);
  if (link) { server = link.server; user = user || link.user; pass = pass || link.pass; }
  if (!server || !user || !pass) return toast('Server, Benutzername und Passwort ausfüllen');
  const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Anmelden …';
  $('#xtErr').textContent = '';
  const src = { id: 's' + uid(), type: 'xtream', name: $('#xtName').value.trim() || 'Xtream', server: normServer(server), user, pass, format: xtFmt };
  const ok = await addSource(src);
  btn.disabled = false; btn.textContent = 'Anmelden & laden';
  if (ok) ['#xtName', '#xtServer', '#xtUser', '#xtPass'].forEach(s => $(s).value = '');
  else $('#xtErr').textContent = 'Fehler: ' + (src.error || 'unbekannt') + ' (Server: ' + src.server + ')';
});
function toggleSetting(key) { state.settings[key] = !state.settings[key]; persist(); renderSettings(); }
$('#swAuto').addEventListener('click', () => toggleSetting('autoRefresh'));
$('#swLite').addEventListener('click', () => { toggleSetting('lite'); applyLite(); });
$('#swTrAuto').addEventListener('click', () => { state.settings.trailerAuto = state.settings.trailerAuto === false; persist(); renderSettings(); });
$('#swTrSound').addEventListener('click', () => { state.settings.trailerSound = !state.settings.trailerSound; persist(); renderSettings(); });
$('#trSeg').addEventListener('click', e => { const b = e.target.closest('[data-trd]'); if (!b) return; state.settings.trailerDelay = Number(b.dataset.trd); persist(); renderSettings(); });
$('#swNative').addEventListener('click', () => { state.settings.nativeVod = state.settings.nativeVod === false; persist(); renderSettings(); });
$('#swNativeLive').addEventListener('click', () => { state.settings.nativeLive = state.settings.nativeLive === false; persist(); renderSettings(); });
$('#bufSeg').addEventListener('click', e => { const b = e.target.closest('[data-buf]'); if (!b) return; state.settings.liveBuf = Number(b.dataset.buf); persist(); renderSettings(); });
// „Quelle hinzufügen“ nur bei Bedarf aufklappen – spart Scrollen über die Eingabefelder
var addSrcOpen = false;
$('#addSrcToggle').addEventListener('click', () => {
  addSrcOpen = !addSrcOpen; renderSettings();
  if (addSrcOpen) $('#typeM3u').focus({ preventScroll: false });
});
$$('#saverSeg [data-saver]').forEach(b => b.addEventListener('click', () => { state.settings.saver = Number(b.dataset.saver); persist(); renderSettings(); b.focus({ preventScroll: true }); }));
$('#saverNow').addEventListener('click', () => openSaver());
$('#heroSetOpen').addEventListener('click', () => openHeroCfg());
$('#heroUnlock').addEventListener('click', () => { HB.unlock(); renderSettings(); setupHero(); toast('Startseiten-Leiste entsperrt'); const b = $('#heroSetOpen'); if (b) b.focus({ preventScroll: true }); });
$$('#accentSeg [data-accent]').forEach(b => b.addEventListener('click', () => { state.settings.accent = b.dataset.accent; persist(); applyTheme(); b.focus({ preventScroll: true }); }));
$$('#tabsSeg [data-tab]').forEach(b => b.addEventListener('click', () => {
  const t = b.dataset.tab, h = new Set(state.settings.hideTabs || []);
  h.has(t) ? h.delete(t) : h.add(t);
  state.settings.hideTabs = [...h]; persist(); applyTabs(); b.focus({ preventScroll: true });
}));
$('#swVpnAuto').addEventListener('click', () => toggleSetting('vpnAuto'));
$('#swVpnReq').addEventListener('click', () => toggleSetting('vpnReq'));
$('#vpnOpen').addEventListener('click', () => {
  if (!bridge) return toast('Nur in der TV-App verfügbar');
  if (!bridge.openVpn()) toast('ProtonVPN ist nicht installiert');
});
$('#demoAdd').addEventListener('click', () => {
  const ids = new Set(state.channels.map(c => c.id));
  state.channels.push(...DEMO.filter(c => !ids.has(c.id)).map(c => ({ ...c })));
  refresh(); toast('Demo-Kanäle hinzugefügt');
});
$('#resetAll').addEventListener('click', () => {
  if (!confirm('Alle Quellen, Kanäle, Favoriten und Einstellungen löschen?')) return;
  state.channels = []; state.favs = []; state.recent = []; state.sources = []; state.settings = { ...DEFAULT_SETTINGS }; state.cat = 'Alle';
  WL.logout(); TM.clear(); heroItems = []; XS.cat_ = {}; XS.info_ = {}; IDB.clear();
  resetCatalogs(); refresh(); renderRecs(); renderHero(); toast('Zurückgesetzt');
});

/* ================= ProtonVPN ================= */
function vpn() {
  if (!bridge) return null;
  try { return { installed: !!bridge.vpnInstalled(), active: !!bridge.vpnActive() }; } catch (e) { return null; }
}
function renderVpn() {
  const v = vpn(), b = $('#vpnBadge');
  if (!v || !v.installed) {
    b.classList.add('hidden');
    $('#vpnFoot').textContent = !bridge ? 'Nur in der TV-App verfügbar.' : 'ProtonVPN ist auf diesem Gerät nicht installiert.';
    return;
  }
  b.classList.remove('hidden');
  b.classList.toggle('on', v.active);
  b.classList.toggle('off', !v.active);
  $('#vpnText').textContent = v.active ? 'VPN aktiv' : 'Kein VPN';
  $('#vpnFoot').textContent = v.active ? 'Status: VPN verbunden.' : 'Status: nicht verbunden. In ProtonVPN auf „Verbinden“ drücken und mit Zurück zu StreamTV wechseln.';
}
function vpnOnStart() {
  renderVpn();
  const v = vpn();
  if (state.settings.vpnAuto && v && v.installed && !v.active) {
    toast('Starte ProtonVPN … danach mit Zurück zu StreamTV');
    setTimeout(() => { const w = vpn(); if (w && !w.active) bridge.openVpn(); }, 1500);
  }
}
window.onAppResume = () => {
  // Berechtigung „Unbekannte Apps“ gerade erteilt → Update direkt fortsetzen
  if (UPD.inst && UPD.inst.st === 'perm' && bridge && bridge.canInstall && bridge.canInstall()) setTimeout(installUpdate, 400);
  if (UPD.inst && UPD.inst.st === 'confirm') { UPD.inst = null; renderUpdate(); }
  if (LUPD.inst && LUPD.inst.st === 'perm' && bridge && bridge.canInstall && bridge.canInstall()) setTimeout(installLauncher, 400);
  if (LUPD.inst && LUPD.inst.st === 'confirm') { LUPD.inst = null; renderUpdate(); }
  SYNC.run(false); renderVpn(); setTimeout(renderVpn, 2500); if (playerOpen && (RC.waiting || RC.dead)) retryNow();
  if (!playerOpen) setTimeout(() => checkUpdate(false), 1500); };

/* ================= Update-Hinweis (GitHub-Releases) ================= */
const UPD = {
  STORE: 'streamtv.update', EVERY: 30 * 60 * 1000,
  API: 'https://api.github.com/repos/Oventa-cmd/StreamTV/releases/latest',
  APK: 'https://github.com/Oventa-cmd/StreamTV/releases/latest/download/StreamTV.apk',
  s: null, busy: false,
  get() { if (!this.s) { try { this.s = JSON.parse(localStorage.getItem(this.STORE) || '{}'); } catch (e) { this.s = {}; } } return this.s; },
  save() { try { localStorage.setItem(this.STORE, JSON.stringify(this.s)); } catch (e) {} }
};
/** TV-Launcher (eigenes Repo) – wird ebenfalls über StreamTV aktualisiert. */
const LUPD = {
  STORE: 'streamtv.update.launcher',
  API: 'https://api.github.com/repos/Oventa-cmd/TV-Launcher/releases/latest',
  s: null, inst: null,
  get() { if (!this.s) { try { this.s = JSON.parse(localStorage.getItem(this.STORE) || '{}'); } catch (e) { this.s = {}; } } return this.s; },
  save() { try { localStorage.setItem(this.STORE, JSON.stringify(this.s)); } catch (e) {} }
};
const launcherSupported = () => !!(bridge && typeof bridge.installLauncher === 'function');
function launcherVersion() { try { return launcherSupported() ? String(bridge.launcherVersion() || '') : ''; } catch (e) { return ''; } }
function launcherUpdateAvailable() {
  const u = LUPD.get(), cur = runOf(launcherVersion());
  return !!(cur && u.latest && u.apk && runOf(u.latest) > cur);
}
/** Neueste Launcher-Version von GitHub holen (APK-Link aus den Release-Dateien). */
async function checkLauncher() {
  const u = LUPD.get();
  try {
    const r = await request('GET', LUPD.API, { headers: { Accept: 'application/vnd.github+json' }, timeout: 15000 });
    if (r.status === 404) throw new Error('Launcher-Releases nicht erreichbar – ist das Repo TV-Launcher öffentlich?');
    if (r.status !== 200) throw new Error(r.status === 403 ? 'GitHub-Limit erreicht – später erneut versuchen' : 'GitHub antwortet nicht (' + r.status + ')');
    const j = JSON.parse(r.text);
    const a = (j.assets || []).find(x => /\.apk$/i.test(x.name || ''));
    Object.assign(u, { at: Date.now(), latest: j.tag_name || '', apk: a ? a.browser_download_url : '', err: a ? '' : 'Im Release ist kein APK' });
  } catch (e) { Object.assign(u, { at: Date.now(), err: e.message }); }
  LUPD.save();
}
/** Laufnummer aus „v1.0.42“ bzw. „1.0.42“. */
const runOf = v => { const m = String(v || '').match(/(\d+)\.(\d+)\.(\d+)/); return m ? Number(m[3]) : 0; };
function appVersion() { try { return bridge ? String(bridge.appVersion() || '') : ''; } catch (e) { return ''; } }
function updateAvailable() {
  const u = UPD.get(), cur = runOf(appVersion());
  return !!(cur && u.latest && runOf(u.latest) > cur);
}
async function checkUpdate(manual) {
  const u = UPD.get();
  if (UPD.busy) return;
  if (!bridge && !manual) return;   // nur in der Fire-TV-App
  if (!manual && u.at && Date.now() - u.at < UPD.EVERY) return;
  UPD.busy = true; renderUpdate();
  try {
    const r = await request('GET', UPD.API, { headers: { Accept: 'application/vnd.github+json' }, timeout: 15000 });
    if (r.status !== 200) throw new Error(r.status === 403 ? 'GitHub-Limit erreicht – später erneut versuchen' : 'GitHub antwortet nicht (' + r.status + ')');
    const j = JSON.parse(r.text);
    Object.assign(u, { at: Date.now(), latest: j.tag_name || '', date: j.published_at || '', name: j.name || '', err: '' });
    UPD.save();
    if (launcherSupported() && launcherVersion()) {
      const had = launcherUpdateAvailable() && LUPD.get().latest;
      await checkLauncher();
      const L = LUPD.get();
      if (launcherUpdateAvailable() && (manual || had !== L.latest) && !updateAvailable())
        toast(`TV-Launcher-Update ${L.latest.replace(/^v/, '')} verfügbar – Einstellungen → App-Update`);
    }
    if (updateAvailable()) {
      if (!manual && bridge && typeof bridge.installUpdate === 'function') updPrompt(u.latest.replace(/^v/, ''));
      else toast(`Update verfügbar: Version ${u.latest.replace(/^v/, '')} – unter „Einstellungen → App-Update“ installieren`);
    }
    else if (manual && !launcherUpdateAvailable()) toast(appVersion() ? 'StreamTV ist aktuell' : 'Neueste Version: ' + (u.latest || '–'));
  } catch (e) {
    u.at = Date.now(); u.err = e.message; UPD.save();
    if (manual) toast('Update-Prüfung fehlgeschlagen: ' + e.message);
  } finally { UPD.busy = false; renderUpdate(); }
}
function renderUpdate() {
  const box = $('#updGroup');
  if (!box) return;
  const u = UPD.get(), cur = appVersion(), avail = updateAvailable();
  const when = u.at ? new Date(u.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : 'noch nie';
  const latest = u.latest ? u.latest.replace(/^v/, '') : '';
  let html = `<div class="row-item"><div class="meta">
      <b>${avail ? `Update verfügbar: Version ${esc(latest)}` : cur && latest ? 'StreamTV ist aktuell' : 'Installierte Version'}</b>
      <small>Installiert: ${esc(cur || '– (nur in der TV-App)')}${latest ? ' · Neueste: ' + esc(latest) : ''} · geprüft: ${esc(when)}</small>
      ${u.err ? `<small class="err">${esc(u.err)}</small>` : ''}
    </div><div class="actions"><button class="mini focusable" id="updCheck" ${UPD.busy ? 'aria-disabled="true"' : ''}>${UPD.busy ? 'Prüfe …' : 'Jetzt prüfen'}</button></div></div>`;
  const inApp = !!(bridge && typeof bridge.installUpdate === 'function');
  if (avail && inApp) {
    const I = UPD.inst || {};
    const label = I.st === 'progress' ? (I.pct >= 0 ? `Lade … ${I.pct} %` : 'Lade …')
      : I.st === 'confirm' ? 'Bitte am Fernseher bestätigen …' : 'Jetzt herunterladen & installieren';
    const busy = I.st === 'progress';
    html += `<div class="row-item"><div class="meta"><b>Direkt hier aktualisieren</b>
        <small>${I.st === 'error' ? `<span class="err">${esc(I.msg)}</span>` : I.st === 'perm' ? 'Einmalig erlauben: In den Einstellungen „StreamTV“ das Installieren unbekannter Apps zulassen, dann zurück und erneut drücken.' : 'Lädt die neue Version von GitHub und installiert sie. StreamTV schließt sich dabei kurz – danach einfach wieder öffnen. Einstellungen und Daten bleiben erhalten.'}</small>
        ${busy && I.pct >= 0 ? `<span class="ip-pbar upd-bar"><i style="width:${I.pct}%"></i></span>` : ''}
      </div><div class="actions"><button class="mini primary focusable" id="updInstall" ${busy ? 'aria-disabled="true"' : ''}>${label}</button></div></div>`;
  }
  if (avail) html += `<div class="row-item upd-cmd"><div class="meta"><b>${inApp ? 'Alternativ am PC (ADB)' : 'Am PC aktualisieren (ADB)'}</b>
      <code>curl.exe -L -o StreamTV.apk ${esc(UPD.APK)}\nadb connect &lt;IP-des-Fernsehers&gt;:&lt;Port&gt;\nadb install -r StreamTV.apk</code></div></div>`;
  html += renderLauncherUpdate();
  const hadFocus = document.activeElement && document.activeElement.id;
  box.innerHTML = html;
  if (hadFocus && box.querySelector('#' + hadFocus)) box.querySelector('#' + hadFocus).focus({ preventScroll: true });
  $('#updFoot').textContent = avail ? 'Die IP steht unter Einstellungen → Netzwerk (Fire TV: Mein Fire TV → Info → Netzwerk). Einstellungen und Daten bleiben beim Update erhalten.' : '';
  $$('.tabbar [data-view="settings"]').forEach(b => b.classList.toggle('badge', avail || launcherUpdateAvailable()));
}
/** Zeile(n) für den TV-Launcher unter „App-Update“. */
function renderLauncherUpdate() {
  if (!launcherSupported()) return '';
  const cur = launcherVersion();
  if (!cur) return '';   // Launcher nicht installiert
  const L = LUPD.get(), avail = launcherUpdateAvailable();
  const latest = L.latest ? L.latest.replace(/^v/, '') : '';
  const I = LUPD.inst || {};
  const busy = I.st === 'progress';
  const label = busy ? (I.pct >= 0 ? `Lade … ${I.pct} %` : 'Lade …')
    : I.st === 'confirm' ? 'Bitte am Fernseher bestätigen …' : 'Launcher aktualisieren';
  const sub = I.st === 'error' ? `<span class="err">${esc(I.msg)}</span>`
    : I.st === 'perm' ? 'Einmalig erlauben: „StreamTV“ das Installieren unbekannter Apps zulassen, dann zurück und erneut drücken.'
    : `Installiert: ${esc(cur)}${latest ? ' · Neueste: ' + esc(latest) : ''}${L.err ? ` · <span class="err">${esc(L.err)}</span>` : ''}`;
  return `<div class="row-item"><div class="meta">
      <b>${avail ? `TV-Launcher: Update ${esc(latest)} verfügbar` : 'TV-Launcher ist aktuell'}</b>
      <small>${sub}</small>
      ${busy && I.pct >= 0 ? `<span class="ip-pbar upd-bar"><i style="width:${I.pct}%"></i></span>` : ''}
    </div>${avail ? `<div class="actions"><button class="mini primary focusable" id="lupdInstall" ${busy ? 'aria-disabled="true"' : ''}>${label}</button></div>` : ''}</div>`;
}
/** Launcher-APK laden und installieren (Android-Seite: Updater.kt). */
function installLauncher() {
  const L = LUPD.get();
  if (!launcherSupported() || !L.apk) return;
  if (LUPD.inst && LUPD.inst.st === 'progress') return;
  if (!bridge.canInstall()) {
    LUPD.inst = { st: 'perm' }; renderUpdate();
    toast('Bitte „Unbekannte Apps installieren“ für StreamTV erlauben');
    setTimeout(() => bridge.openInstallPermission(), 700);
    return;
  }
  LUPD.inst = { st: 'progress', pct: 0 };
  if (!bridge.installLauncher(L.apk)) LUPD.inst = { st: 'error', msg: 'Es läuft bereits ein Download' };
  renderUpdate();
}
document.addEventListener('click', e => {
  if (e.target.closest('#updCheck')) checkUpdate(true);
  if (e.target.closest('#updInstall')) installUpdate();
  if (e.target.closest('#lupdInstall')) installLauncher();
});
/** Update direkt in der App laden und installieren (Android-Seite: Updater.kt). */
function installUpdate() {
  if (!bridge || typeof bridge.installUpdate !== 'function') return;
  if (UPD.inst && UPD.inst.st === 'progress') return;
  if (!bridge.canInstall()) {
    UPD.inst = { st: 'perm' }; renderUpdate();
    toast('Bitte „Unbekannte Apps installieren“ für StreamTV erlauben');
    setTimeout(() => bridge.openInstallPermission(), 700);
    return;
  }
  UPD.inst = { st: 'progress', pct: 0 };
  if (!bridge.installUpdate(UPD.APK)) UPD.inst = { st: 'error', msg: 'Download läuft bereits' };
  renderUpdate();
}
/** Hinweis beim Start: Update direkt anbieten (zur Update-Kachel springen, OK installiert). */
function updPrompt(ver) {
  const u = UPD.get();
  if (u.prompted === ver || playerOpen) { toast(`Update ${ver} verfügbar – Einstellungen → App-Update`); return; }
  u.prompted = ver; UPD.save();
  toast(`Update ${ver} verfügbar – OK auf „Jetzt installieren“ drücken`);
  show('settings');
  setTimeout(() => { const b = $('#updInstall'); if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'center' }); } }, 300);
}
// Rückmeldungen der App: progress <%> · confirm · done · error <Text>  (which: app | launcher)
window.onUpdState = (st, info, which) => {
  if (which === 'launcher') {
    if (st === 'progress') { const pct = Number(info); if (LUPD.inst && LUPD.inst.st === 'progress' && LUPD.inst.pct === pct) return; LUPD.inst = { st, pct }; }
    else if (st === 'error') { LUPD.inst = { st, msg: info || 'Fehler' }; toast('Launcher-Update: ' + (info || 'Fehler')); }
    else if (st === 'done') { LUPD.inst = null; toast('TV-Launcher aktualisiert'); }
    else LUPD.inst = { st };
    if (state.view === 'settings') renderUpdate();
    return;
  }
  if (st === 'progress') { const pct = Number(info); if (UPD.inst && UPD.inst.st === 'progress' && UPD.inst.pct === pct) return; UPD.inst = { st, pct }; }
  else if (st === 'error') { UPD.inst = { st, msg: info || 'Fehler' }; toast('Update: ' + (info || 'Fehler')); }
  else if (st === 'done') { UPD.inst = null; toast('Update installiert'); }
  else UPD.inst = { st };
  if (state.view === 'settings') renderUpdate();
};

/* ================= Design: Kopfzeile, Tab-Pill, Übergänge ================= */
function updateHeader() {
  $('header').classList.toggle('scrolled', state.view !== 'home' || window.scrollY > 40);
}
/** Ausgeblendete Menüpunkte (Einstellungen → Menüpunkte). Ist der aktive Reiter betroffen, geht es zurück auf „Start“. */
const HIDEABLE_TABS = ['series', 'movies', 'sport', 'live', 'wl'];
function applyTabs() {
  const h = new Set((state.settings.hideTabs || []).filter(t => HIDEABLE_TABS.includes(t)));
  HIDEABLE_TABS.forEach(t => $$(`.tabbar [data-view="${t}"]`).forEach(b => b.classList.toggle('hidden', h.has(t))));
  $$('#tabsSeg [data-tab]').forEach(b => { b.classList.toggle('sel', !h.has(b.dataset.tab)); b.setAttribute('aria-pressed', String(!h.has(b.dataset.tab))); });
  if (h.has(state.view)) show('home');
  moveTabInd();
}
function moveTabInd() {
  const ind = $('.tab-ind'), b = $('.tabbar button.active');
  if (!ind) return;
  if (!b) { ind.style.opacity = '0'; return; }
  ind.style.opacity = '1';
  ind.style.width = b.offsetWidth + 'px';
  ind.style.transform = `translateX(${b.offsetLeft}px)`;
}
let sheetAnimT = null;
function sheetAnim() {
  const s = $('#sheet');
  s.classList.remove('anim'); void s.offsetWidth; s.classList.add('anim');
  clearTimeout(sheetAnimT);
  sheetAnimT = setTimeout(() => s.classList.remove('anim'), 1100);
}
function applyLite() { document.body.classList.toggle('lite', !!state.settings.lite); }
function applyTheme() {
  const de = document.documentElement;
  de.removeAttribute('data-theme'); de.removeAttribute('data-skin');   // frühere Designs (V1/V2) gibt es nicht mehr
  const ac = ACCENTS.includes(state.settings.accent) ? state.settings.accent : 'white';
  de.dataset.accent = ac;
  try { if (bridge && bridge.setTheme) bridge.setTheme(ac); } catch (e) {}   // TV-Launcher übernimmt die Akzentfarbe
  $$('#accentSeg [data-accent]').forEach(b => b.classList.toggle('sel', b.dataset.accent === ac));
  applyTabs();
  const tc = $('meta[name=theme-color]'); if (tc) tc.content = '#050506';
}
window.addEventListener('scroll', updateHeader, { passive: true });
window.addEventListener('resize', moveTabInd);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(moveTabInd);
// Bilder weich einblenden, sobald sie geladen sind
document.addEventListener('load', e => { const t = e.target; if (t && t.tagName === 'IMG') t.classList.add('ok'); }, true);
document.documentElement.classList.add('fx');

/* ================= Uhr ================= */
function tick() { $('#clock').textContent = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); }

/* ================= Start ================= */
load();
applyLite();
applyTheme();
SP.load();
SP.onUpdate(() => { if (state.view === 'sport') renderSport(); if (sheetOpen && spSheet) renderSportSheet(); });
EPG.load();
EPG.onUpdate(epgPatch);
document.addEventListener('scroll', () => { EPG.scan(); if (state.view === 'series') catalogMore('series'); if (state.view === 'movies') catalogMore('vod'); }, true);
setInterval(() => {   // laufende Sendung aktuell halten
  const ids = new Set($$('.tile[data-card]').map(t => t.dataset.card));
  ids.forEach(epgPatch);
  if (playerOpen && !vod) { renderOsdEpg(); EPG.want(byId(currentId)); }
  EPG.scan();
}, 60000);
WL.load();
TM.load();
persist();
setTimeout(() => SYNC.run(true).finally(() => setTimeout(backfillWatched, 2000)), 3000);   // Cloud-Sync + fehlende Watchlist-Einträge
renderAll();
show('home');
tick(); setInterval(tick, 15000);
setInterval(renderVpn, 15000);
try { if (bridge) $('#appVersion').textContent = 'Version ' + bridge.appVersion(); } catch (e) {}
vpnOnStart();
setTimeout(() => checkUpdate(false), 5000);   // Start nicht blockieren
setTimeout(() => { loadLib('hls'); loadLib('ts'); }, 6000);   // Ausweich-Player still vorladen
setTimeout(() => SP.refresh(false), 8000);
VP.share();    // Sportdaten im Hintergrund (für Erinnerungen)
setInterval(checkReminders, 15000);
setTimeout(checkReminders, 3000);
setupHero();
loadDiscover(false);
setTimeout(bgCatalogs, 2500);   // Kataloge für „nur verfügbare“ Empfehlungen
if (state.settings.autoRefresh) {
  const stale = state.sources.filter(s => !s.updated || Date.now() - s.updated > 6 * 3600 * 1000);
  (async () => { for (const s of stale) await refreshSource(s, true); })();
}

/* ================= Zugangsdaten vom Laptop (per ADB übertragen) ================= */
/* ---------- Umzug auf ein anderes Gerät (Sicherung per adb) ----------
 * Export: adb shell am start -n de.oventa.streamtv/.MainActivity --es backup export
 *   -> /sdcard/Android/data/de.oventa.streamtv/files/streamtv-backup.json
 * Import: Datei an dieselbe Stelle kopieren, dann --es backup import
 * Enthält Quellen, Kanäle, Favoriten, Einstellungen, Weiterschauen-Fortschritt,
 * Intro-Marken, Tonspur-Wahl, Erinnerungen und das Watchlist-Konto. Caches nicht. */
const BACKUP_SKIP = ['streamtv.epg', 'streamtv.tmdb', 'streamtv.sport', 'streamtv.update', 'streamtv.update.launcher'];
function exportBackup() {
  const data = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith('streamtv.') && !BACKUP_SKIP.includes(k)) data[k] = localStorage.getItem(k);
  }
  let ok = false;
  try { ok = !!(bridge && bridge.writeBackup(JSON.stringify({ app: 'StreamTV', v: 1, at: Date.now(), data }))); } catch (e) {}
  const n = Object.keys(JSON.parse(data['streamtv.vodpos'] || '{}')).length;
  toast(ok ? `Sicherung erstellt · ${n} Folgen/Filme mit Fortschritt` : 'Sicherung fehlgeschlagen');
  return ok;
}
function importBackup(text) {
  let b = null;
  try { b = JSON.parse(text); } catch (e) {}
  if (!b || b.app !== 'StreamTV' || !b.data) { toast('Keine gültige StreamTV-Sicherung gefunden'); return false; }
  for (const [k, v] of Object.entries(b.data)) {
    if (typeof v !== 'string' || !k.startsWith('streamtv.')) continue;
    if (k === VP.STORE) {
      // Fortschritt zusammenführen: pro Titel gewinnt der neuere Stand
      let cur = {}, inc = {};
      try { cur = JSON.parse(localStorage.getItem(k) || '{}'); inc = JSON.parse(v); } catch (e) {}
      for (const id in inc) if (!cur[id] || (inc[id].at || 0) > (cur[id].at || 0)) cur[id] = inc[id];
      localStorage.setItem(k, JSON.stringify(cur));
    } else {
      localStorage.setItem(k, v);
    }
  }
  toast('Daten übernommen – StreamTV startet neu …');
  setTimeout(() => location.reload(), 500);
  return true;
}
window.exportBackup = exportBackup;
window.importBackup = importBackup;

// Aufruf durch die App: importConfig("<Inhalt von zugang.txt>")
async function importConfig(text) {
  const cfg = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/i);
    if (m && !line.trim().startsWith('#')) cfg[m[1].toUpperCase()] = m[2];
  }
  const done = [];
  show('settings');
  // Xtream
  let server = cfg.SERVER || '', user = cfg.BENUTZER || '', pass = cfg.PASSWORT || '';
  const link = parseXtreamLink(server);
  if (link) { server = link.server; user = user || link.user; pass = pass || link.pass; }
  if (server && user && pass) {
    server = normServer(server);
    let src = state.sources.find(s => s.type === 'xtream' && s.server === server && s.user === user);
    const fmt = /ts/i.test(cfg.FORMAT || '') ? 'ts' : 'm3u8';
    if (src) {
      Object.assign(src, { pass, format: fmt, name: cfg.NAME || src.name });
      done.push((await refreshSource(src)) ? `Xtream „${src.name}“ aktualisiert` : `Xtream: ${src.error}`);
    } else {
      src = { id: 's' + uid(), type: 'xtream', name: cfg.NAME || 'Xtream', server, user, pass, format: fmt };
      const ok = await addSource(src);
      done.push(ok ? `Xtream „${src.name}“ hinzugefügt` : `Xtream: ${src.error}`);
      if (!ok) $('#xtErr').textContent = 'Fehler: ' + src.error + ' (Server: ' + server + ')';
    }
  }
  // M3U
  if (/^https?:\/\//i.test(cfg.M3U || '') && !state.sources.some(s => s.type === 'm3u' && s.url === cfg.M3U)) {
    const src = { id: 's' + uid(), type: 'm3u', name: cfg.M3U_NAME || 'M3U-Playlist', url: cfg.M3U };
    done.push((await addSource(src)) ? `M3U „${src.name}“ hinzugefügt` : `M3U: ${src.error}`);
  }
  // Serien-Watchlist
  if (cfg.WATCHLIST_EMAIL && cfg.WATCHLIST_PASSWORT && (!WL.connected || (WL.s.email || '').toLowerCase() !== cfg.WATCHLIST_EMAIL.trim().toLowerCase())) {
    try { await WL.login(cfg.WATCHLIST_EMAIL, cfg.WATCHLIST_PASSWORT); TM.clear(); loadDiscover(true); SYNC.run(true); done.push('Watchlist angemeldet'); }
    catch (e) { done.push('Watchlist: ' + e.message); }
  }
  if (cfg.OMDB_KEY) { state.settings.omdbKey = cfg.OMDB_KEY; persist(); RATE.omdb = {}; done.push('OMDb-Schlüssel gespeichert'); }
  if (cfg.TMDB_KEY) { state.settings.tmdbKey = cfg.TMDB_KEY; persist(); TM.clear(); loadDiscover(true); done.push('TMDB-Schlüssel gespeichert'); }
  renderSettings();
  toast(done.length ? done.join(' · ') : 'Keine Zugangsdaten in zugang.txt gefunden');
  return done;
}
