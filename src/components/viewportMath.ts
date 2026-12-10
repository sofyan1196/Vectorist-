export interface Size2D {
  width: number;
  height: number;
}

export interface PointOffset {
  x: number;
  y: number;
}

export const MIN_VIEWPORT_ZOOM = 0.1;
export const MAX_VIEWPORT_ZOOM = 8.0;

export function clampViewportZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(MIN_VIEWPORT_ZOOM, Math.min(MAX_VIEWPORT_ZOOM, Number(zoom.toFixed(3))));
}

/**
 * Computes the zoom factor needed so that a vector canvas of (contentWidth x contentHeight)
 * fits cleanly inside (viewportWidth x viewportHeight) with padding.
 */
export function computeFitZoom(
  viewportWidth: number,
  viewportHeight: number,
  contentWidth: number,
  contentHeight: number,
  paddingPx = 36
): number {
  if (
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    contentWidth <= 0 ||
    contentHeight <= 0
  ) {
    return 1;
  }
  const availW = Math.max(48, viewportWidth - paddingPx);
  const availH = Math.max(48, viewportHeight - paddingPx);
  const scale = Math.min(availW / contentWidth, availH / contentHeight);
  return clampViewportZoom(scale);
}

/**
 * Computes unconstrained zoomed CSS pixel dimensions (never capped by maxWidth: 100%).
 */
export function computeZoomedCanvasSize(
  contentWidth: number,
  contentHeight: number,
  zoom: number
): Size2D {
  const safeZoom = clampViewportZoom(zoom);
  return {
    width: Math.max(1, Math.round(contentWidth * safeZoom * 100) / 100),
    height: Math.max(1, Math.round(contentHeight * safeZoom * 100) / 100),
  };
}

/**
 * Clamps drag-pan offset so the zoomed artwork never disappears completely off-stage.
 */
export function clampPanOffset(
  pan: PointOffset,
  viewportWidth: number,
  viewportHeight: number,
  scaledWidth: number,
  scaledHeight: number,
  minVisibleMargin = 64
): PointOffset {
  const maxX = Math.max(0, (scaledWidth + viewportWidth) * 0.5 - minVisibleMargin);
  const maxY = Math.max(0, (scaledHeight + viewportHeight) * 0.5 - minVisibleMargin);
  return {
    x: Math.max(-maxX, Math.min(maxX, pan.x)),
    y: Math.max(-maxY, Math.min(maxY, pan.y)),
  };
}
