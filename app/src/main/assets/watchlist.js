/* =====================================================================
   StreamTV – Reiter „Watchlist“
   Übernimmt die Funktionen der früheren Watchlist-Seite „Als Nächstes“:
   Liste nach Status (Am Schauen / Geplant / Gesehen / Abgebrochen),
   Status ändern, Bewertung (halbe Sterne), Notiz, Folgen abhaken,
   „Als Nächstes gucken“, „Kein Interesse“ für Vorschläge.
   Die Daten liegen wie bisher im Watchlist-Konto (Supabase, Tabelle items)
   – dieselben Einträge, die „Als Nächstes“ und der TV-Launcher nutzen.
   Nur lokal gespeicherte Dinge der alten Seite (ausgeblendete Vorschläge)
   werden beim ersten Start übernommen (gleiche Web-Adresse oventa-cmd.github.io).
   ===================================================================== */
const WL_STATUS = [
  { id: 'watching', label: 'Am Schauen', tag: 'Am Schauen' },
  { id: 'planned', label: 'Geplant', tag: 'Auf deiner Watchlist' },
  { id: 'done', label: 'Gesehen', tag: 'Gesehen' },
  { id: 'dropped', label: 'Abgebrochen', tag: 'Abgebrochen' }
];
const WLV = {
  st: null,          // gewählter Status-Filter (null = automatisch)
  type: '',          // '' | 'tv' | 'movie'
  season: {},        // key -> gewählte Staffel in der Detailansicht

  /* ---------------- Daten ---------------- */
  items() { return (WL.s.items || []).filter(o => o.media_type === 'tv' || o.media_type === 'movie'); },
  count(st) { return this.items().filter(o => o.status === st && (!this.type || o.media_type === this.type)).length; },
  curSt() {
    if (this.st) return this.st;
    return ['watching', 'planned', 'done', 'dropped'].find(s => this.count(s)) || 'planned';
  },
  list() {
    const st = this.curSt();
    const l = this.items().filter(o => o.status === st && (!this.type || o.media_type === this.type));
    // Geplant: eigene Reihenfolge (position); sonst zuletzt geändert zuerst
    return st === 'planned' ? l.sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
      : l.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  },
  /** Watchlist-Eintrag → Karte (wie TMDB-Vorschläge), damit Detailansicht und „Beim Anbieter ansehen“ funktionieren. */
  pick(o) {
    const meta = o.meta || {};
    return { type: o.media_type, id: o.tmdb_id, title: o.title || '', orig: '', backdrop: o.backdrop_path || null, poster: o.poster_path || null,
      overview: '', year: String(meta.year || ''), vote: 0, reason: '' };
  },
  sub(o) {
    const parts = [];
    if (o.media_type === 'tv') {
      const s = WL.epStats(o);
      if (o.status === 'watching' && s.next) parts.push(`Weiter: S${s.next[0]} · F${s.next[1]}`);
      else if (s.total && s.done) parts.push(`${s.done}/${s.total} Folgen`);
      else parts.push('Serie');
    } else parts.push(['Film', (o.meta && o.meta.year) || ''].filter(Boolean).join(' · '));
    if (o.rating) parts.push('★ ' + String(o.rating / 2).replace('.', ','));
    return parts.join(' · ');
  },
  tag(o) { const s = o && WL_STATUS.find(x => x.id === o.status); return s ? s.tag : ''; },

  /* ---------------- Reiter ---------------- */
  render() {
    const box = $('#wlBody');
    if (!box) return;
    keepFocus(() => { box.innerHTML = this.html(); });
    this.bindLogin();
  },
  html() {
    const head = `<div class="pad"><h1 class="large-title">Watchlist <small class="title-count">${WL.connected ? this.items().length : ''}</small></h1></div>`;
    if (!WL.connected) {
      return head + `<div class="pad"><div class="group wlv-login"><div class="row-item"><div class="meta"><b>Mit deinem Watchlist-Konto anmelden</b>
        <small>Dasselbe Konto wie bisher bei „Als Nächstes“ – deine Liste, Bewertungen, Notizen und gesehenen Folgen sind sofort da.</small></div></div>
        <div class="form-grid"><input class="focusable field" id="wlvMail" type="email" placeholder="E-Mail" autocomplete="username" />
        <input class="focusable field" id="wlvPass" type="password" placeholder="Passwort" autocomplete="current-password" /></div>
        <div class="form-actions"><button class="btn primary small focusable" id="wlvLogin" type="button">Anmelden</button></div></div></div>`;
    }
    const st = this.curSt();
    const chips = WL_STATUS.map(s => `<button class="chip focusable ${s.id === st ? 'active' : ''}" data-wls="${s.id}" type="button">${s.label} <small>${this.count(s.id)}</small></button>`).join('');
    const types = [['', 'Alle'], ['tv', 'Serien'], ['movie', 'Filme']].map(([t, n]) => `<button class="chip focusable ${this.type === t ? 'active' : ''}" data-wlt="${t}" type="button">${n}</button>`).join('');
    const list = this.list();
    const tiles = list.map(o => {
      const p = this.pick(o);
      p.reason = this.sub(o);
      return showTileHTML(p);
    }).join('');
    const empty = `<div class="pad"><p class="hint wlv-empty">${st === 'planned' ? 'Noch nichts geplant. Bei Serien und Filmen in der Detailansicht auf „+ Watchlist“ drücken.' : 'Hier ist gerade nichts.'}</p></div>`;
    return head + `<div class="chips wlv-chips">${chips}<span class="wlv-sep" aria-hidden="true"></span>${types}</div>`
      + (list.length ? `<div class="grid posters wlv-grid">${tiles}</div>` : empty);
  },
  bindLogin() {
    const b = $('#wlvLogin');
    if (!b) return;
    b.onclick = async () => {
      const mail = $('#wlvMail').value.trim(), pass = $('#wlvPass').value;
      if (!mail || !pass) { toast('E-Mail und Passwort eingeben'); return; }
      b.disabled = true; b.textContent = 'Anmelden …';
      try {
        await WL.login(mail, pass);
        SYNC.run(true); TM.clear(); loadDiscover(true);
        this.migrate();
        toast('Watchlist angemeldet');
        this.render(); renderSettings();
        const f = $('#wlBody .chip.active'); if (f) f.focus({ preventScroll: true });
      } catch (e) { toast(e.message); b.disabled = false; b.textContent = 'Anmelden'; }
    };
  },
  /** Klicks im Reiter (aus dem globalen Klick-Handler). true = erledigt. */
  click(t) {
    const s = t.closest('[data-wls]');
    if (s) { this.st = s.dataset.wls; this.render(); this.refocus(`[data-wls="${s.dataset.wls}"]`); return true; }
    const ty = t.closest('[data-wlt]');
    if (ty) { this.type = ty.dataset.wlt; this.render(); this.refocus(`[data-wlt="${ty.dataset.wlt}"]`); return true; }
    return false;
  },
  refocus(sel) { const el = $('#wlBody ' + sel); if (el) el.focus({ preventScroll: true }); },
  /** Nach Änderungen: Reiter, Startseiten-Reihe und offene Detailansicht auffrischen. */
  changed() {
    if (state.view === 'wl') this.render();
    renderRecsSoon();
  },

  /* ---------------- Detailansicht: Bearbeiten wie in „Als Nächstes“ ---------------- */
  panelHTML(p, d) {
    if (!WL.connected) return '';
    const o = WL.item(p.type, p.id);
    if (!o) {
      const hidden = this.hidden().has(p.type + ':' + p.id);
      return !hidden ? `<div class="wlp"><button class="btn small focusable ghost" id="wlpHide" type="button">Kein Interesse</button></div>` : '';
    }
    const key = p.type + ':' + p.id, r = Number(o.rating) || 0;
    const seg = WL_STATUS.map(s => `<button class="focusable ${o.status === s.id ? 'sel' : ''}" id="wlst-${s.id}" data-wlst="${s.id}" type="button" aria-pressed="${o.status === s.id}">${s.label}</button>`).join('');
    const stars = [1, 2, 3, 4, 5].map(i => `<button class="star focusable ${r >= i * 2 ? 'full' : r === i * 2 - 1 ? 'half' : ''}" id="wlstar-${i}" data-wlstar="${i}" type="button" aria-label="${i} ${i === 1 ? 'Stern' : 'Sterne'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"/></svg></button>`).join('');
    let eps = '';
    if (p.type === 'tv') {
      const meta = o.meta || {}, seasons = meta.seasons || [], a = Array.isArray(meta.aired) ? meta.aired : null;
      if (seasons.length) {
        const st = WL.epStats(o);
        let cur = this.season[key];
        if (!seasons.some(x => x[0] === cur)) cur = (st.next || seasons[0])[0];
        this.season[key] = cur;
        const sc = (seasons.find(x => x[0] === cur) || [cur, 0])[1];
        const aired = !a ? sc : cur < a[0] ? sc : cur === a[0] ? Math.min(sc, a[1]) : 0;
        const seen = new Set((o.progress && o.progress[String(cur)]) || []);
        const nSeen = [...seen].filter(e => e <= aired).length;
        eps = `<div class="wlp-row wlp-eps"><span class="wlp-l">Folgen <small>${st.done}/${st.total}</small></span>
          <div class="wlp-seasons">${seasons.map(([n]) => {
            const ss = new Set((o.progress && o.progress[String(n)]) || []), c = (seasons.find(x => x[0] === n) || [n, 0])[1];
            const ai = !a ? c : n < a[0] ? c : n === a[0] ? Math.min(c, a[1]) : 0;
            const full = ai && [...ss].filter(e => e <= ai).length >= ai;
            return `<button class="chip focusable ${n === cur ? 'active' : ''} ${full ? 'full' : ''}" id="wlse-${n}" data-wlse="${n}" type="button">S${n}</button>`;
          }).join('')}</div>
          <div class="wlp-eplist">${Array.from({ length: sc }, (_, i) => i + 1).map(e => `<button class="wl-ep focusable ${seen.has(e) ? 'on' : ''}" id="wlep-${e}" data-wlep="${e}" type="button" ${e > aired ? 'disabled' : ''} aria-pressed="${seen.has(e)}" aria-label="Folge ${e}">${e}</button>`).join('')}
          ${aired ? `<button class="btn small focusable" id="wlseAll" type="button">${nSeen >= aired ? 'Staffel zurücksetzen' : 'Staffel gesehen'}</button>` : ''}</div></div>`;
      }
    }
    return `<div class="wlp">
      <div class="wlp-row"><span class="wlp-l">Status</span><div class="seg wlp-seg">${seg}</div>
        ${o.status === 'planned' ? `<button class="btn small focusable" id="wlpFront" type="button">Als Nächstes gucken</button>` : ''}</div>
      <div class="wlp-row"><span class="wlp-l">Bewertung</span><div class="wlp-stars"><svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><linearGradient id="wlHalf"><stop offset="50%" stop-color="#ffd166"/><stop offset="50%" stop-color="rgba(255,255,255,.16)"/></linearGradient></defs></svg>${stars}</div><span class="wlp-val">${r ? String(r / 2).replace('.', ',') + ' / 5' : 'Noch nicht bewertet'}</span></div>
      <div class="wlp-row"><span class="wlp-l">Notiz</span><textarea class="field focusable wlp-note" id="wlpNote" rows="2" placeholder="z. B. Tipp von Freunden, erst ab Staffel 2 richtig gut …">${esc(o.note || '')}</textarea></div>
      ${eps}
    </div>`;
  },
  bind(p, d) {
    const box = $('#sheetInner .wlp');
    if (!box) return;
    const key = p.type + ':' + p.id;
    const redo = () => { if (sheetOpen && !ip) renderSheet(p, d || TM.details_[key]); this.changed(); };
    const run = async (fn, msg) => {
      try { await fn(); if (msg) toast(msg); } catch (e) { toast(e.message); }
      redo();
    };
    box.addEventListener('click', e => {
      const t = e.target;
      const b = t.closest('button');
      if (!b || b.disabled) return;
      e.stopPropagation();
      if (b.id === 'wlpHide') { this.hide(key); toast(`„${p.title}“ wird nicht mehr vorgeschlagen`); closeSheet(); renderRecsSoon(); return; }
      if (b.dataset.wlst) { const s = WL_STATUS.find(x => x.id === b.dataset.wlst); return run(() => WL.setStatus(p.type, p.id, b.dataset.wlst), `Verschoben nach „${s.label}“`); }
      if (b.id === 'wlpFront') return run(() => WL.patch(p.type, p.id, { position: WL.endPos('planned', true) }), `„${p.title}“ ist jetzt als Nächstes dran`);
      if (b.dataset.wlstar) {
        const i = Number(b.dataset.wlstar), cur = Number((WL.item(p.type, p.id) || {}).rating) || 0;
        const v = cur === i * 2 ? i * 2 - 1 : cur === i * 2 - 1 ? null : i * 2;   // voll → halb → keine
        return run(() => WL.setRating(p.type, p.id, v));
      }
      if (b.dataset.wlse) { this.season[key] = Number(b.dataset.wlse); redo(); return; }
      if (b.dataset.wlep) {
        const n = Number(b.dataset.wlep), s = this.season[key];
        return run(() => WL.setEpisodes(p.type, p.id, s, [n], !b.classList.contains('on')));
      }
      if (b.id === 'wlseAll') {
        const o = WL.item(p.type, p.id), s = this.season[key], meta = o.meta || {}, a = meta.aired;
        const c = ((meta.seasons || []).find(x => x[0] === s) || [s, 0])[1];
        const aired = !a ? c : s < a[0] ? c : s === a[0] ? Math.min(c, a[1]) : 0;
        const all = Array.from({ length: aired }, (_, i) => i + 1), seen = new Set((o.progress && o.progress[String(s)]) || []);
        const on = all.some(e => !seen.has(e));
        return run(() => WL.setEpisodes(p.type, p.id, s, all, on), on ? `Staffel ${s} als gesehen markiert` : `Staffel ${s} zurückgesetzt`);
      }
    });
    const note = $('#wlpNote');
    if (note) {
      note.addEventListener('change', () => {
        WL.setNote(p.type, p.id, note.value).then(() => toast('Notiz gespeichert')).catch(e => toast(e.message));
      });
      // Pfeiltasten nur zum Verlassen des Feldes am Rand (Fernbedienung)
      note.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); note.blur(); const b = $('#wlstar-1'); if (b) b.focus({ preventScroll: true }); }
      });
    }
  },

  /* ---------------- „Kein Interesse“ (ausgeblendete Vorschläge) ---------------- */
  hidden() { return new Set(state.settings.wlHide || []); },
  hide(key) { const h = this.hidden(); h.add(key); state.settings.wlHide = [...h]; persist(); },
  /** Einmalig: ausgeblendete Vorschläge der alten Seite „Als Nächstes“ übernehmen (lag nur im Browser). */
  migrate() {
    if (!WL.connected || !WL.s.uid) return;
    const done = state.settings.wlMigrated || [];
    if (done.includes(WL.s.uid)) return;
    let n = 0;
    try {
      const old = JSON.parse(localStorage.getItem('an_hide_' + WL.s.uid) || '[]');
      if (Array.isArray(old) && old.length) {
        const h = this.hidden(), before = h.size;
        old.forEach(k => typeof k === 'string' && /^(tv|movie):\d+$/.test(k) && h.add(k));
        n = h.size - before;
        state.settings.wlHide = [...h];
      }
    } catch (e) {}
    state.settings.wlMigrated = [...done, WL.s.uid];
    persist();
    if (n) { toast(`${n} ausgeblendete Vorschläge aus „Als Nächstes“ übernommen`); renderRecsSoon(); }
  },

  /** Direktlinks der alten Seite: …/StreamTV/#watchlist bzw. #watchlist/tv/123 */
  route() {
    const m = String(location.hash || '').match(/^#watchlist(?:\/(tv|movie)\/(\d+))?/);
    if (!m) return;
    try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) {}
    show('wl');
    if (m[1]) {
      const o = WL.item(m[1], Number(m[2]));
      const p = o ? this.pick(o) : { type: m[1], id: Number(m[2]), title: '', orig: '', backdrop: null, poster: null, overview: '', year: '', vote: 0, reason: '' };
      PVP[m[1] + ':' + m[2]] = p;
      openSheet(m[1] + ':' + m[2]);
    }
  }
};
WLV.migrate();
WL.refreshItems(false).then(() => { WLV.migrate(); if (state.view === 'wl') keepFocus(() => WLV.render()); }).catch(() => {});
WLV.route();
