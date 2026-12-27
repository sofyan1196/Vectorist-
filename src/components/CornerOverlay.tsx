import React, { useRef, useState } from 'react';
import { CORNER_KAPPA, CornerMarker } from '../engine/cornerModel';
import { Point2D } from '../engine/types';

interface CornerOverlayProps {
  width: number;
  height: number;
  zoom: number;
  markers: CornerMarker[];
  onToggleCornerType: (marker: CornerMarker) => void;
  onResetCorner: (marker: CornerMarker) => void;
  onCommitCornerRadius: (marker: CornerMarker, radius: number) => void;
}

interface DragState {
  markerId: string;
  pointerId: number;
  marker: CornerMarker;
  startClientX: number;
  startClientY: number;
  moved: boolean;
  previewRadius: number;
}

function computePreviewFillet(
  marker: CornerMarker,
  d: number
): { pEnter: Point2D; cp1: Point2D; cp2: Point2D; pExit: Point2D; mid: Point2D } {
  const safeD = Math.max(0.1, Math.min(d, Math.max(0.1, marker.maxRadius)));
  const pEnter: Point2D = {
    x: marker.apex.x + marker.armInDir.x * safeD,
    y: marker.apex.y + marker.armInDir.y * safeD,
  };
  const pExit: Point2D = {
    x: marker.apex.x + marker.armOutDir.x * safeD,
    y: marker.apex.y + marker.armOutDir.y * safeD,
  };
  const cp1: Point2D = {
    x: pEnter.x + (marker.apex.x - pEnter.x) * CORNER_KAPPA,
    y: pEnter.y + (marker.apex.y - pEnter.y) * CORNER_KAPPA,
  };
  const cp2: Point2D = {
    x: pExit.x + (marker.apex.x - pExit.x) * CORNER_KAPPA,
    y: pExit.y + (marker.apex.y - pExit.y) * CORNER_KAPPA,
  };
  // Cubic midpoint at t = 0.5
  const mid: Point2D = {
    x: 0.125 * pEnter.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * pExit.x,
    y: 0.125 * pEnter.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * pExit.y,
  };
  return { pEnter, cp1, cp2, pExit, mid };
}

function computeRadiusFromPointer(
  marker: CornerMarker,
  pt: Point2D
): number {
  const bx = marker.armInDir.x + marker.armOutDir.x;
  const by = marker.armInDir.y + marker.armOutDir.y;
  const bLen = Math.hypot(bx, by);
  if (bLen < 1e-5) {
    return Math.max(
      0,
      Math.min(
        marker.maxRadius,
        Math.hypot(pt.x - marker.apex.x, pt.y - marker.apex.y)
      )
    );
  }
  const ux = bx / bLen;
  const uy = by / bLen;
  const vx = pt.x - marker.apex.x;
  const vy = pt.y - marker.apex.y;
  const projAlongBisector = vx * ux + vy * uy;
  // Estimate relationship between cubic midpoint setback along bisector and trim distance d:
  // mid = apex + (0.125 + 0.375*(1-k)) * d * (armIn + armOut)
  const midFactor = (0.125 + 0.375 * (1 - CORNER_KAPPA)) * bLen;
  const rawD = midFactor > 1e-5 ? projAlongBisector / midFactor : projAlongBisector;
  return Math.max(0.25, Math.min(marker.maxRadius || 0.25, rawD));
}

