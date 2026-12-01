// Double Take's sound, with no LUNA in it.
// A double is the take a few milliseconds ahead of or behind the voice and a few cents out of
// tune, both wandering smoothly and at random inside the limits, at the speed you choose, like
// a second singer who is never quite in time or in tune.
(function (root) {
  // Small seeded random generator, so "Again" gives a new double and the same seed the same one.
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // A random wander between lo and hi: points every `gap` seconds (random between gap[0] and
  // gap[1]) at random values, joined by half-cosines, so it never jumps.
  function wander({ seed, lo, hi, gap = [1.2, 3], seconds }) {
    const r = rng(seed);
    const pts = [[0, lo + r() * (hi - lo)]];
    while (pts[pts.length - 1][0] < seconds + 2) {
      const t = pts[pts.length - 1][0];
      pts.push([t + gap[0] + r() * (gap[1] - gap[0]), lo + r() * (hi - lo)]);
    }
    let k = 0;
    return (t) => {
      if (t <= 0) return pts[0][1];
      while (k > 0 && pts[k][0] > t) k--;
      while (k < pts.length - 2 && pts[k + 1][0] < t) k++;
      const [t0, v0] = pts[k], [t1, v1] = pts[k + 1];
      const u = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
      return v0 + (v1 - v0) * (1 - Math.cos(Math.PI * u)) / 2;
    };
  }
  // A double's two curves: timing (seconds, + is behind) and pitch (cents). They move on their
  // own, so the timing can move fast without bending the pitch.
  function curve({ seed, spread, cents, gap, seconds }) {
    const delay = wander({ seed, lo: -spread / 1000, hi: spread / 1000, gap, seconds });
    const pitch = wander({ seed: seed ^ 0x5bd1e995, lo: -cents, hi: cents, gap: [gap[0] * 1.3, gap[1] * 1.3], seconds });
    return { delay, pitch };
  }

  // Cubic read of x at fractional index p.
  function read(x, p) {
    const k = Math.floor(p), f = p - k, n = x.length;
    const g = (i) => (i >= 0 && i < n ? x[i] : 0);
    const a = g(k - 1), b = g(k), c = g(k + 1), d = g(k + 2);
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }

  // One double of `chans` (the take, with `pre` samples of audio before and after it), `len`
  // samples long, starting `t0` seconds into the curves.
  // The take is read continuously at the speed the pitch curve says (so the pitch is exact and
  // nothing phases). Whenever the read point drifts from where the timing curve wants it, it
  // jumps there with a short crossfade at the point that matches best, so timing and pitch
  // stay independent.
  function double(chans, sr, pre, len, cv, t0) {
    const H = Math.max(128, Math.round(sr * 0.008)), tol = Math.round(sr * 0.004), thresh = Math.round(sr * 0.001);
    const m = chans[0].length;
    const mono = new Float32Array(m); for (const x of chans) for (let i = 0; i < m; i++) mono[i] += x[i] / chans.length;
    const out = chans.map(() => new Float32Array(len));
    // Attacks (a strum, a plosive): the jumps wait for the gap after them, so no attack is
    // smeared, unless the timing has drifted too far (6 ms).
    const B = Math.max(32, Math.round(sr * 0.002)), nb = Math.ceil(m / B), en = new Float32Array(nb);
    for (let k = 0; k < nb; k++) { let e = 0; for (let i = k * B; i < Math.min(m, (k + 1) * B); i++) e += mono[i] * mono[i]; en[k] = e / B; }
    let eMax = 0; for (const v of en) if (v > eMax) eMax = v;
    const hit = new Uint8Array(nb);
    for (let k = 1; k < nb; k++) { let prev = 0; for (let q = Math.max(0, k - 5); q < k; q++) prev += en[q]; prev /= Math.min(5, k); if (en[k] > eMax * 0.001 && en[k] > prev * 4) { hit[k] = 1; if (k + 1 < nb) hit[k + 1] = 1; } }
    const attackIn = (a, b) => { for (let k = Math.max(0, Math.floor(a / B)); k <= Math.min(nb - 1, Math.floor(b / B)); k++) if (hit[k]) return true; return false; };
    const hard = Math.round(sr * 0.006);
    let p = pre - cv.delay(t0) * sr;
    for (let o = 0; o < len; o += H) {
      const tc = t0 + o / sr;
      const rate = 2 ** (cv.pitch(tc) / 1200);
      const want = pre + o - cv.delay(tc) * sr;
      const n = Math.min(H, len - o);
      let q = p;
      if (Math.abs(p - want) > thresh && (Math.abs(p - want) > hard || !attackIn(p, p + H * rate))) {
        // Where it can carry on from without a seam: the points that sound most like here.
        // Of those, the one nearest to where the timing wants to be. Candidates sit on a grid
        // through p itself, so carrying on is one of them and no fraction of a sample is lost.
        const k0 = Math.ceil((want - tol - p) / 2), k1 = Math.floor((want + tol - p) / 2);
        const cs = [], sc = [];
        for (let kk = k0; kk <= k1; kk++) {
          const c = p + kk * 2; let v = 0, ea = 1e-9, eb = 1e-9;
          for (let j = 0; j < H; j += 4) { const a = read(mono, p + j * rate), b = read(mono, c + j * rate); v += a * b; ea += a * a; eb += b * b; }
          cs.push(c); sc.push(v / Math.sqrt(ea * eb));
        }
        // How good the best real jump is (carrying on, right around p, does not count).
        let top = -Infinity; for (let i = 0; i < cs.length; i++) if (Math.abs(cs[i] - p) > sr * 0.001 && sc[i] > top) top = sc[i];
        // Only a jump that brings it closer to where the timing wants it (by a quarter of a ms
        // at least); otherwise it carries on, so it never hops back and forth.
        let bestD = Math.abs(p - want) - sr * 0.00025;
        for (let i = 0; i < cs.length; i++) {
          const peak = (i === 0 || sc[i] >= sc[i - 1]) && (i === cs.length - 1 || sc[i] >= sc[i + 1]);
          if (!peak || sc[i] < top - 0.05) continue;
          if (Math.abs(p - want) <= hard && attackIn(cs[i], cs[i] + H * rate)) continue;
          const dd = Math.abs(cs[i] - want); if (dd < bestD) { bestD = dd; q = cs[i]; }
        }
      }
      for (let c = 0; c < chans.length; c++) {
        const x = chans[c], y = out[c];
        if (q === p) for (let j = 0; j < n; j++) y[o + j] = read(x, p + j * rate);
        else for (let j = 0; j < n; j++) { const w = j / n; y[o + j] = read(x, p + j * rate) * Math.cos(w * Math.PI / 2) + read(x, q + j * rate) * Math.sin(w * Math.PI / 2); }
      }
      p = q + n * rate;
    }
    return out;
  }

  // The curves for drawing: timing in ms and pitch in cents at `n` points over `seconds`.
  function trace(cv, seconds, n) {
    const ms = new Float32Array(n), ct = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = (i / (n - 1)) * seconds; ms[i] = cv.delay(t) * 1000; ct[i] = cv.pitch(t); }
    return { ms, ct };
  }

  // 24-bit PCM WAV of channel arrays.
  function wav(chans, sr) {
    const ch = chans.length, n = chans[0].length, bps = 3;
    const data = n * ch * bps, out = new Uint8Array(44 + data), v = new DataView(out.buffer);
    const s = (o, str) => { for (let i = 0; i < str.length; i++) out[o + i] = str.charCodeAt(i); };
    s(0, 'RIFF'); v.setUint32(4, 36 + data, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true); v.setUint32(28, sr * ch * bps, true);
    v.setUint16(32, ch * bps, true); v.setUint16(34, 24, true); s(36, 'data'); v.setUint32(40, data, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
      let x = Math.max(-1, Math.min(1, chans[c][i])); x = Math.round(x < 0 ? x * 8388608 : x * 8388607);
      out[o++] = x & 255; out[o++] = (x >> 8) & 255; out[o++] = (x >> 16) & 255;
    }
    return out;
  }

  // Where each double sits: n of them spread evenly from -width to +width (one: centre).
  function pans(n, width) { if (n <= 1) return [0]; return Array.from({ length: n }, (_, i) => -width + (2 * width * i) / (n - 1)); }

  root.DoublerDSP = { rng, wander, curve, double, trace, wav, pans, read };
})(typeof window !== 'undefined' ? window : globalThis);
