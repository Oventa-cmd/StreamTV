/* =====================================================================
   Serien & Filme über ffmpeg (nur Windows-App)
   Chromes eingebauter Player hängt bei vielen Anbieter-Dateien (MKV, Dolby-Ton AC3/EAC3,
   Server ohne Range-Anfragen). Wie der native Player auf dem TV liest hier ffmpeg die Datei
   selbst und liefert sie als fragmentiertes MP4 über 127.0.0.1 an den Player:
   - Bild unverändert (H.264; HEVC, wenn die Grafikkarte es kann – sonst nach H.264 umgewandelt)
   - Ton immer als AAC Stereo (Chrome kann kein AC3/EAC3/DTS)
   - Spulen = ffmpeg an neuer Stelle starten (die Web-App rechnet die Zeit um, siehe web.js)
   Es läuft immer nur ein ffmpeg (Anbieter erlauben oft nur eine Verbindung).
   ===================================================================== */
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

function ffmpegPath() {
  if (process.env.STREAMTV_FFMPEG) return process.env.STREAMTV_FFMPEG;
  try {
    // In der gepackten App liegt die Datei außerhalb des asar-Archivs
    return require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
  } catch (e) { return null; }
}

const KEY = crypto.randomBytes(16).toString('hex');
let port = 0, current = null;

function okUrl(u) {
  try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null; } catch (e) { return null; }
}
const NET = ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '5',
  '-rw_timeout', '20000000', '-user_agent', 'VLC/3.0.20 LibVLC/3.0.20'];

function stopCurrent() {
  if (current) { try { current.kill('SIGKILL'); } catch (e) {} current = null; }
}

/** Dauer, Bild- und Tonspuren einer Datei (ffmpeg -i, Ausgabe auf stderr). */
function probe(url) {
  const exe = ffmpegPath();
  const u = okUrl(url);
  if (!exe || !u) return Promise.resolve(null);
  stopCurrent();
  return new Promise(res => {
    let err = '';
    const p = spawn(exe, ['-hide_banner', ...NET, '-i', u], { windowsHide: true });
    current = p;
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} }, 25000);
    p.stderr.on('data', d => { err += d; if (err.length > 200000) err = err.slice(-200000); });
    p.on('error', () => { clearTimeout(t); res(null); });
    p.on('close', () => {
      clearTimeout(t);
      if (current === p) current = null;
      const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
      const dur = m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : NaN;
      const video = [], audio = [];
      const re = /Stream #0:(\d+)(?:\[[^\]]*\])?(?:\(([a-z]{2,3})\))?[^:]*: (Video|Audio): ([a-z0-9_]+)([^\n]*)/gi;
      let s;
      while ((s = re.exec(err))) {
        const o = { index: +s[1], lang: s[2] || '', codec: s[4].toLowerCase(), info: s[5].trim().slice(0, 120) };
        (s[3] === 'Video' ? video : audio).push(o);
      }
      if (!video.length && !audio.length) return res(null);
      res({ dur, video: video.filter(v => !/attached pic/i.test(v.info)), audio });
    });
  });
}

/** fMP4-Strom ab Sekunde t. q: v=copy|h264, a=Index der Tonspur */
function play(req, res, q) {
  const exe = ffmpegPath();
  const u = okUrl(q.get('u'));
  if (!exe || !u) { res.writeHead(400); return res.end(); }
  stopCurrent();
  const t = Math.max(0, parseFloat(q.get('t')) || 0);
  const a = q.get('a'), vi = q.get('vi');
  const args = ['-hide_banner', '-loglevel', 'error', ...NET];
  if (t > 0) args.push('-ss', t.toFixed(2));
  args.push('-i', u, '-map', vi && /^\d+$/.test(vi) ? '0:' + vi : '0:v:0', '-map', a && /^\d+$/.test(a) ? '0:' + a : '0:a:0?', '-sn', '-dn');
  if (q.get('v') === 'h264') {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-g', '50');
  } else {
    args.push('-c:v', 'copy');
    if (q.get('hevc') === '1') args.push('-tag:v', 'hvc1');
  }
  args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k',
    '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '1000000', 'pipe:1');
  const p = spawn(exe, args, { windowsHide: true });
  current = p;
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'Accept-Ranges': 'none' });
  p.stdout.pipe(res);
  p.stderr.on('data', () => {});
  p.on('error', () => { try { res.end(); } catch (e) {} });
  p.on('close', () => { if (current === p) current = null; try { res.end(); } catch (e) {} });
  // Player hat die Verbindung geschlossen (Spulen, Folge beendet) → ffmpeg beenden
  res.on('close', () => { try { p.kill('SIGKILL'); } catch (e) {} if (current === p) current = null; });
}

function start() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.searchParams.get('k') !== KEY) { res.writeHead(403); return res.end(); }
      if (url.pathname === '/play') return play(req, res, url.searchParams);
      res.writeHead(404); res.end();
    });
    srv.on('error', () => resolve(0));
    srv.listen(0, '127.0.0.1', () => { port = srv.address().port; resolve(port); });
  });
}

module.exports = {
  start,
  available: () => !!ffmpegPath(),
  base: () => port ? `http://127.0.0.1:${port}/play?k=${KEY}` : '',
  probe,
  stop: stopCurrent
};
