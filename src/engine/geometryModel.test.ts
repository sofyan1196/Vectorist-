import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyGeometryOverrides,
  buildGeometryReport,
  DEFAULT_GEOMETRY_EDIT,
  detectRepeatedShapeGroups,
  isDefaultGeometryEdit,
} from './geometryModel';
import {
  DEFAULT_CONFIG,
  PlanarShape,
  SymmetryReport,
  VectorizerConfig,
} from './types';
import { vectorizeImageData } from './vectorizer';

function makeCanvasBuffer(
  width: number,
  height: number,
  bg: [number, number, number, number] = [255, 255, 255, 255]
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    buf[o] = bg[0];
    buf[o + 1] = bg[1];
    buf[o + 2] = bg[2];
    buf[o + 3] = bg[3];
  }
  return buf;
}

function drawCircle(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  r: number,
  color: [number, number, number, number]
): void {
  const minX = Math.max(0, Math.floor(cx - r - 1));
  const maxX = Math.min(width - 1, Math.ceil(cx + r + 1));
  const minY = Math.max(0, Math.floor(cy - r - 1));
  const maxY = Math.min(height - 1, Math.ceil(cy + r + 1));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) {
        const o = (y * width + x) * 4;
        buf[o] = color[0];
        buf[o + 1] = color[1];
        buf[o + 2] = color[2];
        buf[o + 3] = color[3];
      }
    }
  }
}

function drawRoundedRect(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  color: [number, number, number, number]
): void {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(height, Math.ceil(y0 + h)); y++) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, Math.ceil(x0 + w)); x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const ix = Math.max(x0 + r, Math.min(x0 + w - r, px));
      const iy = Math.max(y0 + r, Math.min(y0 + h - r, py));
      if (Math.hypot(px - ix, py - iy) <= r) {
        const o = (y * width + x) * 4;
        buf[o] = color[0];
        buf[o + 1] = color[1];
        buf[o + 2] = color[2];
        buf[o + 3] = color[3];
      }
    }
  }
}

function makeCircleShape(
  regionId: number,
  cx: number,
  cy: number,
  r: number,
  colorHex = '#2563EBFF',
  isBg = false
): PlanarShape {
  return {
    id: regionId,
    regionId,
    colorHex,
    areaPx: Math.PI * r * r,
    outerLoop: {
      edgeRefs: [],
      areaSigned: Math.PI * r * r,
      bbox: { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r },
    },
    holeLoops: [],
    parameterized: {
      kind: 'circle',
      cx,
      cy,
      rx: r,
      ry: r,
      rotationDeg: 0,
      confidence: 0.98,
    },
    parentRegionId: null,
    isBackgroundCandidate: isBg,
    depth: isBg ? 0 : 1,
  };
}

function makeSymmetry(
  hasHorizontal: boolean,
  hasVertical: boolean,
  axisX = 100,
  axisY = 100
): SymmetryReport {
  return {
    horizontalScore: hasHorizontal ? 0.95 : 0.2,
    verticalScore: hasVertical ? 0.95 : 0.2,
    radialScore: 0.2,
    rotationalOrder: null,
    rotationalScore: 0.2,
    hasHorizontal,
    hasVertical,
    hasRadial: false,
    axisX,
    axisY,
    summary: 'Simetri uji',
  };
}

test('isDefaultGeometryEdit identifies undefined and default settings accurately', () => {
  assert.equal(isDefaultGeometryEdit(undefined), true);
  assert.equal(isDefaultGeometryEdit(DEFAULT_GEOMETRY_EDIT), true);
  assert.equal(
    isDefaultGeometryEdit({ ...DEFAULT_GEOMETRY_EDIT, enabled: false }),
    false
  );
  assert.equal(
    isDefaultGeometryEdit({
      ...DEFAULT_GEOMETRY_EDIT,
      disabledPrimitiveKinds: ['circle'],
    }),
    false
  );
});

test('default geometry_edit produces identical SVG and DXF output', () => {
  const w = 160;
  const h = 120;
  const buf = makeCanvasBuffer(w, h);
  drawCircle(buf, w, h, 45, 60, 26, [37, 99, 235, 255]);
  drawRoundedRect(buf, w, h, 90, 34, 52, 52, 8, [220, 38, 38, 255]);

  const baseConfig: VectorizerConfig = {
    ...DEFAULT_CONFIG,
    geometry_edit: undefined,
  };
  const explicitDefault: VectorizerConfig = {
    ...DEFAULT_CONFIG,
    geometry_edit: {
      enabled: true,
      symmetry: { enabled: false, horizontal: true, vertical: true },
      repeatedGroupIds: [],
      disabledPrimitiveKinds: [],
      disabledShapeIds: [],
    },
  };

  const rBase = vectorizeImageData(buf, w, h, baseConfig);
  const rDefault = vectorizeImageData(buf, w, h, explicitDefault);

  assert.equal(rDefault.svg, rBase.svg);
  assert.equal(rDefault.dxf, rBase.dxf);
  assert.ok((rBase.geometryReport?.primitives.length ?? 0) >= 2);
});

