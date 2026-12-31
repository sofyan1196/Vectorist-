import { Point2D } from './types';

export interface CenterlineStroke {
  id: number;
  points: Point2D[];
  isClosed: boolean;
  strokeWidth: number;
  colorHex: string;
}

export interface CenterlineResult {
  strokes: CenterlineStroke[];
  medianStrokeWidth: number;
  svg: string;
  dxf: string;
}

function fmt(n: number, decimals = 2): string {
  const f = decimals === 1 ? 10 : decimals === 3 ? 1000 : 100;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? '0' : String(r);
}

/**
 * Extracts a binary foreground ink mask (1 = ink stroke, 0 = background)
 * using Otsu luminance thresholding on opaque pixels, plus handles transparent PNG line art.
 */
export function buildInkMask(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { mask: Uint8Array; inkColorHex: string } {
  const n = width * height;
  const mask = new Uint8Array(n);

  let transparentCount = 0;
  const hist = new Uint32Array(256);
  let opaqueCount = 0;
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3];
    if (a < 100) {
      transparentCount++;
    } else {
      const lum = Math.round(
        0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
      );
      hist[lum]++;
      opaqueCount++;
    }
  }

  let threshold = 155;
  if (transparentCount > n * 0.15 && opaqueCount > 0) {
    // Transparent PNG ink artwork: any sufficiently opaque pixel is ink
    let sr = 0, sg = 0, sb = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      if (data[i * 4 + 3] >= 110) {
        mask[i] = 1;
        sr += data[i * 4];
        sg += data[i * 4 + 1];
        sb += data[i * 4 + 2];
        cnt++;
      }
    }
    const hex = cnt > 0
      ? `#${[sr / cnt, sg / cnt, sb / cnt].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0').toUpperCase()).join('')}`
      : '#0F172A';
    return { mask, inkColorHex: hex };
  }

  // Otsu threshold across opaque pixels
  if (opaqueCount > 0) {
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sumB = 0;
    let wB = 0;
    let maxVar = -1;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = opaqueCount - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        threshold = t;
      }
    }
  }

  // Detect whether foreground ink is darker (common) or lighter than background
  let darkCnt = 0;
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3];
    if (a < 100) continue;
    const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    if (lum <= threshold) darkCnt++;
  }
  const inkIsDark = darkCnt <= opaqueCount * 0.55;

  let sr = 0, sg = 0, sb = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3];
    if (a < 100) continue;
    const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    const isInk = inkIsDark ? lum <= threshold : lum > threshold;
    if (isInk) {
      mask[i] = 1;
      sr += data[i * 4];
      sg += data[i * 4 + 1];
      sb += data[i * 4 + 2];
      cnt++;
    }
  }

  const hex = cnt > 0
    ? `#${[sr / cnt, sg / cnt, sb / cnt].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0').toUpperCase()).join('')}`
    : '#0F172A';
  return { mask, inkColorHex: hex };
}

/**
 * Two-pass Chamfer 3-4 distance transform returning distance from nearest background pixel.
 */
function computeDistanceTransform(
  mask: Uint8Array,
  width: number,
  height: number
): Float32Array {
  const n = width * height;
  const dist = new Float32Array(n);
  const INF = 1e6;
  for (let i = 0; i < n; i++) {
    dist[i] = mask[i] ? INF : 0;
  }

  // Forward pass
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[i - 1] + 1);
      if (y > 0) {
        d = Math.min(d, dist[i - width] + 1);
        if (x > 0) d = Math.min(d, dist[i - width - 1] + 1.414);
        if (x + 1 < width) d = Math.min(d, dist[i - width + 1] + 1.414);
      }
      dist[i] = d;
    }
  }

  // Backward pass
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x + 1 < width) d = Math.min(d, dist[i + 1] + 1);
      if (y + 1 < height) {
        d = Math.min(d, dist[i + width] + 1);
        if (x + 1 < width) d = Math.min(d, dist[i + width + 1] + 1.414);
        if (x > 0) d = Math.min(d, dist[i + width - 1] + 1.414);
      }
      dist[i] = d;
    }
  }

  return dist;
}

/**
 * Zhang-Suen parallel iterative thinning algorithm reducing binary foreground
 * shapes into a topology-preserving 1-pixel medial-axis skeleton.
 */
