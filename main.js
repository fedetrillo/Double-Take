// Double Take: makes doubles of a take (vocal, guitar, keys…), each one a little late and a little out of tune,
// drifting slowly and at random inside the limits you set (see dsp.js). Listen plays the voice
// with its doubles in the page; Create makes one new track per double, with its pan and level,
// and its audio rendered here and put in as new files. The original track is never touched.

(() => {
  const $ = (id) => document.getElementById(id);
  const VERSION = '0.1.0';
  const KEY = 'com.fedetrillo.doubletake.';
  const ADD_ON_ID = 'com.fedetrillo.doubletake';
  const D = window.DoublerDSP;
  const I18N = window.DT_I18N;
  const store = {
    get: (k) => { try { return JSON.parse(localStorage.getItem(KEY + k)); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* not fatal */ } },
  };
  let lang = store.get('lang') ?? (() => { for (const l of navigator.languages ?? [navigator.language]) { const c = String(l || '').slice(0, 2).toLowerCase(); if (I18N[c]) return c; } return 'en'; })();
  if (!I18N[lang]) lang = 'en';
  const t = (k, v = {}) => String(I18N[lang][k] ?? I18N.en[k] ?? k).replace(/\{(\w+)\}/g, (m, x) => (x in v ? String(v[x]) : m));
  let statusTimer;
  const say = (key, vars = {}, kind = '', ms = 0) => { clearTimeout(statusTimer); $('status').textContent = key ? t(key, vars) : ''; $('status').className = `status grow ${kind}`; if (ms) statusTimer = setTimeout(() => say(null), ms); };
  const log = [];
  const note = (what, extra = {}) => { log.push({ t: new Date().toISOString().slice(11, 23), what, ...extra }); if (log.length > 300) log.shift(); };
  const errText = (e) => String(e?.message || e);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- Settings ----------------------------------------------------------------------------
  const opts = { n: 1, spread: 10, cents: 4, speed: 45, width: 0, level: -8, seed: 1, ...(store.get('opts') ?? {}) };
  if (![1, 2, 3, 4].includes(opts.n)) opts.n = 2;
  if (!(opts.speed >= 0 && opts.speed <= 100)) opts.speed = 50;
  if (!(opts.spread >= 1 && opts.spread <= 30)) opts.spread = 12;
  // Speed 0-100 % → how long each change takes: from about 8 s down to a quarter of a second.
  const gapOf = (v) => { const g = 8 * (0.25 / 8) ** (v / 100); return [g * 0.6, g * 1.4]; };
  const save = () => store.set('opts', opts);
  // Starting points. Any change afterwards shows "Custom".
  const PRESETS = {
    lead:   { n: 1, spread: 10, cents: 4, speed: 45, width: 0, level: -8 },
    bvs:    { n: 3, spread: 14, cents: 7, speed: 60, width: 90, level: -4 },
    adt:    { n: 1, spread: 18, cents: 6, speed: 70, width: 60, level: -3 },
    rhythm: { n: 2, spread: 12, cents: 4, speed: 45, width: 100, level: -3 },
    leadgtr:{ n: 1, spread: 9, cents: 3, speed: 40, width: 70, level: -6 },
    keys:   { n: 2, spread: 10, cents: 6, speed: 55, width: 80, level: -6 },
  };
  const presetOf = () => Object.keys(PRESETS).find((k) => Object.entries(PRESETS[k]).every(([kk, v]) => opts[kk] === v)) ?? 'custom';
  const VCOL = ['--acc', '--v2', '--v3', '--v4'];
  const vcol = (i) => getComputedStyle(document.documentElement).getPropertyValue(VCOL[i]).trim() || '#ff86c8';

  // ---- Look --------------------------------------------------------------------------------
  let theme = store.get('theme') === 'grey' ? 'grey' : 'dark';
  const COLORS = ['yellow', 'orange', 'red', 'green', 'blue', 'pink', 'purple'];
  let color = COLORS.includes(store.get('color')) ? store.get('color') : 'pink';
  const closeColors = () => { $('colorMenu').hidden = true; $('colorBtn').classList.remove('open'); };
  $('colorBtn').onclick = (ev) => { ev.stopPropagation(); const open = $('colorMenu').hidden; $('colorMenu').hidden = !open; $('colorBtn').classList.toggle('open', open); };
  document.addEventListener('mousedown', (ev) => { if (!ev.target.closest?.('.colors')) closeColors(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeColors(); });

  let view = null;          // { name, track, from, to, clips, seconds, env }
  let busy = false, made = [];
  let onChange = () => {}, paintTop = () => {}, listen = async () => {}, stopListen = () => {};
  let playing = false;

  const panText = (p) => (Math.abs(p) < 0.01 ? t('panC') : p < 0 ? t('panL', { v: Math.round(-p * 100) }) : t('panR', { v: Math.round(p * 100) }));
  function paintStatic() {
    const R = document.documentElement;
    R.lang = lang; R.dataset.theme = theme; R.dataset.color = color;
    $('ver').textContent = `v${VERSION}`; $('ver').title = t('betaTip'); $('beta').title = t('betaTip');
    $('help').title = t('help'); $('help').setAttribute('aria-label', t('help'));
    { const q = document.createElement('b'); q.textContent = '?'; const sp = document.createElement('span'); sp.textContent = t('helpBtn'); $('help').replaceChildren(q, sp); }
    $('colorBtn').title = t('color');
    $('colorMenu').replaceChildren(...COLORS.map((c) => {
      const b = document.createElement('button'); b.className = c === color ? 'on' : '';
      b.innerHTML = `<i class="sw" data-color="${c}" data-theme="${theme}"></i><span></span><svg viewBox="0 0 12 12"><path d="M2.5 6.5L5 9L9.5 3.5"/></svg>`;
      b.querySelector('span').textContent = t(`c${c[0].toUpperCase()}${c.slice(1)}`);
      b.onclick = () => { color = c; store.set('color', c); closeColors(); paintStatic(); };
      return b;
    }));
    for (const [id, name] of [['tDark', 'dark'], ['tGrey', 'grey']]) { $(id).classList.toggle('on', theme === name); $(id).title = t(name); }
    $('lang').replaceChildren(...Object.keys(I18N).map((c) => Object.assign(document.createElement('option'), { value: c, textContent: I18N[c]._name })));
    $('lang').value = lang;
    $('presetLabel').textContent = t('preset'); $('preset').title = t('presetT');
    $('preset').replaceChildren(...['lead', 'bvs', 'adt', 'rhythm', 'leadgtr', 'keys', 'custom'].map((k) => Object.assign(document.createElement('option'), { value: k, textContent: t(`p_${k}`), disabled: k === 'custom' })));
    $('preset').value = presetOf();
    $('nLabel').textContent = t('count');
    $('count').replaceChildren(...[1, 2, 3, 4].map((n) => { const b = document.createElement('button'); b.textContent = n; b.className = opts.n === n ? 'on' : ''; b.onclick = () => { opts.n = n; save(); paintStatic(); onChange(); }; return b; }));
    $('timeLabel').textContent = t('time'); $('timeCtl').title = t('timeT');
    $('spread').value = opts.spread; $('timeOut').textContent = `±${opts.spread} ms`;
    $('tuneLabel').textContent = t('tune'); $('tune').value = opts.cents; $('tune').title = t('tuneT'); $('tuneOut').textContent = `±${opts.cents} cents`;
    $('speedLabel').textContent = t('speed'); $('speed').value = opts.speed; $('speed').title = t('speedT'); $('speedOut').textContent = `${opts.speed} %`;
    $('widthLabel').textContent = t('width'); $('width').value = opts.width; $('width').title = t('widthT'); $('widthOut').textContent = `${opts.width} %`;
    $('levelLabel').textContent = t('level'); $('level').value = opts.level; $('level').title = t('levelT'); $('levelOut').textContent = `${opts.level} dB`;
    $('graphTitle').textContent = t('graph'); $('axisT').textContent = t('axisT'); $('axisP').textContent = t('axisP');
    $('again').innerHTML = '<svg viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="5" cy="5" r="1.3" fill="currentColor"/><circle cx="11" cy="11" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/></svg>';
    $('again').append(t('again')); $('again').title = t('againT');
    $('undo').textContent = t('undo'); $('tip').textContent = t('tip'); $('safe').textContent = t('safe');
    paintListen(); paintTop(); draw();
  }
  function paintListen() {
    $('listen').classList.toggle('on', playing);
    $('listen').innerHTML = playing ? '<svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" rx="1" fill="currentColor"/></svg>' : '<svg viewBox="0 0 10 10"><path d="M2 1.2v7.6L8.8 5z" fill="currentColor"/></svg>';
    $('listen').append(t(playing ? 'listenStop' : 'listen')); $('listen').title = t('listenT');
  }
  $('lang').onchange = () => { lang = $('lang').value; store.set('lang', lang); paintStatic(); };
  for (const b of [$('tDark'), $('tGrey')]) b.onclick = () => { theme = b.dataset.t; store.set('theme', theme); paintStatic(); };
  const slider = (id, key, fmt, after) => { $(id).oninput = () => { opts[key] = Number($(id).value); after?.(); $(`${key === 'cents' ? 'tune' : key}Out`) && fmt && ($(`${key === 'cents' ? 'tune' : key}Out`).textContent = fmt(opts[key])); save(); onChange(); }; };
  slider('tune', 'cents', (v) => `±${v} cents`);
  slider('width', 'width', (v) => `${v} %`);
  slider('level', 'level', (v) => `${v} dB`);
  slider('speed', 'speed', (v) => `${v} %`);
  $('spread').oninput = () => { opts.spread = Number($('spread').value); $('timeOut').textContent = `±${opts.spread} ms`; save(); onChange(); };
  $('preset').onchange = () => { const pr = PRESETS[$('preset').value]; if (!pr) return; Object.assign(opts, pr); save(); paintStatic(); onChange(); };
  $('again').onclick = () => { opts.seed = (opts.seed * 48271 + 11) % 2147483647 || 1; save(); onChange(); };
  $('listen').onclick = () => { if (playing) stopListen(); else void listen(); };

  // The curve of double i over the take.
  const curveOf = (i, seconds) => D.curve({ seed: opts.seed * 7919 + i * 104729 + 1, spread: opts.spread, cents: opts.cents, gap: gapOf(opts.speed), seconds });

  // ---- The graph ---------------------------------------------------------------------------
  function draw() {
    const has = !!view;
    $('empty').hidden = has; $('graph').hidden = !has;
    if (!has) { $('takeName').textContent = ''; $('takeInfo').textContent = ''; return; }
    $('takeName').textContent = view.name;
    $('takeInfo').textContent = t('takeInfo', { track: view.track, from: view.from, to: view.to, n: view.clips });
    const pans = D.pans(opts.n, opts.width / 100);
    $('legend').replaceChildren(...pans.map((p, i) => { const s = document.createElement('span'); s.innerHTML = `<i style="background:${vcol(i)}"></i>`; s.append(`${t('dbl', { n: i + 1 })} · ${panText(p)}`); return s; }));
    const W = 1000, H = 100, N = 500;
    const wave = (() => {
      const env = view.env; if (!env) return '';
      let top = '', bot = '';
      for (let k = 0; k < env.length; k++) { const x = (k / (env.length - 1)) * W, h = Math.min(1, env[k]) * 46; top += `${k ? 'L' : 'M'}${x.toFixed(1)} ${(50 - h).toFixed(1)}`; bot = `L${x.toFixed(1)} ${(50 + h).toFixed(1)}` + bot; }
      return `<path class="wavef" d="${top}${bot}Z"/>`;
    })();
    const hi = Math.max(5, opts.spread + 3), lo = -hi, cMax = Math.max(5, opts.cents + 2);
    const yT = (v) => (H - ((v - lo) / (hi - lo)) * H).toFixed(1);
    let T = `${wave}<g class="grid"><line x1="0" x2="${W}" y1="${yT(0)}" y2="${yT(0)}"/><line x1="0" x2="${W}" y1="${yT(opts.spread)}" y2="${yT(opts.spread)}" stroke-dasharray="4 4"/><line x1="0" x2="${W}" y1="${yT(-opts.spread)}" y2="${yT(-opts.spread)}" stroke-dasharray="4 4"/></g>`;
    let P = `${wave}<g class="grid"><line x1="0" x2="${W}" y1="50" y2="50"/></g>`;
    for (let i = opts.n - 1; i >= 0; i--) {
      const tr = D.trace(curveOf(i, view.seconds), view.seconds, N);
      let a = '', b = '';
      for (let k = 0; k < N; k++) { const x = ((k / (N - 1)) * W).toFixed(1); a += `${k ? 'L' : 'M'}${x} ${(H - ((tr.ms[k] - lo) / (hi - lo)) * H).toFixed(1)}`; b += `${k ? 'L' : 'M'}${x} ${(50 - (tr.ct[k] / cMax) * 46).toFixed(1)}`; }
      T += `<path class="cv" stroke="${vcol(i)}" d="${a}"/>`; P += `<path class="cv" stroke="${vcol(i)}" d="${b}"/>`;
    }
    $('svgT').innerHTML = T; $('svgP').innerHTML = P;
    $('tTop').textContent = t('late', { v: hi }); $('tBot').textContent = t('early', { v: hi });
    $('pTop').textContent = `+${cMax}`; $('pBot').textContent = `−${cMax}`;
  }
  paintStatic();

  // ---- LUNA --------------------------------------------------------------------------------
  let luna, built;
  async function build() {
    const s = luna.sessions.current();
    if (s === built) return;
    built = s;
    if (!s) { view = null; $('empty').textContent = t('noSession'); draw(); return; }
    await s.ready(); if (s !== built) return;
    await s.musical.ready();
    const tl = s.musical.timeline, ctx = s.context;
    let seq = 0;
    let src = null;    // { tk, lane, segs: [{ a, b, ta, tb, uid, ns0, ns1, gain }], r0, r1, t0 }
    const audio = new Map();   // source uid -> AudioBuffer
    let sr = 48000, chans = 1;
    let actx = null;

    const empty = (key) => { view = null; src = null; $('empty').textContent = t(key); draw(); paintTop(); };
    async function pick() {
      const ids = ctx.selectionTracks.value ?? [];
      const tk = ids.map((id) => s.tracks.byId(id)).find((x) => x && x.trackType?.value === 'audio');
      if (!tk) return { why: 'none' };
      const lane = s.playlistFor(tk);
      if (!lane) return { why: 'noClip' };
      await lane.clips.load();
      await lane.compiledClips?.load?.().catch(() => undefined);
      await s.sources?.load?.().catch(() => undefined);
      const S = ctx.selectionStart.value, E = ctx.selectionStop.value;
      const ranged = typeof S === 'number' && typeof E === 'number' && E > S;
      const segs = [];
      for (const g of lane.compiledClips?.inOrder?.() ?? []) {
        const clip = lane.clips.byId(g.clipUid?.value);
        if (!clip || (clip.clipType?.value ?? 'audio') !== 'audio' || clip.muted?.value) continue;
        const a = ranged ? Math.max(S, g.start.value) : g.start.value, b = ranged ? Math.min(E, g.stop.value) : g.stop.value;
        if (!(b > a)) continue;
        const au = Luna.compiledClipAudio(tl, g, clip, s.sources);
        if (!au) continue;
        segs.push({ a, b, uid: au.source?.id ?? clip.sourceUid.value, ns0: Luna.audioNsAtTick(tl, g, au, a), ns1: Luna.audioNsAtTick(tl, g, au, b), gain: 10 ** ((Number(clip.gain?.value) || 0) / 20), clip });
      }
      if (!segs.length) return { why: 'noClip' };
      segs.sort((x, y) => x.a - y.a);
      const r0 = segs[0].a, r1 = Math.max(...segs.map((x) => x.b)), t0 = tl.seconds(r0);
      for (const g of segs) { g.ta = tl.seconds(g.a) - t0; g.tb = tl.seconds(g.b) - t0; }
      return { tk, lane, segs, r0, r1, t0, clips: new Set(segs.map((g) => g.clip.id)).size };
    }
    const readBytes = (url) => new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest(); xhr.open('GET', url); xhr.responseType = 'arraybuffer';
      xhr.onload = () => (xhr.response && xhr.status < 400 ? resolve(xhr.response) : reject(new Error(`cannot read the file (${xhr.status})`)));
      xhr.onerror = () => reject(new Error('cannot read the file')); xhr.send();
    });
    async function loadAudio(p) {
      const uids = [...new Set(p.segs.map((g) => g.uid))].filter((u) => !audio.has(u));
      if (!uids.length) return;
      say('loading');
      const want = s.sources?.byId?.(p.segs[0].uid)?.sampleRate?.value || 48000;
      if (!actx || actx.sampleRate !== want) { try { actx?.close(); } catch {} actx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: want }); }
      for (const uid of uids) {
        let bytes = window.__dtTestBytes ?? null;
        if (!bytes) { const path = s.sourcePath(uid); if (!path) throw new Error('the file of this take was not found'); bytes = await readBytes(await luna.gui.serveMediaFile(ADD_ON_ID, path)); }
        audio.set(uid, await actx.decodeAudioData(bytes.slice(0)));
      }
      sr = actx.sampleRate;
      chans = Math.max(...[...audio.values()].map((b) => b.numberOfChannels));
      say(null);
    }
    // The take as it plays, from `a` to `b` seconds of the range, with `pre` seconds before it.
    function takeAudio(a, b, pre) {
      const n0 = Math.round((a - pre) * sr), len = Math.max(1, Math.round((b - a + 2 * pre) * sr));
      const out = Array.from({ length: chans }, () => new Float32Array(len));
      for (const g of src.segs) {
        if (g.tb <= a - pre || g.ta >= b) continue;
        const buf = audio.get(g.uid); if (!buf) continue;
        const k0 = Math.round(g.ta * sr), k1 = Math.round(g.tb * sr);
        const rate = (g.ns1 - g.ns0) / 1e9 / Math.max(1e-6, g.tb - g.ta);   // source seconds per second (1 unless warped)
        for (let c = 0; c < chans; c++) {
          const x = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1)), y = out[c];
          for (let k = Math.max(k0, n0); k < Math.min(k1, n0 + len); k++) {
            const sp = g.ns0 / 1e9 * buf.sampleRate + (k - k0) * rate * (buf.sampleRate / sr);
            y[k - n0] = D.read(x, sp) * g.gain;
          }
        }
      }
      return out;
    }
    function envelope(seconds, cols = 700) {
      const env = new Float32Array(cols);
      for (const g of src.segs) {
        const buf = audio.get(g.uid); if (!buf) continue;
        const x = buf.getChannelData(0), fs = buf.sampleRate;
        for (let k = Math.floor((g.ta / seconds) * cols); k < Math.min(cols, Math.ceil((g.tb / seconds) * cols)); k++) {
          const t0 = (k / cols) * seconds, t1 = ((k + 1) / cols) * seconds;
          const s0 = Math.max(0, Math.floor((g.ns0 / 1e9 + Math.max(0, t0 - g.ta)) * fs)), s1 = Math.min(x.length, Math.floor((g.ns0 / 1e9 + Math.min(g.tb, t1) - g.ta) * fs));
          let pk = 0; for (let i = s0; i < s1; i += 4) { const v = Math.abs(x[i]); if (v > pk) pk = v; }
          env[k] = Math.max(env[k], Math.sqrt(pk * g.gain));
        }
      }
      return env;
    }
    async function refresh() {
      const my = ++seq;
      let p; try { p = await pick(); } catch (e) { note('pick failed', { e: errText(e) }); p = { why: 'noClip' }; }
      if (my !== seq) return;
      if (p.why) { stopListen(); empty(p.why); return; }
      src = p;
      const seconds = tl.seconds(p.r1) - p.t0;
      view = { name: p.tk.name.value, track: p.tk.name.value, from: tl.formatBarBeat(p.r0), to: tl.formatBarBeat(p.r1), clips: p.clips, seconds, env: null };
      draw(); paintTop();
      try { await loadAudio(p); } catch (e) { note('audio failed', { e: errText(e) }); say('noAudio', { e: errText(e) }, 'bad', 9000); return; }
      if (my !== seq) return;
      view.env = envelope(seconds);
      note('picked', { track: view.track, from: view.from, to: view.to, segs: p.segs.length, sr, chans, secs: Math.round(seconds) });
      draw();
      if (playing) void listen();
    }

    paintTop = () => {
      $('apply').textContent = opts.n > 1 ? t('applyN', { n: opts.n }) : t('apply1');
      $('apply').disabled = busy || !src;
      $('listen').disabled = busy || !src;
      $('undo').disabled = busy || !made.length; $('undo').title = made.length ? t('undoT') : '';
    };

    // ---- Listen: the voice with its doubles, from the start of the range, up to 20 s --------
    let node = null, startedAt = 0, loopLen = 0, raf = 0, again = 0;
    stopListen = () => {
      playing = false; cancelAnimationFrame(raf); $('playhead').style.display = 'none';
      try { node?.stop(); } catch {} node = null; paintListen();
    };
    function previewBuffer() {
      const len = Math.min(20, view.seconds), pre = (opts.spread + 5) / 1000;
      const take = takeAudio(0, len, pre), P = Math.round(pre * sr), L = Math.round(len * sr);
      const L2 = new Float32Array(L), R2 = new Float32Array(L);
      const lv = 10 ** (opts.level / 20);
      for (let i = 0; i < L; i++) { const m = take.length > 1 ? null : take[0][P + i]; L2[i] = m ?? take[0][P + i]; R2[i] = m ?? take[1][P + i]; }
      const pans = D.pans(opts.n, opts.width / 100);
      pans.forEach((p, k) => {
        const [dl, dr = dl] = D.double(take, sr, P, L, curveOf(k, view.seconds), 0);
        const gl = lv * Math.cos(((p + 1) * Math.PI) / 4), gr = lv * Math.sin(((p + 1) * Math.PI) / 4);
        for (let i = 0; i < L; i++) { const mono = take.length > 1 ? null : dl[i]; L2[i] += (mono ?? dl[i]) * gl * Math.SQRT2; R2[i] += (mono ?? dr[i]) * gr * Math.SQRT2; }
      });
      const b = new AudioBuffer({ numberOfChannels: 2, length: L, sampleRate: sr });
      b.copyToChannel(L2, 0); b.copyToChannel(R2, 1);
      return b;
    }
    listen = async () => {
      if (!src || busy) return;
      try { await loadAudio(src); } catch (e) { say('noAudio', { e: errText(e) }, 'bad', 9000); return; }
      const offset = node && playing ? (actx.currentTime - startedAt) % loopLen : 0;
      try { node?.stop(); } catch {}
      const b = previewBuffer();
      if (!actx) actx = new AudioContext({ sampleRate: sr });
      await actx.resume?.();
      node = actx.createBufferSource(); node.buffer = b; node.loop = true; node.connect(actx.destination);
      loopLen = b.duration; startedAt = actx.currentTime - offset; node.start(0, offset);
      playing = true; paintListen();
      $('playhead').style.display = 'block';
      cancelAnimationFrame(raf);
      const frame = () => { if (!playing) return; const pos = ((actx.currentTime - startedAt) % loopLen) / view.seconds; $('playhead').style.left = `${(pos * 100).toFixed(2)}%`; raf = requestAnimationFrame(frame); };
      raf = requestAnimationFrame(frame);
    };
    onChange = () => { $('preset').value = presetOf(); draw(); paintTop(); if (playing) { clearTimeout(again); again = setTimeout(() => void listen(), 180); } };

    // ---- Create the tracks -------------------------------------------------------------------
    async function waitFor(fn, ms = 4000) { for (let k = 0; k < ms / 50; k++) { const v = await fn(); if (v) return v; await sleep(50); } return null; }
    async function apply() {
      if (busy || !src) return;
      stopListen();
      busy = true; paintTop();
      const keep = { S: ctx.selectionStart.value, E: ctx.selectionStop.value, T: [...(ctx.selectionTracks.value ?? [])] };
      const p = src, pans = D.pans(opts.n, opts.width / 100), pre = (opts.spread + 5) / 1000;
      note('apply', { n: opts.n, spread: opts.spread, cents: opts.cents, speed: opts.speed, width: opts.width, level: opts.level, seed: opts.seed, segs: p.segs.length });
      made = [];
      try {
        await loadAudio(p);
        say('creating');
        const tracks = await s.newTrack({ name: `${p.tk.name.value} Double`, trackType: 'audio', stemFormat: p.tk.stemFormat?.value || (chans > 1 ? 'stereo' : 'mono'), count: opts.n, makeNameUnique: true });
        made = tracks.map((x) => x.id); paintTop();
        for (let k = 0; k < tracks.length; k++) {
          const tk = tracks[k], name = `${p.tk.name.value} Double ${k + 1}`;
          try { await tk.name.set(name); } catch { /* the numbered name stays */ }
          try { await tk.pan.normalized.set((pans[k] + 1) / 2); } catch (e) { note('pan failed', { e: errText(e) }); }
          try { await tk.gain.real.set(opts.level + 0.0001); } catch (e) { note('level failed', { e: errText(e) }); }
          const lane = await waitFor(() => s.playlistFor(tk));
          if (!lane) throw new Error('the new track has no playlist');
          const cv = curveOf(k, view.seconds);
          let i = 0;
          for (const g of p.segs) {
            say('making', { name, i: ++i, n: p.segs.length });
            await sleep(0);
            const take = takeAudio(g.ta, g.tb, pre), P = Math.round(pre * sr), L = Math.round((g.tb - g.ta) * sr);
            const out = D.double(take, sr, P, L, cv, g.ta);
            const file = await s.uploadFile({ bytes: D.wav(out, sr), name: `${name} ${i}.wav` });
            await s.insertClip({ trackUid: tk.id, sourceUid: file.id, startTick: g.a, stopTick: g.b, sourceStartNs: 0, sourceStopNs: Math.round((L / sr) * 1e9) });
          }
          say('fading');
          try { await lane.addFades({ startTick: p.r0, stopTick: p.r1, lengthNs: 5e6 }); } catch (e) { note('fades failed', { e: errText(e) }); }
          note('track done', { name, clips: p.segs.length });
        }
        say(opts.n > 1 ? 'done' : 'done1', { n: opts.n }, 'ok', 9000);
      } catch (e) {
        note('apply failed', { e: errText(e), stack: String(e?.stack || '').split('\n').slice(0, 4).join(' | ') });
        say('failed', { e: errText(e) }, 'bad', 9000);
      }
      try { await ctx.selectionTracks.set(keep.T); if (typeof keep.S === 'number') { await ctx.selectionStart.set(keep.S); await ctx.selectionStop.set(keep.E); } } catch (e) { note('selection not restored', { e: errText(e) }); }
      busy = false; paintTop();
    }
    $('apply').onclick = () => void apply();
    $('undo').onclick = async () => {
      if (!made.length || busy) return;
      busy = true; paintTop();
      try { await s.deleteTracks(made); say('undone', {}, 'ok', 6000); note('undone', { n: made.length }); made = []; }
      catch (e) { note('undo failed', { e: errText(e) }); say('failed', { e: errText(e) }, 'bad', 9000); }
      busy = false; paintTop();
    };

    let toastTimer;
    const toast = (key) => { clearTimeout(toastTimer); $('toast').textContent = t(key); $('toast').hidden = false; toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000); };
    $('ver').onclick = async (ev) => {
      if (!ev.altKey) return;
      const text = JSON.stringify({ addOn: 'Double Take', version: VERSION, platform: navigator.platform, lang, opts, view: view && { track: view.track, from: view.from, to: view.to, clips: view.clips }, log }, null, 2);
      try { if (await AddOnCopy(text)) toast('report'); } catch { toast('reportFail'); }
    };

    let timer;
    const later = () => { if (busy) return; clearTimeout(timer); timer = setTimeout(() => { if (!busy) void refresh(); }, 250); };
    for (const pr of [ctx.selectionStart, ctx.selectionStop, ctx.selectionTracks]) pr?.onChange?.(later);
    await refresh();
  }

  (async () => {
    for (;;) { try { luna = await Luna.connect(); break; } catch { say('waiting'); await sleep(1500); } }
    Luna.bindShortcuts(luna, { onError: () => undefined });
    await luna.sessions.ready();
    luna.sessions.focused.onChange(() => void build());
    await build();
    window.AddOnTour?.attach({
      button: $('help'), key: `${KEY}tourSeen`,
      labels: () => ({ next: t('tNext'), back: t('tBack'), skip: t('tSkip'), done: t('tDone') }),
      language: {
        sel: '#lang', list: () => Object.keys(I18N).map((c) => [c, I18N[c]._name]), current: () => lang,
        set: (c) => { $('lang').value = c; $('lang').dispatchEvent(new Event('change')); },
        title: () => t('langT'), text: () => t('langX'),
      },
      steps: () => [
        { sel: '#pill', title: () => t('g1t'), text: () => t('g1') },
        { sel: '#ctrls', title: () => t('g2t'), text: () => t('g2') },
        { sel: '#plots', title: () => t('g3t'), text: () => t('g3') },
        { sel: '#listen', title: () => t('g4t'), text: () => t('g4') },
        { sel: '#apply', title: () => t('g5t'), text: () => t('g5') },
        { sel: '#help', title: () => t('zt'), text: () => t('z') },
      ],
    });
  })();
})();
