/* StreamTV – Entdecken: mehr Abwechslung in den Empfehlungen.
   - Rotation: Reihen werden pro Tag UND pro App-Start neu gemischt (gute Treffer öfter vorne).
   - Abnutzung: Titel, die an mehreren Tagen vorne standen und nie geöffnet wurden, rutschen nach hinten
     (nach 3 Wochen ohne Anzeige wieder frisch).
   - Ausblenden: im Player Gesehenes, eigene Sterne, Watchlist und „Kein Interesse“.
   - Saat für „Für dich“: Watchlist + was im Player geschaut wurde + eigene Sterne.
   - „Neu bei deinem Anbieter“ aus dem Xtream-Katalog (added / last_modified).
   Alles lokal (localStorage), keine zusätzlichen Server. */
const DISC = {
  STORE: 'streamtv.disc',
  MAX: 3000,          // so viele Titel merken (älteste fliegen raus)
  FRESH: 21,          // Tage ohne Anzeige → Zähler vergessen
  VISIBLE: 6,         // so viele Karten pro Reihe gelten als „gesehen“
  sess: Math.floor(Math.random() * 1e9),   // neue Mischung bei jedem App-Start
  d: null, base: null, dirty: false,

  day() { return TM.day(); },
  all() {
    if (!this.d) {
      try { this.d = JSON.parse(localStorage.getItem(this.STORE) || '{}') || {}; } catch (e) { this.d = {}; }
      // Abnutzung für diese Sitzung einfrieren → Reihen springen nicht, während man scrollt
      this.base = {};
      for (const k in this.d) this.base[k] = this.d[k].slice();
    }
    return this.d;
  },
  save() {
    clearTimeout(this.t);
    this.t = setTimeout(() => {
      const d = this.all(), keys = Object.keys(d), today = this.day();
      for (const k of keys) if (today - d[k][1] > this.FRESH) delete d[k];
      const left = Object.keys(d);
      if (left.length > this.MAX) left.sort((a, b) => d[a][1] - d[b][1]).slice(0, left.length - this.MAX).forEach(k => delete d[k]);
      try { localStorage.setItem(this.STORE, JSON.stringify(d)); } catch (e) {}
    }, 1500);
  },
  /** Faktor 0…1: an wie vielen Tagen stand der Titel schon vorne, ohne dass er geöffnet wurde? */
  fatigue(k) {
    this.all();
    const e = this.base[k];
    if (!e || e[2] || this.day() - e[1] > this.FRESH) return 1;
    return e[0] <= 2 ? 1 : Math.max(0.04, Math.pow(0.5, e[0] - 2));
  },
  /** Vorne angezeigte Karten der Empfehlungsreihen zählen (einmal pro Tag und Titel). */
  mark(root) {
    if (!root) return;
    const d = this.all(), today = this.day();
    let n = 0;
    for (const row of root.querySelectorAll('section[data-rec] .rail')) {
      const tiles = row.querySelectorAll('[data-show]');
      for (let i = 0; i < tiles.length && i < this.VISIBLE; i++) {
        const k = tiles[i].dataset.show, e = d[k];
        if (e && e[1] === today) continue;
        d[k] = e && today - e[1] <= this.FRESH ? [e[0] + 1, today, e[2] || 0] : [1, today, 0];
        n++;
      }
    }
    if (n) this.save();
  },
  /** Titel geöffnet → zählt als Interesse, keine Abnutzung mehr. */
  open(k) {
    const d = this.all();
    d[k] = [d[k] ? d[k][0] : 0, this.day(), 1];
    if (this.base[k]) this.base[k][2] = 1;
    this.save();
  },
  reset() { this.d = {}; this.base = {}; try { localStorage.removeItem(this.STORE); } catch (e) {} },
  count() { return Object.keys(this.all()).length; },

  /** Zufall, fest pro Tag + App-Start + Reihe. */
  rng(id) { return TM.rng(id + ':' + this.sess); },

  /** Gewichtete Zufallsauswahl (Efraimidis–Spirakis): vorne Stehendes und Unverbrauchtes kommt öfter dran. */
  order(t, list) {
    if (t.rank || list.length < 2) return list;
    const rnd = this.rng(t.id), n = list.length;
    // „Für dich“/„Weil du …“: Rang zählt stark; Genre & Co. sind schon täglich gemischt → fast gleichgewichtet
    const slope = /forYou|because|Because/i.test(t.id) ? 0.85 : t.id === 'new' || t.id === 'mNew' ? 0.6 : 0.2;
    return list.map((p, i) => {
      const w = Math.max(0.02, (1 - slope * i / n) * this.fatigue(p.type + ':' + p.id));
      return [Math.pow(rnd() || 1e-9, 1 / w), p];
    }).sort((a, b) => b[0] - a[0]).map(x => x[1]);
  },

  /** TMDB-Schlüssel („tv:123“) eines Player-Eintrags – notfalls über den Katalog des Anbieters. */
  tmdbMap: {},
  tmdbOf(m) {
    if (m.tmdb) return m.tmdb;
    const kind = m.movie ? 'vod' : 'series', S = typeof CAT !== 'undefined' && CAT[kind];
    if (!S || !S.items) return '';
    let c = this.tmdbMap[kind];
    if (!c || c.items !== S.items) {
      const map = new Map();
      for (const x of S.items) if (x.it.tmdb) map.set(x.acc.key + '|' + x.it.sid, x.it.tmdb);
      c = this.tmdbMap[kind] = { items: S.items, map };
    }
    const id = c.map.get(m.acc + '|' + String(m.sid).replace(/^m/, ''));
    return id ? (m.movie ? 'movie:' : 'tv:') + id : '';
  },

  /* ---------- Was schon bekannt ist (nicht mehr vorschlagen) ---------- */
  known_: null, knownAt: 0,
  known() {
    if (this.known_ && Date.now() - this.knownAt < 5000) return this.known_;
    const s = new Set();
    try {
      const v = VP.all();
      for (const id in v) { const m = v[id].m, k = m && this.tmdbOf(m); if (k) s.add(k); }
    } catch (e) {}
    for (const k in (state.settings.myStars || {})) s.add(k);
    for (const k of state.settings.wlHide || []) s.add(k);
    if (WL.connected) for (const k of WL.keys()) s.add(k);
    this.knownAt = Date.now();
    return (this.known_ = s);
  },
  hide(k) {
    this.seeds_ = null;
    const h = new Set(state.settings.wlHide || []);
    h.add(k);
    state.settings.wlHide = [...h];
    this.known_ = null;
    persist();
  },
  unhideAll() { state.settings.wlHide = []; this.known_ = null; persist(); },

  /** Saat für „Für dich“: Watchlist + Player-Verlauf + eigene Sterne (gleiche Form wie WL.seeds()). */
  seeds() {
    if (this.seeds_ && Date.now() - this.seedsAt < 3000) return this.seeds_;
    this.seedsAt = Date.now();
    return (this.seeds_ = this.seeds__());
  },
  seeds__() {
    const out = new Map();
    const add = (type, id, title, weight, updated) => {
      if (!(id > 0) || (type !== 'tv' && type !== 'movie') || !weight) return;
      const k = type + ':' + id, e = out.get(k);
      if (!e) out.set(k, { type, id: Number(id), title: title || '', weight, updated: updated || '' });
      else { if (Math.abs(weight) > Math.abs(e.weight)) e.weight = weight; if (!e.title) e.title = title || ''; if (updated > e.updated) e.updated = updated; }
    };
    if (WL.connected) for (const s of WL.seeds()) add(s.type, s.id, s.title, s.weight, s.updated);
    // Player: pro Titel zählen, wie viele Folgen geschaut wurden
    try {
      const v = VP.all(), per = new Map();
      for (const id in v) {
        const e = v[id], m = e.m;
        const k = m && this.tmdbOf(m);
        if (!k) continue;
        const x = per.get(k) || { m, n: 0, done: 0, at: 0 };
        x.n++; if (VP.done(id)) x.done++;
        x.at = Math.max(x.at, e.at || 0);
        per.set(k, x);
      }
      for (const [k, x] of per) {
        const [type, id] = k.split(':'), movie = type === 'movie';
        const w = movie ? (x.done ? 0.8 : 0.35) : x.n >= 4 ? 1 : x.n >= 2 ? 0.75 : 0.45;
        add(type, Number(id), cleanName(x.m.show || ''), w, new Date(x.at).toISOString());
      }
    } catch (e) {}
    // Eigene Sterne: 5 → stark, 1 → „nicht so was“
    const st = state.settings.myStars || {};
    for (const k in st) {
      const [type, id] = k.split(':'), p = TM.find(k);
      add(type, Number(id), p ? p.title : '', (Number(st[k]) - 3) / 2 * 1.2, '');
    }
    return [...out.values()].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight) || (b.updated > a.updated ? 1 : -1)).slice(0, 20);
  },
  /** „Weil du X gesehen hast“: jeden Tag/App-Start ein anderer Lieblingstitel. */
  seedFor(type) {
    const pos = this.seeds().filter(s => s.type === type && s.weight >= 0.6 && s.title);
    if (!pos.length) return null;
    const top = pos.slice(0, 8), rnd = this.rng('seed-' + type);
    // stärkere Titel etwas öfter
    const keyed = top.map(s => [Math.pow(rnd() || 1e-9, 1 / s.weight), s]).sort((a, b) => b[0] - a[0]);
    return keyed[0][1];
  },
  /** Heutige Genre-Reihe: bevorzugt Genres, die in „Für dich“ oft vorkommen. */
  genreOfDay(type, tabs) {
    const own = tabs.filter(t => t.genre && t.type === type);
    if (!own.length) return null;
    const cnt = {};
    for (const p of TM.list(type === 'movie' ? 'mForYou' : 'forYou').slice(0, 60)) for (const g of p.g || []) cnt[g] = (cnt[g] || 0) + 1;
    const rnd = this.rng('genre-' + type);
    return own.map(t => {
      const gid = String(t.genre.with_genres || '').split(',')[0];
      const w = 1 + (cnt[gid] || 0) / 4;
      return [Math.pow(rnd() || 1e-9, 1 / w), t];
    }).sort((a, b) => b[0] - a[0])[0][1];
  },

  /* ---------- „Neu bei deinem Anbieter“ (Xtream: added / last_modified) ---------- */
  newCache: {},
  newest(kind) {
    const S = CAT[kind];
    if (!S || S.status !== 'ready' || !S.items) return [];
    const c = this.newCache[kind];
    let idx;
    if (c && c.items === S.items) idx = c.idx;
    else {
      // nur die letzten 90 Tage; Anbieter ohne Datum → keine Reihe
      const min = Date.now() / 1000 - 90 * 864e2, cand = [];
      for (let i = 0; i < S.items.length; i++) { const a = S.items[i].it.add; if (a > min) cand.push(i); }
      cand.sort((a, b) => S.items[b].it.add - S.items[a].it.add);
      // gleiche Namen (mehrere Zugänge/Sprachen) nur einmal
      const seen = new Set();
      idx = [];
      for (const i of cand) {
        const n = S.items[i].it.n;
        if (seen.has(n)) continue;
        seen.add(n); idx.push(i);
        if (idx.length >= 80) break;
      }
      this.newCache[kind] = { items: S.items, idx };
    }
    const H = new Set(state.settings[S.hide] || []);
    const played = new Set();
    try { const v = VP.all(); for (const id in v) { const m = v[id].m; if (m) played.add(m.acc + '|' + String(m.sid).replace(/^m/, '')); } } catch (e) {}
    return idx.filter(i => { const x = S.items[i]; return !(H.size && H.has(x.it.cat)) && !played.has(x.acc.key + '|' + x.it.sid); });
  },
  newRowHTML(kind) {
    const idx = this.newest(kind);
    if (idx.length < 4) return '';
    const S = CAT[kind];
    const label = kind === 'vod' ? 'Neue Filme bei deinem Anbieter' : 'Neue Serien bei deinem Anbieter';
    return railHTML(label, idx.slice(0, RAIL_MAX).map(i => serTileHTML(kind, S.items[i], i)).join('')).replace('<section>', `<section data-new="${kind}">`);
  }
};