test('enabled=false clears parameterized shapes in output while preserving geometryReport', () => {
  const w = 160;
  const h = 120;
  const buf = makeCanvasBuffer(w, h);
  drawCircle(buf, w, h, 45, 60, 26, [37, 99, 235, 255]);
  drawRoundedRect(buf, w, h, 90, 34, 52, 52, 8, [220, 38, 38, 255]);

  const res = vectorizeImageData(buf, w, h, {
    ...DEFAULT_CONFIG,
    geometry_edit: {
      enabled: false,
      symmetry: { enabled: false, horizontal: true, vertical: true },
      repeatedGroupIds: [],
      disabledPrimitiveKinds: [],
      disabledShapeIds: [],
    },
  });

  assert.equal(res.stats.parameterizedCount, 0);
  assert.ok(!res.svg.includes('<circle '));
  assert.ok(!res.svg.includes('<rect '));
  assert.ok((res.geometryReport?.primitives.length ?? 0) >= 2);
});

test('disabledPrimitiveKinds disables only chosen primitive kind', () => {
  const w = 160;
  const h = 120;
  const buf = makeCanvasBuffer(w, h);
  drawCircle(buf, w, h, 45, 60, 26, [37, 99, 235, 255]);
  drawRoundedRect(buf, w, h, 90, 34, 52, 52, 8, [220, 38, 38, 255]);

  const res = vectorizeImageData(buf, w, h, {
    ...DEFAULT_CONFIG,
    geometry_edit: {
      enabled: true,
      symmetry: { enabled: false, horizontal: true, vertical: true },
      repeatedGroupIds: [],
      disabledPrimitiveKinds: ['circle'],
      disabledShapeIds: [],
    },
  });

  assert.ok(!res.svg.includes('<circle '));
  assert.ok(res.svg.includes('<rect '));
  assert.equal(
    res.geometryReport?.primitives.some((p) => p.kind === 'circle'),
    true
  );
});

test('detectRepeatedShapeGroups groups matching circles and ignores background rects', () => {
  const bg: PlanarShape = {
    id: 0,
    regionId: 0,
    colorHex: '#FFFFFFFF',
    areaPx: 200 * 200,
    outerLoop: {
      edgeRefs: [],
      areaSigned: 40000,
      bbox: { minX: 0, minY: 0, maxX: 200, maxY: 200 },
    },
    holeLoops: [],
    parameterized: null,
    parentRegionId: null,
    isBackgroundCandidate: true,
    depth: 0,
  };
  const bg2: PlanarShape = { ...bg, id: 10, regionId: 10 };
  const c1 = makeCircleShape(1, 40, 100, 14);
  const c2 = makeCircleShape(2, 100, 100, 15);
  const c3 = makeCircleShape(3, 160, 100, 13);
  const unique = makeCircleShape(4, 100, 40, 24, '#DC2626FF');

  const groups = detectRepeatedShapeGroups([bg, bg2, c1, c2, c3, unique], 200, 200);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].regionIds, [1, 2, 3]);
  assert.equal(groups[0].kind, 'circle');
});

test('enabling a repeated group equalizes circle radii to median', () => {
  const shapes = [
    makeCircleShape(1, 40, 100, 14),
    makeCircleShape(2, 100, 100, 15),
    makeCircleShape(3, 160, 100, 13),
  ];
  const sym = makeSymmetry(false, false);
  const report = buildGeometryReport(shapes, sym, 200, 200);
  assert.equal(report.repeatedGroups.length, 1);

  applyGeometryOverrides(shapes, sym, report, 200, 200, {
    enabled: true,
    symmetry: { enabled: false, horizontal: true, vertical: true },
    repeatedGroupIds: [report.repeatedGroups[0].id],
    disabledPrimitiveKinds: [],
    disabledShapeIds: [],
  });

  assert.equal(shapes[0].parameterized?.rx, 14);
  assert.equal(shapes[1].parameterized?.rx, 14);
  assert.equal(shapes[2].parameterized?.rx, 14);
});

test('per-axis symmetry snap honors horizontal and vertical toggles independently', () => {
  const s1 = makeCircleShape(1, 101.8, 98.4, 15);
  const sym = makeSymmetry(true, true, 100, 100);
  const report = buildGeometryReport([s1], sym, 200, 200);

  applyGeometryOverrides([s1], sym, report, 200, 200, {
    enabled: true,
    symmetry: { enabled: true, horizontal: true, vertical: false },
    repeatedGroupIds: [],
    disabledPrimitiveKinds: [],
    disabledShapeIds: [],
  });

  assert.equal(s1.parameterized?.cx, 100);
  assert.equal(s1.parameterized?.cy, 98.4);

  const s2 = makeCircleShape(2, 101.8, 98.4, 15);
  applyGeometryOverrides([s2], sym, report, 200, 200, {
    enabled: true,
    symmetry: { enabled: true, horizontal: false, vertical: true },
    repeatedGroupIds: [],
    disabledPrimitiveKinds: [],
    disabledShapeIds: [],
  });

  assert.equal(s2.parameterized?.cx, 101.8);
  assert.equal(s2.parameterized?.cy, 100);
});
