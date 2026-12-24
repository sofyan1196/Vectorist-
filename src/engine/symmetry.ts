import { PlanarShape, SymmetryReport } from './types';

function bboxCenter(b: { minX: number; minY: number; maxX: number; maxY: number }) {
  return { x: (b.minX + b.maxX) * 0.5, y: (b.minY + b.maxY) * 0.5 };
}

function areaRatio(a: number, b: number): number {
  const mx = Math.max(a, b, 1e-6);
  return Math.min(a, b) / mx;
}

/**
 * Quantitative symmetry modeling across Vector Graph faces (horizontal mirror,
 * vertical mirror, radial, and rotational order 2/3/4/5/6/8).
 * Strictly diagnostic/optional — never modifies asymmetric artwork.
 */
export function analyzeArtworkSymmetry(
  shapes: PlanarShape[],
  width: number,
  height: number
): SymmetryReport {
  const axisX = width * 0.5;
  const axisY = height * 0.5;

  if (shapes.length === 0) {
    return {
      horizontalScore: 0,
      verticalScore: 0,
      radialScore: 0,
      rotationalOrder: null,
      rotationalScore: 0,
      hasHorizontal: false,
      hasVertical: false,
      hasRadial: false,
      axisX,
      axisY,
      summary: 'Tidak ada bentuk terdeteksi',
    };
  }

  // Exclude full-bleed background canvas rectangles from symmetry bias when other shapes exist
  const imgArea = Math.max(1, width * height);
  const nonBg = shapes.filter((s) => !(s.depth === 0 && s.areaPx / imgArea > 0.72));
  const pool = nonBg.length >= 2 ? nonBg : shapes;

  const totalWeight = pool.reduce((acc, s) => acc + Math.max(1, s.areaPx), 0);
  const posTol = Math.max(3, Math.hypot(width, height) * 0.045);

  const matchScore = (transform: (x: number, y: number) => { x: number; y: number }): number => {
    let matchedWeight = 0;
    for (const sh of pool) {
      const c = bboxCenter(sh.outerLoop.bbox);
      const t = transform(c.x, c.y);
      let bestSim = 0;
      for (const other of pool) {
        if (other.colorHex !== sh.colorHex) continue;
        const oc = bboxCenter(other.outerLoop.bbox);
        const dist = Math.hypot(oc.x - t.x, oc.y - t.y);
        if (dist <= posTol) {
          const posSim = 1 - dist / posTol;
          const aSim = areaRatio(sh.areaPx, other.areaPx);
          const sim = posSim * 0.6 + aSim * 0.4;
          if (sim > bestSim) bestSim = sim;
        }
      }
      if (bestSim >= 0.55) {
        matchedWeight += Math.max(1, sh.areaPx) * bestSim;
      }
    }
    return Math.min(1, matchedWeight / Math.max(1, totalWeight));
  };

  // Horizontal mirror symmetry (left <-> right across vertical line x = axisX)
  const horizontalScore = Number(
    matchScore((x, y) => ({ x: 2 * axisX - x, y })).toFixed(3)
  );
  // Vertical mirror symmetry (top <-> bottom across horizontal line y = axisY)
  const verticalScore = Number(
    matchScore((x, y) => ({ x, y: 2 * axisY - y })).toFixed(3)
  );

  // Check rotational symmetry orders 2, 3, 4, 5, 6, 8
  let bestOrder: number | null = null;
  let bestRotScore = 0;
  for (const order of [2, 3, 4, 5, 6, 8]) {
    const angle = (Math.PI * 2) / order;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const s = matchScore((x, y) => {
      const dx = x - axisX;
      const dy = y - axisY;
      return {
        x: axisX + dx * cosA - dy * sinA,
        y: axisY + dx * sinA + dy * cosA,
      };
    });
    if (s > bestRotScore) {
      bestRotScore = s;
      bestOrder = order;
    }
  }

  const radialPrimitives = pool.filter(
    (s) => s.parameterized?.kind === 'circle' || s.parameterized?.kind === 'star'
  );
  const primitiveRadialScore =
    radialPrimitives.length > 0
      ? Math.min(1, 0.55 + 0.15 * Math.min(3, radialPrimitives.length))
      : 0;
  const radialScore = Number(Math.max(bestRotScore, primitiveRadialScore).toFixed(3));
  const rotationalScore = Number(bestRotScore.toFixed(3));

  const hasHorizontal = horizontalScore >= 0.72;
  const hasVertical = verticalScore >= 0.72;
  const hasRadial = bestRotScore >= 0.72 || radialPrimitives.some((p) => {
    const d = Math.hypot(p.parameterized!.cx - axisX, p.parameterized!.cy - axisY);
    return d <= Math.max(width, height) * 0.08;
  });

  let summary = 'Komposisi Asimetris Organik';
  if (hasHorizontal && hasVertical && bestRotScore >= 0.72 && bestOrder) {
    summary = `Simetri Cermin Ganda & Rotasional (${bestOrder}×)`;
  } else if (hasHorizontal && hasVertical) {
    summary = 'Simetri Cermin Ganda (Horizontal & Vertikal)';
  } else if (hasHorizontal) {
    summary = `Simetri Cermin Horizontal (${Math.round(horizontalScore * 100)}%)`;
  } else if (hasVertical) {
    summary = `Simetri Cermin Vertikal (${Math.round(verticalScore * 100)}%)`;
  } else if (bestRotScore >= 0.72 && bestOrder) {
    summary = `Simetri Rotasional (${bestOrder}× · ${Math.round(bestRotScore * 100)}%)`;
  } else if (hasRadial) {
    summary = 'Simetri Radial Lokal pada Primitif';
  }

  return {
    horizontalScore,
    verticalScore,
    radialScore,
    rotationalOrder: bestRotScore >= 0.72 ? bestOrder : null,
    rotationalScore,
    hasHorizontal,
    hasVertical,
    hasRadial,
    axisX,
    axisY,
    summary,
  };
}