export function zhangSuenThin(
  srcMask: Uint8Array,
  width: number,
  height: number,
  maxIterations = 120
): Uint8Array {
  const img = new Uint8Array(srcMask);
  const toClear: number[] = [];

  for (let iter = 0; iter < maxIterations; iter++) {
    let changed = false;

    for (let step = 0; step < 2; step++) {
      toClear.length = 0;
      for (let y = 1; y < height - 1; y++) {
        const row = y * width;
        for (let x = 1; x < width - 1; x++) {
          const i = row + x;
          if (!img[i]) continue;

          // P2..P9 clockwise starting North
          const p2 = img[i - width];
          const p3 = img[i - width + 1];
          const p4 = img[i + 1];
          const p5 = img[i + width + 1];
          const p6 = img[i + width];
          const p7 = img[i + width - 1];
          const p8 = img[i - 1];
          const p9 = img[i - width - 1];

          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (B < 2 || B > 6) continue;

          let A = 0;
          if (p2 === 0 && p3 === 1) A++;
          if (p3 === 0 && p4 === 1) A++;
          if (p4 === 0 && p5 === 1) A++;
          if (p5 === 0 && p6 === 1) A++;
          if (p6 === 0 && p7 === 1) A++;
          if (p7 === 0 && p8 === 1) A++;
          if (p8 === 0 && p9 === 1) A++;
          if (p9 === 0 && p2 === 1) A++;
          if (A !== 1) continue;

          if (step === 0) {
            if (p2 * p4 * p6 !== 0) continue;
            if (p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0) continue;
            if (p2 * p6 * p8 !== 0) continue;
          }

          toClear.push(i);
        }
      }

      if (toClear.length > 0) {
        for (const idx of toClear) img[idx] = 0;
        changed = true;
      }
    }

    if (!changed) break;
  }

  return img;
}

function perpDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function rdpSimplify(pts: Point2D[], epsilon: number): Point2D[] {
  if (pts.length <= 2) return pts;
  let maxDist = -1;
  let maxIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDistance(pts[i], pts[0], pts[pts.length - 1]);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(pts.slice(0, maxIdx + 1), epsilon);
    const right = rdpSimplify(pts.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [pts[0], pts[pts.length - 1]];
}

const NEIGHBORS_8: Array<[number, number]> = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

function extractSkeletonChains(
  skel: Uint8Array,
  dist: Float32Array,
  width: number,
  height: number,
  simplifyTol: number,
  inkColorHex: string
): CenterlineStroke[] {
  const n = width * height;
  const degree = new Uint8Array(n);
  const edgeKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const visitedEdges = new Set<string>();

  const getNeighbors = (idx: number): number[] => {
    const x = idx % width;
    const y = (idx - x) / width;
    const list: number[] = [];
    for (const [dx, dy] of NEIGHBORS_8) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const ni = ny * width + nx;
      if (skel[ni]) list.push(ni);
    }
    return list;
  };

  const seeds: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!skel[i]) continue;
    const nb = getNeighbors(i);
    degree[i] = nb.length;
    if (nb.length === 1 || nb.length >= 3) seeds.push(i);
  }

  const strokes: CenterlineStroke[] = [];
  let nextId = 1;

  const walkChain = (startIdx: number, nextIdx: number): CenterlineStroke | null => {
    const ek0 = edgeKey(startIdx, nextIdx);
    if (visitedEdges.has(ek0)) return null;

    const rawIdx: number[] = [startIdx, nextIdx];
    visitedEdges.add(ek0);
    let prev = startIdx;
    let curr = nextIdx;

    for (let guard = 0; guard < n; guard++) {
      if (degree[curr] !== 2) break;
      const nbs = getNeighbors(curr);
      const forward = nbs.find((nb) => nb !== prev && !visitedEdges.has(edgeKey(curr, nb)));
      if (forward === undefined) break;
      visitedEdges.add(edgeKey(curr, forward));
      rawIdx.push(forward);
      prev = curr;
      curr = forward;
      if (curr === startIdx) break;
    }

    if (rawIdx.length < 5) return null;

    const isClosed = rawIdx[0] === rawIdx[rawIdx.length - 1];
    const startDeg = degree[rawIdx[0]];
    const endDeg = degree[rawIdx[rawIdx.length - 1]];

    // Average local stroke width = 2 * mean distance transform along chain
    const widths = rawIdx.map((idx) => Math.max(0.5, dist[idx] * 2));
    widths.sort((a, b) => a - b);
    const strokeWidth = widths[Math.floor(widths.length * 0.5)] || 1.5;

    // Prune short dead-end spur twigs caused by pixel bumps or serif corners
    const isJunctionSpur =
      !isClosed && ((startDeg >= 3 && endDeg === 1) || (startDeg === 1 && endDeg >= 3));
    if (isJunctionSpur && rawIdx.length < Math.max(8, Math.round(strokeWidth * 1.8))) {
      return null;
    }

    const pts: Point2D[] = rawIdx.map((idx) => ({
      x: (idx % width) + 0.5,
      y: Math.floor(idx / width) + 0.5,
    }));

    const simplified = rdpSimplify(pts, Math.max(0.35, simplifyTol));
    if (simplified.length < 2) return null;

    return {
      id: nextId++,
      points: simplified,
      isClosed,
      strokeWidth: Number(strokeWidth.toFixed(2)),
      colorHex: inkColorHex,
    };
  };

  // Start from endpoints & junctions first
  for (const s of seeds) {
    for (const nb of getNeighbors(s)) {
      const ch = walkChain(s, nb);
      if (ch) strokes.push(ch);
    }
  }

  // Remaining unvisited isolated closed loops (all degree == 2)
  for (let i = 0; i < n; i++) {
    if (!skel[i] || degree[i] !== 2) continue;
    for (const nb of getNeighbors(i)) {
      const ch = walkChain(i, nb);
      if (ch) strokes.push(ch);
    }
  }

  return mergeCollinearChains(strokes);
}

