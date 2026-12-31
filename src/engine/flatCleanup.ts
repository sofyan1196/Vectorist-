/**
 * Pembersihan raster untuk grafis warna datar (logo, teks, ikon) sebelum tracing:
 * perbesar (Catmull-Rom), kembalikan ke palet asli, pertajam transisi tepi.
 * Mengembalikan null bila gambar bukan warna datar (foto/gradasi) atau tidak opak.
 */
export interface CleanRaster {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  scale: number;
}

type RGB = [number, number, number];

const dist2 = (a: RGB, b: RGB) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

function flatPalette(d: Uint8ClampedArray, w: number, h: number): RGB[] | null {
  const bins = new Map<number, number[]>();
  let flat = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      let diff = 0;
      for (const o of [-4, 4, -w * 4, w * 4]) {
        for (let c = 0; c < 3; c++) diff = Math.max(diff, Math.abs(d[i + c] - d[i + o + c]));
      }
      if (diff > 14) continue;
      flat++;
      const key = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
      const b = bins.get(key) ?? [0, 0, 0, 0];
      b[0]++; b[1] += d[i]; b[2] += d[i + 1]; b[3] += d[i + 2];
      bins.set(key, b);
    }
  }
  if (flat < w * h * 0.5) return null;
  const clusters: { c: RGB; n: number }[] = [];
  for (const b of [...bins.values()].sort((p, q) => q[0] - p[0])) {
    const c: RGB = [b[1] / b[0], b[2] / b[0], b[3] / b[0]];
    const near = clusters.find((k) => dist2(k.c, c) < 38 * 38);
    if (near) near.n += b[0];
    else clusters.push({ c, n: b[0] });
  }
  const min = Math.max(12, w * h * 0.0004);
  const pal = clusters.filter((k) => k.n >= min).map((k) => k.c);
  // Warna teks tipis sering tidak punya area rata: tambahkan warna yang
  // tidak bisa dijelaskan sebagai campuran dua warna palet.
  const extraMin = Math.max(8, w * h * 0.00012);
  while (pal.length >= 2 && pal.length <= 12) {
    const miss = new Map<number, number[]>();
    for (let i = 0; i < d.length; i += 4) {
      const v: RGB = [d[i], d[i + 1], d[i + 2]];
      if (residual(v, pal) < 40 * 40) continue;
      const key = ((v[0] >> 4) << 8) | ((v[1] >> 4) << 4) | (v[2] >> 4);
      const b = miss.get(key) ?? [0, 0, 0, 0];
      b[0]++; b[1] += v[0]; b[2] += v[1]; b[3] += v[2];
      miss.set(key, b);
    }
    const top = [...miss.values()].sort((p, q) => q[0] - p[0])[0];
    if (!top || top[0] < extraMin) break;
    pal.push([top[1] / top[0], top[2] / top[0], top[3] / top[0]]);
  }
  return pal.length >= 2 && pal.length <= 12 ? pal : null;
}

/** Jarak kuadrat ke campuran dua warna palet yang paling cocok. */
function residual(v: RGB, pal: RGB[]) {
  let best = Infinity;
  for (let i = 0; i < pal.length; i++) {
    const p = pal[i];
    best = Math.min(best, dist2(v, p));
    for (let j = i + 1; j < pal.length && best >= 40 * 40; j++) {
      const q = pal[j];
      const t = Math.min(1, Math.max(0,
        ((v[0] - p[0]) * (q[0] - p[0]) + (v[1] - p[1]) * (q[1] - p[1]) + (v[2] - p[2]) * (q[2] - p[2])) / dist2(p, q)));
      best = Math.min(best, dist2(v, [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])]));
    }
  }
  return best;
}

function cubic(p0: number, p1: number, p2: number, p3: number, t: number) {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}

function despeckleFlatInput(src: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  if (w < 3 || h < 3) return out;
  const rs = new Uint8Array(9);
  const gs = new Uint8Array(9);
  const bs = new Uint8Array(9);
  const sort9 = (arr: Uint8Array) => {
    for (let i = 1; i < 9; i++) {
      const v = arr[i];
      let j = i - 1;
      while (j >= 0 && arr[j] > v) {
        arr[j + 1] = arr[j];
        j--;
      }
      arr[j + 1] = v;
    }
  };
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const ci = (y * w + x) * 4;
      const cr = src[ci], cg = src[ci + 1], cb = src[ci + 2];
      let similar = 0;
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ni = ((y + dy) * w + (x + dx)) * 4;
          const nr = src[ni], ng = src[ni + 1], nb = src[ni + 2];
          rs[k] = nr; gs[k] = ng; bs[k] = nb; k++;
          if (dx !== 0 || dy !== 0) {
            const d2 = (nr - cr) ** 2 + (ng - cg) ** 2 + (nb - cb) ** 2;
            if (d2 <= 1024) similar++;
          }
        }
      }
      // Replace isolated JPEG ringing/mosquito specks (<= 2 matching neighbors) with 3x3 median
      if (similar <= 2) {
        sort9(rs); sort9(gs); sort9(bs);
        out[ci] = rs[4]; out[ci + 1] = gs[4]; out[ci + 2] = bs[4];
      }
    }
  }
  return out;
}

