import React from 'react';
import { getLayerSvgPathD, VectorDocument } from '../editor/VectorDocument';
import { EMPTY_BACKGROUND, selectBackground } from '../engine/background';
import { BackgroundEdit, Point2D } from '../engine/types';

/** Clickable vector preview: background shapes are hatched, or gone once removed. */
export const BackgroundPreview: React.FC<{
  doc: VectorDocument;
  edit: BackgroundEdit | undefined;
  onPick: (pt: Point2D) => void;
}> = ({ doc, edit = EMPTY_BACKGROUND, onPick }) => {
  const selected = React.useMemo(() => selectBackground(doc.layers, edit), [doc, edit]);

  return (
    <svg
      viewBox={`0 0 ${doc.width} ${doc.height}`}
      className="absolute inset-0 w-full h-full cursor-pointer"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        onPick({
          x: ((e.clientX - box.left) / box.width) * doc.width,
          y: ((e.clientY - box.top) / box.height) * doc.height,
        });
      }}
    >
      <defs>
        <pattern id="bg-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="2" height="6" fill="var(--color-path)" />
        </pattern>
      </defs>
      {doc.layers.map((layer, i) => {
        const d = getLayerSvgPathD({ ...layer, useCutouts: layer.holeSegs.length > 0 });
        const removed = selected[i] && edit.remove;
        return (
          <g key={layer.id}>
            {!removed && <path d={d} fill={layer.colorHex} fillRule="evenodd" />}
            {selected[i] && !removed && <path d={d} fill="url(#bg-hatch)" fillRule="evenodd" />}
          </g>
        );
      })}
    </svg>
  );
};
