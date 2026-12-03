/* =====================================================================
   StreamTV V2 – Startseiten-Leiste („Featured“-Karussell)
   Quellen: TMDB-Top (nur was der Anbieter hat), zufällig aus dem eigenen
   Serien-/Film-Katalog, Mischung oder Favoriten (Watchlist + Lieblingssender).
   Einstellungen: pro Gerät/Browser (localStorage „streamtv.hero“) und zentral
   im Konto (state.settings.hero, wird synchronisiert). Zentral gesperrt =
   alle Geräte nutzen die zentrale Einstellung, das Zahnrad ist ausgeblendet.
   Läuft vor app.js; alle App-Funktionen werden erst beim Aufruf benutzt.
   ===================================================================== */
const HB = {
  KEY: 'streamtv.hero',
  DEF: {
    on: true, count: 8, interval: 8, source: 'mix', height: 'm',
    cats: '', genre: '', yearMin: 0,
    show: { logo: true, meta: true, genres: true, overview: true, buttons: true, dots: true, arrows: true },
    trailer: false, trailerCats: ''
  },
  SOURCES: [['mix', 'Mischung'], ['top', 'Top-Titel'], ['catalog', 'Zufällig'], ['fav', 'Favoriten']],
  HEIGHTS: [['s', 'Klein'], ['m', 'Mittel'], ['l', 'Groß']],
  COUNTS: [5, 8, 12],
  INTERVALS: [5, 8, 12, 20],
  SHOW: [['logo', 'Logo'], ['meta', 'Jahr & Bewertung'], ['genres', 'Genres'], ['overview', 'Beschreibung'], ['buttons', 'Buttons'], ['dots', 'Punkte'], ['arrows', 'Pfeile']],
  // TMDB-Genre-IDs (Film + Serie) → deutsche Namen, für Filter und Anzeige ohne Detailabruf
  GENRES: { 28: 'Action', 12: 'Abenteuer', 16: 'Animation', 35: 'Komödie', 80: 'Krimi', 99: 'Dokumentarfilm', 18: 'Drama', 10751: 'Familie', 14: 'Fantasy', 36: 'Historie',
    27: 'Horror', 10402: 'Musik', 9648: 'Mystery', 10749: 'Liebesfilm', 878: 'Science Fiction', 53: 'Thriller', 10752: 'Kriegsfilm', 37: 'Western',
    10759: 'Action & Adventure', 10762: 'Kids', 10763: 'News', 10764: 'Reality', 10765: 'Sci-Fi & Fantasy', 10766: 'Soap', 10767: 'Talk', 10768: 'War & Politics' },
  seed: Math.floor(Math.random() * 1e9),   // eine zufällige Reihenfolge pro App-Start (nicht bei jedem Neuaufbau neu mischen)
  hover: false, cfgOpen: false, trailerT: null,

  local() { try { return JSON.parse(localStorage.getItem(this.KEY) || '{}') || {}; } catch (e) { return {}; } },
  central() { return (typeof state !== 'undefined' && state.settings && state.settings.hero) || null; },
  locked() { const c = this.central(); return !!(c && c.locked); },
  /** Wirksame Einstellung: gesperrt → zentral; sonst Standard ← zentral ← dieses Gerät. */
  cfg() {
    const c = this.central() || {}, l = this.locked() ? {} : this.local();
    return { ...this.DEF, ...c, ...l, show: { ...this.DEF.show, ...(c.show || {}), ...(l.show || {}) } };
  },
  setLocal(patch) {
    if (this.locked()) return;
    const l = this.local();
    if (patch.show) patch = { ...patch, show: { ...(l.show || {}), ...patch.show } };
    try { localStorage.setItem(this.KEY, JSON.stringify({ ...l, ...patch })); } catch (e) {}
  },
  saveCentral(lock) {
    const { locked, ...c } = this.cfg();
    state.settings.hero = { ...c, locked: !!lock };
    persist();
  },
  unlock() { if (state.settings.hero) { state.settings.hero = { ...state.settings.hero, locked: false }; persist(); } },
  resetLocal() { try { localStorage.removeItem(this.KEY); } catch (e) {} },

  /* ---------- Inhalte ---------- */
  hash(s) { let h = this.seed >>> 0; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 2654435761) >>> 0; return h; },
  shuffle(list, keyOf) { return list.map(x => [this.hash(keyOf(x)), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]); },
  terms(s) { return String(s || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean); },
  genreNames(p) { return (p.g || []).map(id => this.GENRES[id]).filter(Boolean); },
  fromPick(p, reason) {
    const k = p.type + ':' + p.id;
    return { key: 'tm:' + k, tm: k, type: p.type, title: p.title, year: p.year, vote: p.vote, overview: p.overview, genres: this.genreNames(p),
      bd: p.backdrop ? `${TM.IMG}w1280${p.backdrop}` : '', poster: p.poster ? `${TM.IMG}w500${p.poster}` : '', reason: reason || null, rank: p.rank || 0 };
  },
  fromCatalog(kind, i) {
    const x = CAT[kind].items[i], it = x.it;
    return { key: 'cat:' + kind + ':' + it.sid, cat: { kind, i }, type: kind === 'vod' ? 'movie' : 'tv', title: cleanName(it.name).replace(/\s*[([](19|20)\d{2}[)\]]\s*$/, '').trim() || cleanName(it.name), year: it.year || '', vote: 0, overview: '',
      genres: [], group: it.cat || '', bd: '', poster: it.cover || '', tmdbId: it.tmdb || 0, raw: it.name };
  },
  fromChannel(c) {
    const n = EPG.now(c.id), cur = n && n.cur;
    return { key: 'ch:' + c.id, ch: c.id, type: 'live', title: c.name, year: '', vote: 0, overview: cur ? cur.t : '', genres: [], group: c.group || '', bd: '', poster: '', logo: c.logo || '' };
  },
  matches(s, f) {
    if (f.yearMin && s.year && Number(s.year) < f.yearMin) return false;
    const g = this.terms(f.genre);
    if (g.length) { const hay = (s.genres.join(' ') + ' ' + (s.group || '')).toLowerCase(); if (!g.some(t => hay.includes(t))) return false; }
    const c = this.terms(f.cats);
    if (c.length && s.cat) { const hay = String(s.group || '').toLowerCase(); if (!c.some(t => hay.includes(t))) return false; }
    return true;
  },
  topSlides(f) {
    const tv = (availList('top', 'tv') || []).filter(p => p.backdrop), mv = (availList('mTop', 'movie') || []).filter(p => p.backdrop), out = [];
    for (let i = 0; i < Math.max(tv.length, mv.length); i++) {
      if (tv[i]) out.push(this.fromPick({ ...tv[i], rank: i + 1 }));
      if (mv[i]) out.push(this.fromPick({ ...mv[i], rank: i + 1 }));
    }
    return out.filter(s => this.matches(s, f));
  },
  catalogSlides(f, n) {
    const out = [];
    for (const kind of ['series', 'vod']) {
      const S = CAT[kind];
      if (S.status !== 'ready' || !S.items) continue;
      const hide = new Set(state.settings[S.hide] || []), cats = this.terms(f.cats);
      // Erst grob filtern (Kategorie/Jahr/Cover), dann nur die benötigte Menge mischen – auch bei 20.000+ Titeln flott
      const idx = [];
      for (let i = 0; i < S.items.length; i++) {
        const it = S.items[i].it;
        if (!it.cover || hide.has(it.cat)) continue;
        if (cats.length && !cats.some(t => String(it.cat || '').toLowerCase().includes(t))) continue;
        if (f.yearMin && it.year && Number(it.year) < f.yearMin) continue;
        idx.push(i);
      }
      const pick = this.shuffle(idx, i => kind + S.items[i].it.sid).slice(0, n * 3);
      for (const i of pick) { const s = this.fromCatalog(kind, i); if (this.matches(s, f)) out.push(s); }
    }
    return this.shuffle(out, s => s.key).slice(0, n);
  },
  favSlides(f) {
    const wl = (typeof wlPicks === 'function' ? wlPicks() : []).filter(p => p.backdrop).map(p => this.fromPick(p, p.reason));
    const favSet = new Set(state.favs || []);
    const ch = (state.channels || []).filter(c => favSet.has(c.id) && c.logo).map(c => this.fromChannel(c));
    const out = [];
    for (let i = 0; i < Math.max(wl.length, ch.length); i++) { if (wl[i]) out.push(wl[i]); if (ch[i]) out.push(ch[i]); }
    return out.filter(s => this.matches(s, f));
  },
  build() {
    const f = this.cfg(), n = Math.max(1, Math.min(20, Number(f.count) || 8));
    if (!f.on) return [];
    let list;
    if (f.source === 'top') list = this.topSlides(f);
    else if (f.source === 'catalog') list = this.catalogSlides(f, n);
    else if (f.source === 'fav') list = this.favSlides(f);
    else {   // Mischung: abwechselnd Top-Titel und zufällig aus dem Katalog, doppelte raus
      const a = this.topSlides(f), b = this.catalogSlides(f, n), seen = new Set();
      list = [];
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        for (const s of [a[i], b[i]]) {
          if (!s) continue;
          const k = s.tmdbId ? s.type + ':' + s.tmdbId : s.tm || s.key;
          if (!seen.has(k)) { seen.add(k); list.push(s); }
        }
      }
    }
    return list.slice(0, n);
  },

  /** Katalog-Titel nachträglich mit TMDB anreichern (Hintergrund, Logo, Beschreibung, Bewertung, Genres). */
  async enrich(s) {
    if (s.enriched) return;
    s.enriched = true;   // auch ohne Erfolg nur einmal versuchen (sonst Endlosschleife über refresh)
    if (s.ch || !TM.key()) return;
    try {
      let key = s.tm || (s.tmdbId ? s.type + ':' + s.tmdbId : null);
      if (!key && s.cat) key = await guessTmdb(s.raw, s.type === 'movie');
      if (!key) return;
      const [type, id] = key.split(':');
      const d = await TM.details(type, Number(id));
      s.tm = key;
      if (d.backdrop_path) s.bd = `${TM.IMG}w1280${d.backdrop_path}`;
      s.overview = s.overview || d.overview || '';
      s.vote = s.vote || Number(d.vote_average) || 0;
      s.year = s.year || String(d.first_air_date || d.release_date || '').slice(0, 4);
      const g = TM.genres(d);
      if (g.length) s.genres = g;
      const logo = TM.pickLogo(d);
      if (logo) s.logoTm = `${TM.IMG}w500${logo}`;
    } catch (e) {}
  },

  /* ---------- Trailer (nur Web, nur in gewählten Kategorien) ---------- */
  trailerWanted(s) {
    const f = this.cfg();
    if (!f.trailer || !document.documentElement.classList.contains('web') || !s.tm || matchMedia('(max-width:700px)').matches) return false;
    const t = this.terms(f.trailerCats);
    if (!t.length) return true;
    const hay = (s.genres.join(' ') + ' ' + (s.group || '')).toLowerCase();
    return t.some(x => hay.includes(x));
  },
  async trailer(s) {
    clearTimeout(this.trailerT);
    const box = $('#heroVid');
    if (box) { box.innerHTML = ''; box.classList.remove('show'); }
    if (!box || !this.trailerWanted(s)) return;
    const [type, id] = s.tm.split(':');
    let key = s.yt;
    if (key === undefined) {
      try {
        const j = await TM.get(`/${type}/${id}/videos`, { include_video_language: 'de,en,null' });
        const v = (j.results || []).filter(x => x.site === 'YouTube' && /Trailer|Teaser/.test(x.type));
        key = s.yt = (v.find(x => x.iso_639_1 === 'de') || v[0] || {}).key || null;
      } catch (e) { key = s.yt = null; }
    }
    if (!key || heroItems[heroIdx] !== s) return;
    // erst nach kurzer Pause starten, damit beim schnellen Blättern nichts lädt
    this.trailerT = setTimeout(() => {
      if (heroItems[heroIdx] !== s) return;
      box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1&mute=1&controls=0&loop=1&playlist=${encodeURIComponent(key)}&modestbranding=1&playsinline=1&rel=0" allow="autoplay; encrypted-media" tabindex="-1" title="Trailer"></iframe>`;
      requestAnimationFrame(() => box.classList.add('show'));
    }, 2500);
  }
};

