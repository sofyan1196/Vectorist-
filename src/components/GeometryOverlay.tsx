import React from 'react';
import {
  normalizeGeometryEdit,
} from '../engine/geometryModel';
import {
  GeometryEditSettings,
  GeometryReport,
  PlanarShape,
  SymmetryReport,
} from '../engine/types';
import type { GeometrySection } from './GeometryPanel';

interface GeometryOverlayProps {
  width: number;
  height: number;
  shapes: PlanarShape[];
  symmetryReport?: SymmetryReport;
  geometryReport?: GeometryReport;
  geometryEdit?: GeometryEditSettings;
  section: GeometrySection;
}

export const GeometryOverlay: React.FC<GeometryOverlayProps> = ({
  width,
  height,
  shapes,
  symmetryReport,
  geometryReport,
  geometryEdit,
  section,
}) => {
  const edit = normalizeGeometryEdit(geometryEdit);
  const disabledKinds = new Set(edit.disabledPrimitiveKinds);
  const disabledIds = new Set(edit.disabledShapeIds);
  const activeGroups = new Set(edit.repeatedGroupIds);
  const shapeByRegion = new Map(shapes.map((s) => [s.regionId, s]));

  const showSymmetry =
    symmetryReport && (section === 'symmetry' || section === 'menu');
  const showRepeated =
    geometryReport && section === 'repeated';
  const showSimplified =
    geometryReport && (section === 'simplified' || section === 'menu');

  const symActive = edit.enabled && edit.symmetry.enabled;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      data-testid="geometry-overlay"
      className="absolute inset-0 w-full h-full pointer-events-none"
    >
      {/* Symmetry axes */}
      {showSymmetry && symmetryReport.hasHorizontal && (
        <line
          x1={symmetryReport.axisX}
          y1={0}
          x2={symmetryReport.axisX}
          y2={height}
          stroke={symActive && edit.symmetry.horizontal ? 'var(--color-path)' : '#6B6B6B'}
          strokeWidth={symActive && edit.symmetry.horizontal ? 1.8 : 1.15}
          strokeDasharray="6 4"
          vectorEffect="non-scaling-stroke"
          opacity={symActive && edit.symmetry.horizontal ? 0.95 : 0.6}
        />
      )}
      {showSymmetry && symmetryReport.hasVertical && (
        <line
          x1={0}
          y1={symmetryReport.axisY}
          x2={width}
          y2={symmetryReport.axisY}
          stroke={symActive && edit.symmetry.vertical ? '#0891B2' : '#6B6B6B'}
          strokeWidth={symActive && edit.symmetry.vertical ? 1.8 : 1.15}
          strokeDasharray="6 4"
          vectorEffect="non-scaling-stroke"
          opacity={symActive && edit.symmetry.vertical ? 0.95 : 0.6}
        />
      )}
      {showSymmetry &&
        (symmetryReport.hasHorizontal || symmetryReport.hasVertical) && (
          <circle
            cx={symmetryReport.axisX}
            cy={symmetryReport.axisY}
            r={3.5}
            fill={symActive ? 'var(--color-path)' : '#FFFFFF'}
            stroke={symActive ? '#FFFFFF' : '#6B6B6B'}
            strokeWidth={1.25}
            vectorEffect="non-scaling-stroke"
          />
        )}

      {/* Repeated shape groups */}
      {showRepeated &&
        geometryReport.repeatedGroups.map((group) => {
          const isEqualized = edit.enabled && activeGroups.has(group.id);
          return (
            <g key={group.id}>
              {group.regionIds.map((rid) => {
                const sh = shapeByRegion.get(rid);
                if (!sh) return null;
                const b = sh.outerLoop.bbox;
                const bw = Math.max(1, b.maxX - b.minX);
                const bh = Math.max(1, b.maxY - b.minY);
                return (
                  <rect
                    key={rid}
                    x={b.minX}
                    y={b.minY}
                    width={bw}
                    height={bh}
                    fill={isEqualized ? 'rgba(240, 180, 76, 0.14)' : 'rgba(255, 79, 160, 0.08)'}
                    stroke={isEqualized ? 'var(--color-warning)' : 'var(--color-path)'}
                    strokeWidth={isEqualized ? 1.75 : 1.15}
                    strokeDasharray={isEqualized ? undefined : '4 3'}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </g>
          );
        })}

      {/* Simplified primitives */}
      {showSimplified &&
        geometryReport.primitives.map((p) => {
          const isActive =
            edit.enabled &&
            !disabledKinds.has(p.kind) &&
            !disabledIds.has(p.regionId);
          const color = isActive ? 'var(--color-success)' : '#6B6B6B';
          const rot =
            Math.abs(p.rotationDeg) >= 0.25
              ? `rotate(${p.rotationDeg} ${p.cx} ${p.cy})`
              : undefined;
          const dash = isActive ? undefined : '4 3';

          return (
            <g key={`prim-${p.regionId}`} opacity={isActive ? 0.96 : 0.65}>
              {p.kind === 'circle' && (
                <>
                  <circle
                    cx={p.cx}
                    cy={p.cy}
                    r={p.rx}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth={2.8}
                    strokeOpacity={0.7}
                    strokeDasharray={dash}
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle
                    cx={p.cx}
                    cy={p.cy}
                    r={p.rx}
                    fill="none"
                    stroke={color}
                    strokeWidth={1.5}
                    strokeDasharray={dash}
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}
              {p.kind === 'ellipse' && (
                <>
                  <ellipse
                    cx={p.cx}
                    cy={p.cy}
                    rx={p.rx}
                    ry={p.ry}
                    transform={rot}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth={2.8}
                    strokeOpacity={0.7}
                    strokeDasharray={dash}
                    vectorEffect="non-scaling-stroke"
                  />
                  <ellipse
                    cx={p.cx}
                    cy={p.cy}
                    rx={p.rx}
                    ry={p.ry}
                    transform={rot}
                    fill="none"
                    stroke={color}
                    strokeWidth={1.5}
                    strokeDasharray={dash}
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}
              {p.kind === 'rounded_rect' && p.width && p.height && (
                <>
                  <rect
                    x={p.cx - p.width * 0.5}
                    y={p.cy - p.height * 0.5}
                    width={p.width}
                    height={p.height}
                    rx={p.cornerRadius && p.cornerRadius > 0.5 ? p.cornerRadius : undefined}
                    ry={p.cornerRadius && p.cornerRadius > 0.5 ? p.cornerRadius : undefined}
                    transform={rot}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth={2.8}
                    strokeOpacity={0.7}
                    strokeDasharray={dash}
                    vectorEffect="non-scaling-stroke"
                  />
                  <rect
                    x={p.cx - p.width * 0.5}
                    y={p.cy - p.height * 0.5}
                    width={p.width}
                    height={p.height}
                    rx={p.cornerRadius && p.cornerRadius > 0.5 ? p.cornerRadius : undefined}
                    ry={p.cornerRadius && p.cornerRadius > 0.5 ? p.cornerRadius : undefined}
                    transform={rot}
                    fill="none"
                    stroke={color}
                    strokeWidth={1.5}
                    strokeDasharray={dash}
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}
              {(p.kind === 'isosceles_triangle' ||
                p.kind === 'star' ||
                p.kind === 'd_shape') && (
                <>
                  <circle
                    cx={p.cx}
                    cy={p.cy}
                    r={Math.max(2, Math.max(p.rx, p.ry) * 0.45)}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth={2.6}
                    strokeOpacity={0.75}
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle
                    cx={p.cx}
                    cy={p.cy}
                    r={Math.max(2, Math.max(p.rx, p.ry) * 0.45)}
                    fill="none"
                    stroke={color}
                    strokeWidth={1.35}
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}
              {/* Center crosshair with crisp white backing */}
              <line
                x1={p.cx - 3.5}
                y1={p.cy}
                x2={p.cx + 3.5}
                y2={p.cy}
                stroke="#FFFFFF"
                strokeWidth={2.6}
                strokeOpacity={0.85}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={p.cx}
                y1={p.cy - 3.5}
                x2={p.cx}
                y2={p.cy + 3.5}
                stroke="#FFFFFF"
                strokeWidth={2.6}
                strokeOpacity={0.85}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={p.cx - 3.5}
                y1={p.cy}
                x2={p.cx + 3.5}
                y2={p.cy}
                stroke={color}
                strokeWidth={1.25}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={p.cx}
                y1={p.cy - 3.5}
                x2={p.cx}
                y2={p.cy + 3.5}
                stroke={color}
                strokeWidth={1.25}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
    </svg>
  );
};