export const CornerOverlay: React.FC<CornerOverlayProps> = ({
  width,
  height,
  zoom,
  markers,
  onToggleCornerType,
  onResetCorner,
  onCommitCornerRadius,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);
  // Touch double-taps are handled on pointerdown; ignore the dblclick that browsers add.
  const lastPointerTypeRef = useRef<string>('mouse');

  // Screen-constant pixel unit in SVG coordinates
  const px = 1 / Math.max(zoom, 0.05);
  const armLen = 10 * px;
  const diamondHalf = 5.5 * px;
  const circleR = 5.2 * px;
  const hitR = 11 * px;
  const resetOffset = 14 * px;
  const resetR = 7.5 * px;

  const clientToSvg = (clientX: number, clientY: number): Point2D => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: ((clientX - rect.left) / rect.width) * width,
      y: ((clientY - rect.top) / rect.height) * height,
    };
  };

  const handleArcPointerDown = (
    e: React.PointerEvent<SVGGElement>,
    marker: CornerMarker
  ) => {
    e.stopPropagation();
    lastPointerTypeRef.current = e.pointerType;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    // Touch double-tap detection
    if (e.pointerType === 'touch') {
      const now = Date.now();
      if (
        lastTapRef.current &&
        lastTapRef.current.id === marker.id &&
        now - lastTapRef.current.time < 350
      ) {
        lastTapRef.current = null;
        onToggleCornerType(marker);
        return;
      }
      lastTapRef.current = { id: marker.id, time: now };
      setSelectedId(marker.id);
    }

    setSelectedId(marker.id);
    if (marker.type !== 'rounded') return;

    e.currentTarget.setPointerCapture(e.pointerId);
    setDragState({
      markerId: marker.id,
      pointerId: e.pointerId,
      marker,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      previewRadius: marker.radius > 0 ? marker.radius : marker.defaultRadius,
    });
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.stopPropagation();
    const moveDist = Math.hypot(
      e.clientX - dragState.startClientX,
      e.clientY - dragState.startClientY
    );
    const moved = dragState.moved || moveDist > 2.5;
    if (!moved) return;
    const pt = clientToSvg(e.clientX, e.clientY);
    const nextR = computeRadiusFromPointer(dragState.marker, pt);
    setDragState((prev) =>
      prev ? { ...prev, moved: true, previewRadius: nextR } : null
    );
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.stopPropagation();
    const finished = dragState;
    setDragState(null);
    if (finished.moved) {
      onCommitCornerRadius(
        finished.marker,
        Math.round(finished.previewRadius * 100) / 100
      );
    }
  };

  const handleSharpPointerDown = (
    e: React.PointerEvent<SVGGElement>,
    marker: CornerMarker
  ) => {
    e.stopPropagation();
    lastPointerTypeRef.current = e.pointerType;
    if (e.pointerType === 'touch') {
      const now = Date.now();
      if (
        lastTapRef.current &&
        lastTapRef.current.id === marker.id &&
        now - lastTapRef.current.time < 350
      ) {
        lastTapRef.current = null;
        onToggleCornerType(marker);
        return;
      }
      lastTapRef.current = { id: marker.id, time: now };
    }
    setSelectedId(marker.id);
  };

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${width} ${height}`}
      data-testid="corner-overlay-svg"
      className="absolute inset-0 w-full h-full overflow-visible"
      onPointerMove={handleSvgPointerMove}
      onPointerUp={handleSvgPointerUp}
      onPointerCancel={handleSvgPointerUp}
    >
      {markers.map((marker) => {
        const isDraggingThis = dragState?.markerId === marker.id;
        const isActive =
          hoveredId === marker.id || selectedId === marker.id || isDraggingThis;
        const isSharp = marker.type === 'sharp';
        const isManual = marker.manual;

        const strokeColor = isManual
          ? 'var(--color-path)'
          : isSharp
            ? '#4CC38A'
            : '#F0B44C';

        const fillet =
          isDraggingThis && dragState
            ? computePreviewFillet(marker, dragState.previewRadius)
            : {
                pEnter: marker.pEnter,
                cp1: marker.filletCp1,
                cp2: marker.filletCp2,
                pExit: marker.pExit,
                mid: marker.handlePos,
              };

        const handlePt = isSharp ? { x: marker.x, y: marker.y } : fillet.mid;
        // Position reset badge slightly outward along the corner bisector or upper-right
        const bx = marker.armInDir.x + marker.armOutDir.x;
        const by = marker.armInDir.y + marker.armOutDir.y;
        const bLen = Math.hypot(bx, by);
        const dirX = bLen > 1e-4 ? -bx / bLen : 0.7;
        const dirY = bLen > 1e-4 ? -by / bLen : -0.7;
        const resetX = handlePt.x + dirX * resetOffset;
        const resetY = handlePt.y + dirY * resetOffset;

        return (
          <g
            key={marker.id}
            onPointerEnter={() => setHoveredId(marker.id)}
            onPointerLeave={() =>
              setHoveredId((curr) => (curr === marker.id ? null : curr))
            }
          >
            {isSharp ? (
              <g
                className="cursor-pointer"
                onPointerDown={(e) => handleSharpPointerDown(e, marker)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (lastPointerTypeRef.current === 'touch') return;
                  onToggleCornerType(marker);
                }}
              >
                {/* Invisible generous hit target */}
                <circle
                  cx={marker.x}
                  cy={marker.y}
                  r={hitR}
                  fill="transparent"
                />
                {/* Two short green (or blue if manual) lines following both arms */}
                <path
                  d={`M ${marker.x + marker.armInDir.x * armLen} ${
                    marker.y + marker.armInDir.y * armLen
                  } L ${marker.x} ${marker.y} L ${
                    marker.x + marker.armOutDir.x * armLen
                  } ${marker.y + marker.armOutDir.y * armLen}`}
                  fill="none"
                  stroke="#141414"
                  strokeWidth={isActive ? 5.2 : 4.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={`M ${marker.x + marker.armInDir.x * armLen} ${
                    marker.y + marker.armInDir.y * armLen
                  } L ${marker.x} ${marker.y} L ${
                    marker.x + marker.armOutDir.x * armLen
                  } ${marker.y + marker.armOutDir.y * armLen}`}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isActive ? 3.2 : 2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                {/* Diamond handle shown on hover / touch select */}
                {isActive && (
                  <polygon
                    points={`${marker.x},${marker.y - diamondHalf} ${
                      marker.x + diamondHalf
                    },${marker.y} ${marker.x},${marker.y + diamondHalf} ${
                      marker.x - diamondHalf
                    },${marker.y}`}
                    fill={strokeColor}
                    stroke="#141414"
                    strokeWidth={1.6}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            ) : (
              <g
                className={isDraggingThis ? 'cursor-grabbing' : 'cursor-grab'}
                onPointerDown={(e) => handleArcPointerDown(e, marker)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (lastPointerTypeRef.current === 'touch') return;
                  onToggleCornerType(marker);
                }}
              >
                {/* Invisible generous hit target along arc */}
                <path
                  d={`M ${fillet.pEnter.x} ${fillet.pEnter.y} C ${fillet.cp1.x} ${fillet.cp1.y} ${fillet.cp2.x} ${fillet.cp2.y} ${fillet.pExit.x} ${fillet.pExit.y}`}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={18}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                <circle
                  cx={fillet.mid.x}
                  cy={fillet.mid.y}
                  r={hitR}
                  fill="transparent"
                />
                {/* Yellow (or blue if manual) arc with dark outer outline */}
                <path
                  d={`M ${fillet.pEnter.x} ${fillet.pEnter.y} C ${fillet.cp1.x} ${fillet.cp1.y} ${fillet.cp2.x} ${fillet.cp2.y} ${fillet.pExit.x} ${fillet.pExit.y}`}
                  fill="none"
                  stroke="#141414"
                  strokeWidth={isActive ? 5.6 : 4.8}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={`M ${fillet.pEnter.x} ${fillet.pEnter.y} C ${fillet.cp1.x} ${fillet.cp1.y} ${fillet.cp2.x} ${fillet.cp2.y} ${fillet.pExit.x} ${fillet.pExit.y}`}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isActive ? 3.2 : 2.5}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                {/* Circle handle shown on hover / touch select / drag */}
                {isActive && (
                  <circle
                    cx={fillet.mid.x}
                    cy={fillet.mid.y}
                    r={circleR}
                    fill={strokeColor}
                    stroke="#141414"
                    strokeWidth={1.6}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            )}

            {/* Reset badge ↺ when manual and active */}
            {isManual && isActive && !isDraggingThis && (
              <g
                role="button"
                aria-label="Kembalikan sudut ke otomatis"
                className="cursor-pointer"
                onPointerDown={(e) => {
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onResetCorner(marker);
                }}
              >
                <circle
                  cx={resetX}
                  cy={resetY}
                  r={resetR}
                  fill="#1C1C1C"
                  stroke="var(--color-path)"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={resetX}
                  y={resetY + 4 * px}
                  textAnchor="middle"
                  fill="var(--color-primary-text)"
                  fontSize={12 * px}
                  fontWeight={700}
                  className="select-none pointer-events-none"
                >
                  ↺
                </text>
              </g>
            )}

            {/* Live radius readout while dragging */}
            {isDraggingThis && dragState && (
              <g className="pointer-events-none">
                <rect
                  x={fillet.mid.x - 29 * px}
                  y={fillet.mid.y - 31 * px}
                  width={58 * px}
                  height={19 * px}
                  rx={4 * px}
                  fill="#141414"
                  opacity={0.94}
                />
                <text
                  x={fillet.mid.x}
                  y={fillet.mid.y - 17.5 * px}
                  textAnchor="middle"
                  fill="#F2F2F2"
                  fontSize={12 * px}
                  fontFamily="Geist Mono, ui-monospace, monospace"
                >
                  {dragState.previewRadius.toFixed(1)}px
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
};