/* ================= Billboard-Steuerung (ersetzt die alte Top-10-Leiste) ================= */
let heroItems = [], heroIdx = 0, heroTimer = null, heroFlipAt = 0;
function setupHero() {
  const prev = heroItems[heroIdx] && heroItems[heroIdx].key;
  heroItems = HB.build();
  const keep = heroItems.findIndex(s => s.key === prev);
  heroIdx = keep >= 0 ? keep : 0;
  applyHeroLayout();
  renderHero();
  heroRestart();
}
function heroRestart() {
  clearInterval(heroTimer);
  const f = HB.cfg();
  if (heroItems.length > 1) heroTimer = setInterval(() => {
    if (state.view !== 'home' || playerOpen || sheetOpen || HB.hover || HB.cfgOpen || document.hidden || $('#hero').contains(document.activeElement)) return;
    heroIdx = (heroIdx + 1) % heroItems.length;
    renderHero();
  }, Math.max(3, Number(f.interval) || 8) * 1000);
}
function applyHeroLayout() {
  const f = HB.cfg(), h = $('#hero');
  h.dataset.h = f.height;
  h.classList.toggle('off', !f.on);
  for (const [k] of HB.SHOW) h.classList.toggle('no-' + k, !f.show[k]);
}
/** Billboard per Fernbedienung/Pfeil/Wischen weiterblättern.
    Fernbedienung: Die Buttons aller Titel wirken wie eine lange Reihe – ▶ am letzten Button landet auf dem ersten
    des nächsten Titels, ◀ am ersten auf dem letzten des vorigen (einmal ◀ macht ein ▶ genau rückgängig). */