export function cleanFlatRaster(
  dRaw: Uint8ClampedArray,
  w: number,
  h: number,
  maxSide = 2400,
  gain = 1.15
): CleanRaster | null {
  for (let i = 3; i < dRaw.length; i += 4) if (dRaw[i] < 250) return null;
  const scale = Math.min(4, Math.floor(maxSide / Math.max(w, h)));
  if (scale < 2) return null;
  const d = despeckleFlatInput(dRaw, w, h);
  const pal = flatPalette(d, w, h);
  if (!pal) return null;

  const mask = new Uint16Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const c: RGB = [d[p * 4], d[p * 4 + 1], d[p * 4 + 2]];
    let best = 0;
    for (let k = 1; k < pal.length; k++) if (dist2(c, pal[k]) < dist2(c, pal[best])) best = k;
    mask[p] = 1 << best;
  }
  // Warna kandidat per piksel = warna yang hadir pada radius 2.
  const near = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -2; dx <= 2; dx++) m |= mask[yy * w + Math.min(w - 1, Math.max(0, x + dx))];
      }
      near[y * w + x] = m;
    }
  }

  const W = w * scale;
  const H = h * scale;
  const out = new Uint8ClampedArray(W * H * 4).fill(255);
  const at = (x: number, y: number, c: number) =>
    d[(Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4 + c];
  const v: RGB = [0, 0, 0];

  for (let Y = 0; Y < H; Y++) {
    const sy = (Y + 0.5) / scale - 0.5;
    const y0 = Math.floor(sy);
    for (let X = 0; X < W; X++) {
      const sx = (X + 0.5) / scale - 0.5;
      const x0 = Math.floor(sx);
      const m = near[Math.min(h - 1, Math.max(0, Math.round(sy))) * w + Math.min(w - 1, Math.max(0, Math.round(sx)))];
      const o = (Y * W + X) * 4;
      if ((m & (m - 1)) === 0) {
        const c = pal[31 - Math.clz32(m)];
        out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2];
        continue;
      }
      for (let c = 0; c < 3; c++) {
        const s00 = at(x0, y0, c);
        const s10 = at(x0 + 1, y0, c);
        const s01 = at(x0, y0 + 1, c);
        const s11 = at(x0 + 1, y0 + 1, c);
        const lo = Math.min(s00, s10, s01, s11);
        const hi = Math.max(s00, s10, s01, s11);
        const r = [-1, 0, 1, 2].map((j) =>
          cubic(at(x0 - 1, y0 + j, c), at(x0, y0 + j, c), at(x0 + 1, y0 + j, c), at(x0 + 2, y0 + j, c), sx - x0)
        );
        // Clamp Catmull-Rom to local 2x2 neighborhood to eliminate ringing overshoot shards
        v[c] = Math.min(hi, Math.max(lo, cubic(r[0], r[1], r[2], r[3], sy - y0)));
      }
      // Cari pasangan warna yang paling menjelaskan piksel campuran ini.
      let bestErr = Infinity;
      let a = 0;
      let b = 0;
      let t = 0;
      for (let i = 0; i < pal.length; i++) {
        if (!(m & (1 << i))) continue;
        for (let j = i + 1; j < pal.length; j++) {
          if (!(m & (1 << j))) continue;
          const p = pal[i];
          const q = pal[j];
          const len = dist2(p, q);
          const s = Math.min(1, Math.max(0,
            ((v[0] - p[0]) * (q[0] - p[0]) + (v[1] - p[1]) * (q[1] - p[1]) + (v[2] - p[2]) * (q[2] - p[2])) / len));
          const mix: RGB = [p[0] + s * (q[0] - p[0]), p[1] + s * (q[1] - p[1]), p[2] + s * (q[2] - p[2])];
          // Penalti kecil untuk pasangan yang berdekatan agar warna antara tidak dipilih.
          const err = dist2(v, mix);
          if (err < bestErr) { bestErr = err; a = i; b = j; t = s; }
        }
      }
      // Transisi ±1 piksel pada resolusi baru.
      const s = Math.min(1, Math.max(0, (t - 0.5) * scale * gain + 0.5));
      for (let c = 0; c < 3; c++) out[o + c] = pal[a][c] + s * (pal[b][c] - pal[a][c]);
    }
  }
  return { data: out, width: W, height: H, scale };
}
