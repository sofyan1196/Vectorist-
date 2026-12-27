import React, { useRef, useState } from 'react';
import {
  getLayerSvgPathD,
  NodeHandleRole,
  segmentsToPathD,
  VectorDocument,
  VectorLayer,
} from '../editor/VectorDocument';
import { formatCoord, parseHexRgba } from '../engine/exporters/geometryMath';
import { Point2D } from '../engine/types';

export type EditorToolMode = 'select' | 'node';

interface EditorCanvasProps {
  doc: VectorDocument;
  zoom: number;
  interactive?: boolean;
  toolMode?: EditorToolMode;
  selectedLayerId?: string | null;
  opacity?: number;
  onSelectLayer?: (layerId: string | null) => void;
  onBeginNodeDrag?: () => void;
  onMoveNode?: (
    layerId: string,
    loopIndex: number,
    segIndex: number,
    role: NodeHandleRole,
    nextPos: Point2D
  ) => void;
  onEndNodeDrag?: () => void;
}

interface ActiveDragState {
  layerId: string;
  loopIndex: number;
  segIndex: number;
  role: NodeHandleRole;
  startClientX: number;
  startClientY: number;
  origPos: Point2D;
}

export const EditorCanvas: React.FC<EditorCanvasProps> = ({
  doc,
  zoom,
  interactive = true,
  toolMode = 'select',
  selectedLayerId = null,
  opacity = 1,
  onSelectLayer,
  onBeginNodeDrag,
  onMoveNode,
  onEndNodeDrag,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  const invScale = 1 / Math.max(0.25, zoom);
  const handleRadius = Math.max(1.2, 4.2 * invScale);
  const anchorHalf = Math.max(1.2, 3.6 * invScale);
  const overlayStroke = Math.max(0.4, 1.35 * invScale);

  const startHandleDrag = (
    e: React.PointerEvent<SVGElement>,
    layerId: string,
    loopIndex: number,
    segIndex: number,
    role: NodeHandleRole,
    origPos: Point2D
  ) => {
    if (!interactive || !onMoveNode) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    onBeginNodeDrag?.();
    setDragState({
      layerId,
      loopIndex,
      segIndex,
      role,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPos: { x: origPos.x, y: origPos.y },
    });
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragState || !svgRef.current || !onMoveNode) return;
    e.stopPropagation();
    const rect = svgRef.current.getBoundingClientRect();
    const scaleX = rect.width > 0 ? doc.width / rect.width : invScale;
    const scaleY = rect.height > 0 ? doc.height / rect.height : invScale;
    const dx = (e.clientX - dragState.startClientX) * scaleX;
    const dy = (e.clientY - dragState.startClientY) * scaleY;
    onMoveNode(dragState.layerId, dragState.loopIndex, dragState.segIndex, dragState.role, {
      x: dragState.origPos.x + dx,
      y: dragState.origPos.y + dy,
    });
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragState) return;
    e.stopPropagation();
    setDragState(null);
    onEndNodeDrag?.();
  };

  const selectedLayer: VectorLayer | null =
    interactive && selectedLayerId
      ? doc.layers.find((l) => l.id === selectedLayerId && l.visible) ?? null
      : null;

  const renderLayerElement = (layer: VectorLayer) => {
    if (!layer.visible) return null;
    const rgba = parseHexRgba(layer.colorHex);
    if (rgba.a === 0) return null;
    const baseHex = layer.colorHex.slice(0, 7);
    const alphaFloat = rgba.a < 255 ? rgba.a / 255 : undefined;
    const isSelected = interactive && selectedLayerId === layer.id;

    const commonProps = {
      onPointerDown: (e: React.PointerEvent<SVGElement>) => {
        pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
      },
      onClick: (e: React.MouseEvent<SVGElement>) => {
        if (!interactive || !onSelectLayer) return;
        const start = pointerDownPosRef.current;
        if (
          start &&
          Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5
        ) {
          return;
        }
        e.stopPropagation();
        onSelectLayer(layer.id);
      },
      className: interactive ? 'cursor-pointer' : undefined,
      'data-layer-id': layer.id,
      'data-selected': isSelected ? 'true' : undefined,
    };

    const paintProps: React.SVGProps<SVGPathElement> = layer.isPureOutline
      ? {
          fill: 'none',
          stroke: baseHex,
          strokeWidth: layer.outlineStrokeWidth,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          strokeOpacity: alphaFloat,
        }
      : {
          fill: baseHex,
          fillOpacity: alphaFloat,
        };

    if (
      !layer.flattenParameterized &&
      layer.parameterized &&
      layer.holeSegs.length === 0
    ) {
      const p = layer.parameterized;
      if (p.kind === 'circle') {
        return (
          <circle
            key={layer.id}
            cx={p.cx}
            cy={p.cy}
            r={p.rx}
            {...(paintProps as React.SVGProps<SVGCircleElement>)}
            {...commonProps}
          />
        );
      }
      if (p.kind === 'ellipse') {
        const rotTransform =
          Math.abs(p.rotationDeg) >= 0.25
            ? `rotate(${p.rotationDeg} ${p.cx} ${p.cy})`
            : undefined;
        return (
          <ellipse
            key={layer.id}
            cx={p.cx}
            cy={p.cy}
            rx={p.rx}
            ry={p.ry}
            transform={rotTransform}
            {...(paintProps as React.SVGProps<SVGEllipseElement>)}
            {...commonProps}
          />
        );
      }
      if (p.kind === 'rounded_rect' && p.width && p.height) {
        const rotTransform =
          Math.abs(p.rotationDeg) >= 0.25
            ? `rotate(${p.rotationDeg} ${p.cx} ${p.cy})`
            : undefined;
        return (
          <rect
            key={layer.id}
            x={p.cx - p.width * 0.5}
            y={p.cy - p.height * 0.5}
            width={p.width}
            height={p.height}
            rx={p.cornerRadius && p.cornerRadius > 0.5 ? p.cornerRadius : undefined}
            ry={p.cornerRadius && p.cornerRadius > 0.5 ? p.cornerRadius : undefined}
            transform={rotTransform}
            {...(paintProps as React.SVGProps<SVGRectElement>)}
            {...commonProps}
          />
        );
      }
    }

    const d = getLayerSvgPathD(layer, doc.decimals);
    if (!d) return null;
    return (
      <path
        key={layer.id}
        d={d}
        fillRule={layer.useCutouts && !layer.isPureOutline ? 'evenodd' : undefined}
        {...paintProps}
        {...commonProps}
      />
    );
  };

  const renderSelectionAndNodes = (layer: VectorLayer) => {
    const highlightD = getLayerSvgPathD(layer, 2);
    const loops = [
      { loopIndex: -1, segs: layer.outerSegs },
      ...layer.holeSegs.map((segs, idx) => ({ loopIndex: idx, segs })),
    ];

    return (
      <g className="pointer-events-auto">
        {highlightD && (
          <path
            d={highlightD}
            fill="none"
            stroke="var(--color-path)"
            strokeWidth={overlayStroke * 1.15}
            strokeDasharray={`${formatCoord(4 * invScale, 2)} ${formatCoord(2.5 * invScale, 2)}`}
            className="pointer-events-none"
          />
        )}

        {toolMode !== 'node' && layer.outerSegs[0]?.p0 && (
          <rect
            x={layer.outerSegs[0].p0.x - 3 * invScale}
            y={layer.outerSegs[0].p0.y - 3 * invScale}
            width={6 * invScale}
            height={6 * invScale}
            fill="var(--color-path)"
            stroke="#141414"
            strokeWidth={overlayStroke * 0.75}
            className="pointer-events-none"
          />
        )}

        {toolMode === 'node' &&
          !layer.locked &&
          loops.map(({ loopIndex, segs }) =>
            segs.map((seg, segIndex) => (
              <g key={`n-${layer.id}-${loopIndex}-${segIndex}`}>
                {/* Bezier Tangent Lines & Control Point Handles */}
                {seg.type === 'cubic' && (
                  <>
                    <line
                      x1={seg.p0.x}
                      y1={seg.p0.y}
                      x2={seg.p1.x}
                      y2={seg.p1.y}
                      stroke="var(--color-path)"
                      strokeWidth={overlayStroke * 0.85}
                      className="pointer-events-none"
                    />
                    <line
                      x1={seg.p3.x}
                      y1={seg.p3.y}
                      x2={seg.p2.x}
                      y2={seg.p2.y}
                      stroke="var(--color-path)"
                      strokeWidth={overlayStroke * 0.85}
                      className="pointer-events-none"
                    />
                    <circle
                      cx={seg.p1.x}
                      cy={seg.p1.y}
                      r={handleRadius * 0.85}
                      fill="#1C1C1C"
                      stroke="var(--color-path)"
                      strokeWidth={overlayStroke}
                      className="cursor-move"
                      onPointerDown={(e) =>
                        startHandleDrag(
                          e,
                          layer.id,
                          loopIndex,
                          segIndex,
                          'cp1',
                          seg.p1
                        )
                      }
                    />
                    <circle
                      cx={seg.p2.x}
                      cy={seg.p2.y}
                      r={handleRadius * 0.85}
                      fill="#1C1C1C"
                      stroke="var(--color-path)"
                      strokeWidth={overlayStroke}
                      className="cursor-move"
                      onPointerDown={(e) =>
                        startHandleDrag(
                          e,
                          layer.id,
                          loopIndex,
                          segIndex,
                          'cp2',
                          seg.p2
                        )
                      }
                    />
                  </>
                )}

                {seg.type === 'quadratic' && (
                  <>
                    <line
                      x1={seg.p0.x}
                      y1={seg.p0.y}
                      x2={seg.p1.x}
                      y2={seg.p1.y}
                      stroke="var(--color-path)"
                      strokeWidth={overlayStroke * 0.85}
                      className="pointer-events-none"
                    />
                    <line
                      x1={seg.p2.x}
                      y1={seg.p2.y}
                      x2={seg.p1.x}
                      y2={seg.p1.y}
                      stroke="var(--color-path)"
                      strokeWidth={overlayStroke * 0.85}
                      className="pointer-events-none"
                    />
                    <circle
                      cx={seg.p1.x}
                      cy={seg.p1.y}
                      r={handleRadius * 0.85}
                      fill="#1C1C1C"
                      stroke="var(--color-path)"
                      strokeWidth={overlayStroke}
                      className="cursor-move"
                      onPointerDown={(e) =>
                        startHandleDrag(
                          e,
                          layer.id,
                          loopIndex,
                          segIndex,
                          'cp1',
                          seg.p1
                        )
                      }
                    />
                  </>
                )}

                {/* Anchor Point */}
                {seg.p0.isCorner ? (
                  <rect
                    x={seg.p0.x - anchorHalf}
                    y={seg.p0.y - anchorHalf}
                    width={anchorHalf * 2}
                    height={anchorHalf * 2}
                    fill="var(--color-warning)"
                    stroke="#141414"
                    strokeWidth={overlayStroke}
                    className="cursor-move"
                    onPointerDown={(e) =>
                      startHandleDrag(
                        e,
                        layer.id,
                        loopIndex,
                        segIndex,
                        'anchor',
                        seg.p0
                      )
                    }
                  />
                ) : (
                  <circle
                    cx={seg.p0.x}
                    cy={seg.p0.y}
                    r={handleRadius}
                    fill="#FFFFFF"
                    stroke="var(--color-path)"
                    strokeWidth={overlayStroke}
                    className="cursor-move"
                    onPointerDown={(e) =>
                      startHandleDrag(
                        e,
                        layer.id,
                        loopIndex,
                        segIndex,
                        'anchor',
                        seg.p0
                      )
                    }
                  />
                )}
              </g>
            ))
          )}
      </g>
    );
  };

  return (
    <svg
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${doc.width} ${doc.height}`}
      className="w-full h-full block"
      style={{ opacity }}
      onPointerMove={handleSvgPointerMove}
      onPointerUp={handleSvgPointerUp}
      onPointerCancel={handleSvgPointerUp}
      onClick={(e) => {
        if (!interactive || !onSelectLayer) return;
        const start = pointerDownPosRef.current;
        if (
          start &&
          Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5
        ) {
          return;
        }
        onSelectLayer(null);
      }}
    >
      {doc.canvasBackground && (
        <rect
          width={doc.width}
          height={doc.height}
          fill={doc.canvasBackground.slice(0, 7)}
          onClick={(e) => {
            if (!interactive || !onSelectLayer) return;
            e.stopPropagation();
            onSelectLayer(null);
          }}
        />
      )}

      {doc.drawStyle === 'centerline' && doc.centerlineStrokes?.length ? (
        <g
          fill="none"
          stroke={doc.centerlineStrokes[0].colorHex || '#0F172A'}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {doc.centerlineStrokes.map((s) => {
            if (s.points.length < 2) return null;
            const dParts = [`M ${s.points[0].x.toFixed(2)} ${s.points[0].y.toFixed(2)}`];
            for (let i = 1; i < s.points.length; i++) {
              dParts.push(`L ${s.points[i].x.toFixed(2)} ${s.points[i].y.toFixed(2)}`);
            }
            if (s.isClosed) dParts.push('Z');
            return (
              <path
                key={s.id}
                d={dParts.join(' ')}
                strokeWidth={s.strokeWidth}
              />
            );
          })}
        </g>
      ) : doc.drawStyle === 'stroke_edges' ? (
        <g
          fill="none"
          stroke="#0F172A"
          strokeWidth={1.25}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {doc.strokeEdges.map((edge) => {
            const d = segmentsToPathD(
              edge.segments,
              doc.decimals,
              edge.isClosedLoop
            );
            return d ? <path key={edge.id} d={d} /> : null;
          })}
        </g>
      ) : (
        <>
          {doc.gapFillers.length > 0 && (
            <g className="pointer-events-none">
              {doc.gapFillers.map((gf) => {
                const rgba = parseHexRgba(gf.colorHex);
                if (rgba.a === 0) return null;
                const d = segmentsToPathD(
                  gf.segments,
                  doc.decimals,
                  gf.isClosedLoop
                );
                if (!d) return null;
                return (
                  <path
                    key={gf.id}
                    d={d}
                    fill="none"
                    stroke={gf.colorHex.slice(0, 7)}
                    strokeOpacity={rgba.a < 255 ? rgba.a / 255 : undefined}
                    strokeWidth={gf.strokeWidth}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              })}
            </g>
          )}

          <g>{doc.layers.map(renderLayerElement)}</g>
        </>
      )}

      {selectedLayer && renderSelectionAndNodes(selectedLayer)}
    </svg>
  );
};