function heroFlip(step, from) {
  if (heroItems.length < 2) return;
  heroFlipAt = Date.now();
  const kbd = from && from.closest && from.closest('#heroContent');
  heroIdx = (heroIdx + step + heroItems.length) % heroItems.length;
  renderHero();
  heroRestart();
  if (!kbd) return;
  const btns = $$('#heroContent .focusable'), b = step > 0 ? btns[0] : btns[btns.length - 1];
  if (b) b.focus({ preventScroll: true });
}
function heroGo(i) { if (i === heroIdx || !heroItems[i]) return; heroIdx = i; renderHero(); heroRestart(); }
function renderHero() {
  const box = $('#heroContent');
  HB.trailer({ tm: null, genres: [] });
  if (heroItems.length) {
    const s = heroItems[heroIdx];
    const f = HB.cfg();
    $('#hero').classList.toggle('poster-mode', !s.bd);
    heroBackdrop(s.bd || s.poster || '');
    $('#heroPoster').innerHTML = !s.bd && (s.poster || s.logo) ? `<img src="${esc(s.poster || s.logo)}" alt="" decoding="async" class="${s.ch ? 'chlogo' : ''}">` : '';
    const logo = s.logoTm || (s.tm && TM.details_[s.tm] && TM.pickLogo(TM.details_[s.tm]) ? `${TM.IMG}w500${TM.pickLogo(TM.details_[s.tm])}` : '');
    const genres = s.genres.length ? s.genres : s.tm && TM.details_[s.tm] ? TM.genres(TM.details_[s.tm]) : [];
    const eyebrow = s.rank ? `<span class="t10">TOP<b>10</b></span>Platz ${s.rank} der ${s.type === 'movie' ? 'Filme' : 'Serien'} diese Woche`
      : s.ch ? 'Lieblingssender' : s.reason ? esc(s.reason) : s.cat ? `${s.type === 'movie' ? 'Film' : 'Serie'} bei deinem Anbieter` : '';
    // Metadaten als kleine Glas-Pillen: Art · Jahr · Laufzeit/Staffeln · Bewertung
    const dt = s.tm && TM.details_[s.tm], ico = n => typeof ICO !== 'undefined' ? ICO.x(n) : '';
    const len = !dt ? null : dt.number_of_seasons ? `${dt.number_of_seasons} Staffel${dt.number_of_seasons > 1 ? 'n' : ''}`
      : dt.runtime ? `${ico('clock')}${Math.floor(dt.runtime / 60) ? Math.floor(dt.runtime / 60) + ' Std. ' : ''}${dt.runtime % 60} Min.` : null;
    const meta = [s.type === 'tv' ? 'Serie' : s.type === 'movie' ? 'Film' : '<b class="hb-live">LIVE</b>', s.year || null, len,
      s.vote > 0 ? `<span class="hb-star">${ico('starOn')}</span>${s.vote.toFixed(1).replace('.', ',')}` : null]
      .filter(Boolean).map(x => `<span>${/[<]/.test(String(x)) ? x : esc(x)}</span>`).join('');
    // Katalog-Titel immer über den Anbieter-Katalog öffnen (auch wenn TMDB-Infos nachgeladen wurden)
    const playAttr = s.cat ? `data-hplay-cat="${s.cat.kind}:${s.cat.i}"` : s.tm ? `data-hplay="${s.tm}"` : `data-card="${esc(s.ch)}"`;
    const moreAttr = s.cat ? `data-ser="${s.cat.kind}:${s.cat.i}"` : s.tm ? `data-show="${s.tm}"` : '';
    box.innerHTML = `${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ''}
      ${logo && f.show.logo ? `<img class="hero-logo" src="${esc(logo)}" alt="${esc(s.title)}">` : `<h1>${esc(s.title)}</h1>`}
      <div class="meta hb-meta">${meta}</div>
      ${genres.length ? `<div class="hb-genres">${genres.slice(0, 3).map(g => `<span>${esc(g)}</span>`).join('')}</div>` : ''}
      ${s.overview ? `<p class="ov">${esc(s.overview)}</p>` : ''}
      <div class="btn-row hb-btns"><button class="btn primary focusable" ${playAttr} data-hplay-btn="1">${ico('play')}${s.ch ? 'Einschalten' : 'Jetzt ansehen'}</button>
      ${moreAttr ? `<button class="btn round focusable" ${moreAttr} data-hmore="1" aria-label="Mehr Infos" title="Mehr Infos">${ico('info')}</button>` : ''}</div>`;
    $('#heroDots').innerHTML = heroItems.map((_, i) => `<button type="button" tabindex="-1" class="${i === heroIdx ? 'on' : ''}" data-hdot="${i}" aria-label="Titel ${i + 1} von ${heroItems.length}"></button>`).join('');
    heroEnter(s.key);
    // Fehlende Infos nachladen (aktueller und nächster Titel), dann still neu zeichnen
    const refresh = () => {
      if (heroItems[heroIdx] !== s) return;
      const a = document.activeElement, w = a && a.closest && a.closest('#heroContent') ? (a.dataset.hmore ? 'hmore' : 'hplay-btn') : null;
      heroAnimKey = s.key;   // keine erneute Einblend-Animation
      renderHero();
      if (w) { const b = $(`#heroContent [data-${w}]`); if (b) b.focus({ preventScroll: true }); }
    };
    if (!s.enriched && !s.ch) { const sig = () => [s.bd, s.logoTm, s.overview, s.vote, s.genres.join()].join('|'), was = sig(); HB.enrich(s).then(() => { if (sig() !== was) refresh(); }); }
    else if (s.tm && !TM.details_[s.tm] && TM.key()) { const [t, id] = s.tm.split(':'); TM.details(t, Number(id)).then(refresh).catch(() => {}); }
    const nx = heroItems[(heroIdx + 1) % heroItems.length];
    if (nx && nx !== s && !nx.enriched) HB.enrich(nx).then(() => { if (nx.bd) { const im = new Image(); im.src = nx.bd; } });
    HB.trailer(s);
    return;
  }
  $('#hero').classList.remove('poster-mode');
  $('#heroPoster').innerHTML = '';
  heroBackdrop('');
  $('#heroDots').innerHTML = '';
  // Noch nichts da: ruhiger Platzhalter bzw. Hinweis zum Einrichten
  const f = HB.cfg();
  const ready = TM.key() && (state.sources.length || !XS.accounts().length);
  box.innerHTML = !f.on ? '' : ready
    ? `<div class="eyebrow">Für dich</div><h1 class="hero-wait">Lade Titel …</h1>`
    : `<div class="eyebrow">Willkommen</div><h1>StreamTV</h1><p class="ov">${TM.key() ? 'Füge unter „Einstellungen“ eine M3U-Playlist oder einen Xtream-Zugang hinzu.' : 'Melde dich unter „Einstellungen“ mit deinem Watchlist-Konto an oder hinterlege einen TMDB-Schlüssel, um die Top-Serien und -Filme zu sehen.'}</p>
       <div class="btn-row"><button class="btn primary focusable" data-view="settings">Einrichten</button></div>`;
  heroEnter(ready ? 'wait' : 'setup');
}