function chainLength(pts: Point2D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

function endpointDir(pts: Point2D[], atEnd: boolean): Point2D {
  const n = pts.length;
  if (n < 2) return { x: 1, y: 0 };
  const origin = atEnd ? pts[n - 1] : pts[0];
  let ref = atEnd ? pts[n - 2] : pts[1];
  // Walk back/forward up to ~10px so tangent ignores local 1px skeleton wobble
  let acc = Math.hypot(ref.x - origin.x, ref.y - origin.y);
  if (atEnd) {
    for (let i = n - 3; i >= 0 && acc < 10; i--) {
      ref = pts[i];
      acc = Math.hypot(ref.x - origin.x, ref.y - origin.y);
    }
  } else {
    for (let i = 2; i < n && acc < 10; i++) {
      ref = pts[i];
      acc = Math.hypot(ref.x - origin.x, ref.y - origin.y);
    }
  }
  const dx = origin.x - ref.x;
  const dy = origin.y - ref.y;
  const m = Math.hypot(dx, dy);
  return m > 1e-6 ? { x: dx / m, y: dy / m } : { x: 1, y: 0 };
}

/**
 * Reconnects open skeleton chains meeting at junctions (or <= 2.8px apart) when their
 * directions continue smoothly (dot >= 0.72), preventing concentric rings and stems
 * from shattering into hundreds of short dashed fragments.
 */
function mergeCollinearChains(input: CenterlineStroke[]): CenterlineStroke[] {
  const chains: CenterlineStroke[] = input.map((s) => ({
    ...s,
    points: s.points.map((p) => ({ ...p })),
  }));
  const maxJoinDist = 2.8;
  const minContinueDot = 0.72; // <= ~44 deg turn

  let merged = true;
  let guard = 0;
  while (merged && guard < chains.length * 2) {
    merged = false;
    guard++;
    let bestI = -1;
    let bestJ = -1;
    let bestEndI = true;
    let bestEndJ = false;
    let bestScore = -Infinity;

    for (let i = 0; i < chains.length; i++) {
      const a = chains[i];
      if (a.isClosed || a.points.length < 2) continue;
      for (let j = i + 1; j < chains.length; j++) {
        const b = chains[j];
        if (b.isClosed || b.points.length < 2) continue;
        const combos: Array<[boolean, boolean]> = [
          [true, false],
          [true, true],
          [false, false],
          [false, true],
        ];
        for (const [endA, endB] of combos) {
          const pA = endA ? a.points[a.points.length - 1] : a.points[0];
          const pB = endB ? b.points[b.points.length - 1] : b.points[0];
          const d = Math.hypot(pA.x - pB.x, pA.y - pB.y);
          if (d > maxJoinDist) continue;
          // Direction arriving into junction from A should align with direction leaving junction along B
          const dirA = endpointDir(a.points, endA);
          const dirBOut = endpointDir(b.points, endB);
          const align = -(dirA.x * dirBOut.x + dirA.y * dirBOut.y);
          if (align < minContinueDot) continue;
          const score = align - d * 0.08;
          if (score > bestScore) {
            bestScore = score;
            bestI = i;
            bestJ = j;
            bestEndI = endA;
            bestEndJ = endB;
          }
        }
      }
    }

    if (bestI >= 0 && bestJ >= 0) {
      const a = chains[bestI];
      const b = chains[bestJ];
      const ptsA = bestEndI ? a.points : [...a.points].reverse();
      const ptsB = bestEndJ ? [...b.points].reverse() : b.points;
      const tailA = ptsA[ptsA.length - 1];
      const headB = ptsB[0];
      const joinPts =
        Math.hypot(tailA.x - headB.x, tailA.y - headB.y) <= 0.75
          ? [...ptsA, ...ptsB.slice(1)]
          : [...ptsA, ...ptsB];
      const lenA = chainLength(ptsA);
      const lenB = chainLength(ptsB);
      const wAvg = (a.strokeWidth * lenA + b.strokeWidth * lenB) / Math.max(1, lenA + lenB);
      const first = joinPts[0];
      const last = joinPts[joinPts.length - 1];
      const isClosed =
        joinPts.length >= 6 && Math.hypot(first.x - last.x, first.y - last.y) <= maxJoinDist;
      chains[bestI] = {
        id: a.id,
        points: isClosed ? [...joinPts, { ...first }] : joinPts,
        isClosed,
        strokeWidth: Number(wAvg.toFixed(2)),
        colorHex: a.colorHex,
      };
      chains.splice(bestJ, 1);
      merged = true;
    }
  }

  // Drop tiny disconnected orphan stubs that are shorter than ~1x their own thickness
  const filtered = chains.filter((s) => {
    if (s.isClosed) return true;
    const len = chainLength(s.points);
    return len >= Math.max(6, Math.min(14, s.strokeWidth * 0.9));
  });

  const out = filtered.length > 0 ? filtered : chains;
  return out.map((s, idx) => ({ ...s, id: idx + 1 }));
}

/**
 * Converts an open/closed polyline into a smooth Catmull-Rom → Cubic Bézier SVG path string.
 */
function strokeToSvgPathD(stroke: CenterlineStroke, decimals = 2): string {
  const pts = stroke.points;
  if (pts.length < 2) return '';
  if (pts.length === 2) {
    return `M ${fmt(pts[0].x, decimals)} ${fmt(pts[0].y, decimals)} L ${fmt(pts[1].x, decimals)} ${fmt(pts[1].y, decimals)}`;
  }

  const tension = 0.2;
  const parts: string[] = [`M ${fmt(pts[0].x, decimals)} ${fmt(pts[0].y, decimals)}`];
  const count = pts.length;
  for (let i = 0; i < count - 1; i++) {
    const p0 = i === 0 ? pts[0] : pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = i + 2 < count ? pts[i + 2] : pts[count - 1];

    const c1x = p1.x + (p2.x - p0.x) * tension;
    const c1y = p1.y + (p2.y - p0.y) * tension;
    const c2x = p2.x - (p3.x - p1.x) * tension;
    const c2y = p2.y - (p3.y - p1.y) * tension;
    parts.push(
      `C ${fmt(c1x, decimals)} ${fmt(c1y, decimals)} ${fmt(c2x, decimals)} ${fmt(c2y, decimals)} ${fmt(p2.x, decimals)} ${fmt(p2.y, decimals)}`
    );
  }
  if (stroke.isClosed) parts.push('Z');
  return parts.join(' ');
}

function strokesToDxf(strokes: CenterlineStroke[], height: number): string {
  const lines: string[] = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    'AC1015',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];
  for (const s of strokes) {
    for (let i = 0; i < s.points.length - 1; i++) {
      const a = s.points[i];
      const b = s.points[i + 1];
      lines.push(
        '0',
        'LINE',
        '8',
        'CENTERLINE',
        '10',
        fmt(a.x, 3),
        '20',
        fmt(height - a.y, 3),
        '30',
        '0.0',
        '11',
        fmt(b.x, 3),
        '21',
        fmt(height - b.y, 3),
        '31',
        '0.0'
      );
    }
  }
  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}