/* ---------- Einstellungen per Zahnrad ---------- */
function heroCfgHTML() {
  const f = HB.cfg(), lk = HB.locked(), c = HB.central();
  const seg = (name, opts, cur) => `<div class="seg hb-seg">${opts.map(([v, l]) => `<button class="focusable ${String(cur) === String(v) ? 'sel' : ''}" type="button" data-hcfg="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const row = (t, sub, ctl) => `<div class="row-item"><div class="meta"><b>${t}</b>${sub ? `<small>${sub}</small>` : ''}</div>${ctl}</div>`;
  const field = (name, val, ph) => `<input class="field hb-field" data-hcfg-in="${name}" value="${esc(val)}" placeholder="${esc(ph)}" spellcheck="false" autocomplete="off">`;
  return `<div class="hb-cfg-head"><b>Startseiten-Leiste</b><small>${c ? 'Zentrale Einstellung aus deinem Konto' + (Object.keys(HB.local()).length ? ', auf diesem Gerät angepasst' : '') : 'Gilt nur für dieses Gerät'}</small></div>
    <div class="group">
      <button class="switch focusable ${f.on ? 'on' : ''}" type="button" data-hcfg="on" data-v="${f.on ? 0 : 1}"><span class="lbl"><b>Leiste anzeigen</b><small>Große Titel-Leiste oben auf der Startseite</small></span><span class="knob"></span></button>
      ${row('Quelle', 'Woher die Titel kommen', seg('source', HB.SOURCES, f.source))}
      ${row('Anzahl', null, seg('count', HB.COUNTS.map(n => [n, n]), f.count))}
      ${row('Wechsel alle', 'Pausiert bei Maus über der Leiste oder Fokus darauf', seg('interval', HB.INTERVALS.map(n => [n, n + ' s']), f.interval))}
      ${row('Höhe', null, seg('height', HB.HEIGHTS, f.height))}
      ${row('Sichtbar', null, `<div class="theme-dots">${HB.SHOW.map(([k, l]) => `<button class="focusable ${f.show[k] ? 'sel' : ''}" type="button" data-hcfg-show="${k}">${l}</button>`).join('')}</div>`)}
      ${row('Kategorien', 'Nur Katalog-Titel aus diesen Gruppen, kommagetrennt (z. B. „DE, Action“)', field('cats', f.cats, 'alle'))}
      ${row('Genre', 'z. B. „Komödie, Krimi“', field('genre', f.genre, 'alle'))}
      ${row('Ab Jahr', null, field('yearMin', f.yearMin || '', 'alle'))}
      <button class="switch focusable ${f.trailer ? 'on' : ''}" type="button" data-hcfg="trailer" data-v="${f.trailer ? 0 : 1}"><span class="lbl"><b>Trailer abspielen</b><small>Nur im Browser (nicht auf dem TV/Handy), stumm; sonst Standbild</small></span><span class="knob"></span></button>
      ${f.trailer ? row('Trailer nur bei', 'Genres/Kategorien, kommagetrennt – leer = immer', field('trailerCats', f.trailerCats, 'alle')) : ''}
    </div>
    <div class="btn-row hb-cfg-acts">
      <button class="btn small focusable" type="button" data-hcfg-act="central">Für alle Geräte übernehmen</button>
      <button class="btn small focusable" type="button" data-hcfg-act="lock">${lk ? 'Gesperrt' : 'Für alle übernehmen & sperren'}</button>
      <button class="btn small focusable" type="button" data-hcfg-act="reset">Zurücksetzen</button>
      <button class="btn primary small focusable" type="button" data-hcfg-act="close">Fertig</button>
    </div>`;
}
function openHeroCfg() {
  if (HB.locked()) { toast('Die Startseiten-Leiste ist gesperrt (Einstellungen → Darstellung)'); return; }
  if (state.view !== 'home') show('home');
  HB.cfgOpen = true;
  const p = $('#heroCfg');
  p.innerHTML = heroCfgHTML();
  p.classList.remove('hidden');
  if (!overlays.includes('herocfg')) pushOverlay('herocfg');
  const first = p.querySelector('.focusable');
  if (first) first.focus({ preventScroll: true });
  p.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function closeHeroCfg(fromPop, quiet) {
  if (!HB.cfgOpen) return;
  HB.cfgOpen = false;
  $('#heroCfg').classList.add('hidden');
  if (!fromPop) popOverlay('herocfg');
  if (quiet) return;
  // zurück zu Einstellungen → Startseiten-Leiste (dort wird sie geöffnet)
  show('settings');
  const b = $('#heroSetOpen');
  if (b && !b.classList.contains('hidden')) { b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'center' }); }
}
function heroCfgChanged(focusSel) {
  setupHero();
  if (!HB.cfgOpen) return;
  $('#heroCfg').innerHTML = heroCfgHTML();
  const b = focusSel && $('#heroCfg ' + focusSel);
  if (b) b.focus({ preventScroll: true });
}
function heroCfgClick(t) {
  const b = t.closest('[data-hcfg]');
  if (b) {
    const k = b.dataset.hcfg, v = b.dataset.v;
    HB.setLocal({ [k]: ['on', 'trailer'].includes(k) ? v === '1' : ['count', 'interval'].includes(k) ? Number(v) : v });
    heroCfgChanged(`[data-hcfg="${k}"]${['on', 'trailer'].includes(k) ? '' : `[data-v="${CSS.escape(v)}"]`}`);
    return true;
  }
  const sh = t.closest('[data-hcfg-show]');
  if (sh) { const k = sh.dataset.hcfgShow; HB.setLocal({ show: { [k]: !HB.cfg().show[k] } }); heroCfgChanged(`[data-hcfg-show="${k}"]`); return true; }
  const a = t.closest('[data-hcfg-act]');
  if (a) {
    const k = a.dataset.hcfgAct;
    if (k === 'close') closeHeroCfg();
    else if (k === 'central') { HB.saveCentral(false); HB.resetLocal(); toast('Gilt jetzt für alle Geräte'); heroCfgChanged('[data-hcfg-act="central"]'); }
    else if (k === 'lock') { HB.saveCentral(true); HB.resetLocal(); toast('Gesperrt – gilt für alle Geräte'); closeHeroCfg(); setupHero(); renderSettings(); }
    else if (k === 'reset') { HB.resetLocal(); toast('Auf die zentrale bzw. Standard-Einstellung zurückgesetzt'); heroCfgChanged('[data-hcfg-act="reset"]'); }
    return true;
  }
  return false;
}

/* ---------- Maus, Wischen, Eingabefelder ---------- */
(() => {
  const h = document.getElementById('hero');
  h.addEventListener('mouseenter', () => { HB.hover = true; });
  h.addEventListener('mouseleave', () => { HB.hover = false; });
  let x0 = null, y0 = 0, t0 = 0;
  h.addEventListener('touchstart', e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; t0 = Date.now(); HB.hover = true; }, { passive: true });
  h.addEventListener('touchend', e => {
    HB.hover = false;
    if (x0 == null) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4 && Date.now() - t0 < 800) heroFlip(dx < 0 ? 1 : -1);
  }, { passive: true });
  document.getElementById('heroCfg').addEventListener('change', e => {
    const k = e.target.dataset && e.target.dataset.hcfgIn;
    if (!k) return;
    const v = e.target.value.trim();
    HB.setLocal({ [k]: k === 'yearMin' ? (Number(v) > 1900 ? Number(v) : 0) : v });
    setupHero();
  });
})();