/**
 * Full Centerline Tracing pipeline for sketches, signatures, calligraphy, and CAD drawings.
 */
export function traceCenterlineStrokes(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options: { simplifyTolerance?: number; decimals?: number } = {}
): CenterlineResult {
  const { mask, inkColorHex } = buildInkMask(data, width, height);
  const dist = computeDistanceTransform(mask, width, height);
  const skel = zhangSuenThin(mask, width, height);
  const strokes = extractSkeletonChains(
    skel,
    dist,
    width,
    height,
    options.simplifyTolerance ?? 0.65,
    inkColorHex
  );

  const widths = strokes.map((s) => s.strokeWidth).sort((a, b) => a - b);
  const medianStrokeWidth =
    widths.length > 0 ? widths[Math.floor(widths.length * 0.5)] : 1.5;

  const decimals = options.decimals ?? 2;
  const svgLines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `  <g id="centerline-strokes" fill="none" stroke="${inkColorHex}" stroke-linecap="round" stroke-linejoin="round" data-mode="centerline">`,
  ];
  for (const s of strokes) {
    const d = strokeToSvgPathD(s, decimals);
    if (!d) continue;
    svgLines.push(
      `    <path d="${d}" stroke-width="${fmt(s.strokeWidth, 2)}" data-stroke-id="${s.id}" />`
    );
  }
  svgLines.push('  </g>', '</svg>');

  return {
    strokes,
    medianStrokeWidth,
    svg: svgLines.join('\n'),
    dxf: strokesToDxf(strokes, height),
  };
}
