import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

export interface Model3DViewerHandle {
  exportGlb: () => Promise<Blob>;
  capturePng: () => string | null;
  resetCamera: () => void;
}

export interface ReliefBuildParams {
  imageData: ImageData;
  depth: number; // 0.08 .. 0.65
  thickness: number; // 0.08 .. 0.45
  metalness: number; // 0 .. 1
  roughness: number; // 0.1 .. 0.95
  invertRelief?: boolean;
}

interface Model3DViewerProps {
  reliefParams: ReliefBuildParams | null;
  glbBytes: Uint8Array | null;
  autoRotate: boolean;
  onWebglError?: (message: string) => void;
  onStatsChange?: (stats: { triangles: number; mode: 'relief' | 'glb' | 'empty' }) => void;
}

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      if (/swiftshader|llvmpipe|software|mesa offscreen/i.test(renderer)) {
        return true;
      }
    }
    const base = String(gl.getParameter(gl.RENDERER) || '');
    return /swiftshader|llvmpipe|software|mesa offscreen/i.test(base);
  } catch {
    return false;
  }
}

function disposeObjectTree(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m) continue;
        const std = m as THREE.MeshStandardMaterial;
        if (std.map) std.map.dispose();
        if (std.normalMap) std.normalMap.dispose();
        if (std.roughnessMap) std.roughnessMap.dispose();
        if (std.metalnessMap) std.metalnessMap.dispose();
        std.dispose();
      }
    }
  });
}

function countTriangles(obj: THREE.Object3D): number {
  let tris = 0;
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry) {
      const geo = child.geometry;
      if (geo.index) {
        tris += Math.floor(geo.index.count / 3);
      } else if (geo.attributes.position) {
        tris += Math.floor(geo.attributes.position.count / 3);
      }
    }
  });
  return tris;
}

/**
 * Builds a watertight embossed 3D relief slab from an image's luminance map:
 * - Displaced high-res front surface with original color texture
 * - Flat solid backplate for crisp 360-degree viewing
 * - Stitched side walls connecting front perimeter to back perimeter
 */
function buildReliefMeshGroup(params: ReliefBuildParams): THREE.Group {
  const { imageData, depth, thickness, metalness, roughness, invertRelief = false } = params;
  const srcW = imageData.width;
  const srcH = imageData.height;
  const aspect = srcW / Math.max(1, srcH);
  const targetMax = 2.1;
  const worldW = aspect >= 1 ? targetMax : targetMax * aspect;
  const worldH = aspect >= 1 ? targetMax / aspect : targetMax;

  const segMax = 88;
  const segX = Math.max(20, Math.round(aspect >= 1 ? segMax : segMax * aspect));
  const segY = Math.max(20, Math.round(aspect >= 1 ? segMax / aspect : segMax));
  const cols = segX + 1;
  const rows = segY + 1;

  // Sample normalized heights (0..1) from image luminance + alpha
  const heights = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const sy = Math.min(srcH - 1, Math.round((r / segY) * (srcH - 1)));
    for (let c = 0; c < cols; c++) {
      const sx = Math.min(srcW - 1, Math.round((c / segX) * (srcW - 1)));
      const idx = (sy * srcW + sx) * 4;
      const a = imageData.data[idx + 3] / 255;
      const lum =
        (0.299 * imageData.data[idx] +
          0.587 * imageData.data[idx + 1] +
          0.114 * imageData.data[idx + 2]) /
        255;
      const rawH = invertRelief ? 1 - lum : lum;
      heights[r * cols + c] = rawH * a;
    }
  }

  // Smooth heights once with a light 3x3 filter to avoid jagged spikes
  const smoothH = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        const rr = r + dr;
        if (rr < 0 || rr >= rows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc;
          if (cc < 0 || cc >= cols) continue;
          const w = dr === 0 && dc === 0 ? 2 : 1;
          sum += heights[rr * cols + cc] * w;
          count += w;
        }
      }
      smoothH[r * cols + c] = sum / Math.max(1, count);
    }
  }

  const frontZBase = thickness * 0.5;
  const backZ = -thickness * 0.5;

  // Front displaced plane
  const frontGeo = new THREE.PlaneGeometry(worldW, worldH, segX, segY);
  const posAttr = frontGeo.attributes.position as THREE.BufferAttribute;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const vi = r * cols + c;
      const h = smoothH[vi];
      posAttr.setZ(vi, frontZBase + h * depth);
    }
  }
  posAttr.needsUpdate = true;
  frontGeo.computeVertexNormals();

  // Texture from ImageData
  const texCanvas = document.createElement('canvas');
  texCanvas.width = srcW;
  texCanvas.height = srcH;
  const texCtx = texCanvas.getContext('2d');
  if (texCtx) {
    texCtx.putImageData(imageData, 0, 0);
  }
  const colorTex = new THREE.CanvasTexture(texCanvas);
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.anisotropy = 4;
  colorTex.needsUpdate = true;

  const frontMat = new THREE.MeshStandardMaterial({
    map: colorTex,
    metalness,
    roughness,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#273244'),
    metalness: Math.min(1, metalness + 0.15),
    roughness: Math.max(0.18, roughness * 0.85),
  });

  const frontMesh = new THREE.Mesh(frontGeo, frontMat);
  frontMesh.castShadow = true;
  frontMesh.receiveShadow = true;

  // Solid backplate (facing -Z)
  const backGeo = new THREE.PlaneGeometry(worldW, worldH, 1, 1);
  backGeo.rotateY(Math.PI);
  backGeo.translate(0, 0, backZ);
  const backMesh = new THREE.Mesh(backGeo, rimMat);

  // Stitched side walls connecting front displaced border to backplate border
  const sidePositions: number[] = [];
  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number]
  ) => {
    sidePositions.push(...a, ...b, ...c, ...a, ...c, ...d);
  };

  const getFrontPt = (r: number, c: number): [number, number, number] => {
    const vi = r * cols + c;
    return [posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi)];
  };

  // Top edge (r = 0, left -> right)
  for (let c = 0; c < segX; c++) {
    const f0 = getFrontPt(0, c);
    const f1 = getFrontPt(0, c + 1);
    pushQuad([f0[0], f0[1], backZ], [f1[0], f1[1], backZ], f1, f0);
  }
  // Bottom edge (r = segY, right -> left)
  for (let c = segX; c > 0; c--) {
    const f0 = getFrontPt(segY, c);
    const f1 = getFrontPt(segY, c - 1);
    pushQuad([f0[0], f0[1], backZ], [f1[0], f1[1], backZ], f1, f0);
  }
  // Left edge (c = 0, bottom -> top)
  for (let r = segY; r > 0; r--) {
    const f0 = getFrontPt(r, 0);
    const f1 = getFrontPt(r - 1, 0);
    pushQuad([f0[0], f0[1], backZ], [f1[0], f1[1], backZ], f1, f0);
  }
  // Right edge (c = segX, top -> bottom)
  for (let r = 0; r < segY; r++) {
    const f0 = getFrontPt(r, segX);
    const f1 = getFrontPt(r + 1, segX);
    pushQuad([f0[0], f0[1], backZ], [f1[0], f1[1], backZ], f1, f0);
  }

  const sideGeo = new THREE.BufferGeometry();
  sideGeo.setAttribute('position', new THREE.Float32BufferAttribute(sidePositions, 3));
  sideGeo.computeVertexNormals();
  const sideMesh = new THREE.Mesh(sideGeo, rimMat);

  const group = new THREE.Group();
  group.name = 'naysoft_relief_3d';
  group.add(frontMesh, backMesh, sideMesh);
  // Subtle hero tilt so 3D depth reads immediately on first render
  group.rotation.x = -0.18;
  group.rotation.y = 0.28;
  return group;
}

export const Model3DViewer = React.forwardRef<Model3DViewerHandle, Model3DViewerProps>(
  ({ reliefParams, glbBytes, autoRotate, onWebglError, onStatsChange }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const sceneRef = useRef<THREE.Scene | null>(null);
    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const controlsRef = useRef<OrbitControls | null>(null);
    const modelGroupRef = useRef<THREE.Group | null>(null);
    const requestRenderRef = useRef<() => void>(() => {});
    const onStatsChangeRef = useRef(onStatsChange);
    onStatsChangeRef.current = onStatsChange;
    const isSoftwareGlRef = useRef(false);
    const [glUnavailable, setGlUnavailable] = useState(false);

    useImperativeHandle(ref, () => ({
      exportGlb: async () => {
        const target = modelGroupRef.current;
        if (!target) {
          throw new Error('Belum ada model 3D untuk diekspor.');
        }
        const exporter = new GLTFExporter();
        return new Promise<Blob>((resolve, reject) => {
          exporter.parse(
            target,
            (result) => {
              if (result instanceof ArrayBuffer) {
                resolve(new Blob([result], { type: 'model/gltf-binary' }));
              } else {
                const json = JSON.stringify(result);
                resolve(new Blob([json], { type: 'model/gltf+json' }));
              }
            },
            (err) => reject(err instanceof Error ? err : new Error('Gagal mengekspor GLB.')),
            { binary: true }
          );
        });
      },
      capturePng: () => {
        const renderer = rendererRef.current;
        if (!renderer) return null;
        requestRenderRef.current();
        return renderer.domElement.toDataURL('image/png');
      },
      resetCamera: () => {
        const camera = cameraRef.current;
        const controls = controlsRef.current;
        if (!camera || !controls) return;
        camera.position.set(0.4, 0.5, 4.15);
        controls.target.set(0, 0, 0);
        controls.update();
        requestRenderRef.current();
      },
    }));

    // Initialize Three.js scene once
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: false,
          preserveDrawingBuffer: true,
        });
      } catch {
        setGlUnavailable(true);
        onWebglError?.('Browser atau perangkat tidak mendukung WebGL untuk pratinjau 3D.');
        return;
      }

      const software = detectSoftwareGl(renderer.getContext());
      isSoftwareGlRef.current = software;
      renderer.setPixelRatio(software ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(
        Math.max(100, container.clientWidth),
        Math.max(100, container.clientHeight)
      );
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setClearColor(new THREE.Color('#0c111d'), 1);

      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;

      const camera = new THREE.PerspectiveCamera(
        38,
        Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
        0.1,
        100
      );
      camera.position.set(0.4, 0.5, 4.15);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !software;
      controls.dampingFactor = 0.07;
      controls.minDistance = 1.4;
      controls.maxDistance = 8.5;
      controls.autoRotate = !software && autoRotate;
      controls.autoRotateSpeed = 1.6;
      controls.target.set(0, 0, 0);
      controls.update();

      // Studio 3-point lighting
      const keyLight = new THREE.DirectionalLight(0xffffff, 1.9);
      keyLight.position.set(3.2, 4.0, 4.2);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0x9bc4ff, 0.85);
      fillLight.position.set(-4.0, 1.5, 2.2);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xf3e8ff, 0.9);
      rimLight.position.set(0.0, 2.8, -4.0);
      scene.add(rimLight);

      scene.add(new THREE.HemisphereLight(0xcbd5e1, 0x0f172a, 0.55));

      // Subtle dark studio floor grid
      const grid = new THREE.GridHelper(6.5, 16, 0x2a3650, 0x182133);
      grid.position.y = -1.35;
      scene.add(grid);

      sceneRef.current = scene;
      rendererRef.current = renderer;
      cameraRef.current = camera;
      controlsRef.current = controls;

      let rafId: number | null = null;
      let disposed = false;

      const renderFrame = () => {
        if (disposed) return;
        renderer.render(scene, camera);
      };

      const requestRender = () => {
        if (disposed || rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          renderFrame();
        });
      };
      requestRenderRef.current = requestRender;

      const onControlChange = () => requestRender();
      controls.addEventListener('change', onControlChange);

      const ro = new ResizeObserver(() => {
        if (disposed || !container) return;
        const w = Math.max(100, container.clientWidth);
        const h = Math.max(100, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      });
      ro.observe(container);

      const onContextLost = (e: Event) => {
        e.preventDefault();
        setGlUnavailable(true);
        onWebglError?.('Konteks WebGL terhenti. Muat ulang halaman untuk membuka kanvas 3D lagi.');
      };
      renderer.domElement.addEventListener('webglcontextlost', onContextLost);

      requestRender();

      return () => {
        disposed = true;
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        ro.disconnect();
        controls.removeEventListener('change', onControlChange);
        controls.dispose();
        renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
        if (modelGroupRef.current) {
          disposeObjectTree(modelGroupRef.current);
          scene.remove(modelGroupRef.current);
          modelGroupRef.current = null;
        }
        envTex.dispose();
        pmrem.dispose();
        renderer.dispose();
        sceneRef.current = null;
        rendererRef.current = null;
        cameraRef.current = null;
        controlsRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Manage auto-rotate loop (skipped on software WebGL for responsive frames)
    useEffect(() => {
      const controls = controlsRef.current;
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      if (!controls || !renderer || !scene || !camera) return;

      const activeRotate = autoRotate && !isSoftwareGlRef.current;
      controls.autoRotate = activeRotate;

      if (!activeRotate) {
        requestRenderRef.current();
        return;
      }

      let id = 0;
      let stopped = false;
      const tick = () => {
        if (stopped) return;
        controls.update();
        renderer.render(scene, camera);
        id = window.requestAnimationFrame(tick);
      };
      id = window.requestAnimationFrame(tick);

      return () => {
        stopped = true;
        window.cancelAnimationFrame(id);
      };
    }, [autoRotate]);

    // Build Relief 3D OR Load GLB whenever inputs change
    useEffect(() => {
      const scene = sceneRef.current;
      if (!scene) return;

      const clearPrevious = () => {
        if (modelGroupRef.current) {
          scene.remove(modelGroupRef.current);
          disposeObjectTree(modelGroupRef.current);
          modelGroupRef.current = null;
        }
      };

      let cancelled = false;

      if (glbBytes && glbBytes.byteLength > 0) {
        const loader = new GLTFLoader();
        const copy = new Uint8Array(glbBytes.byteLength);
        copy.set(glbBytes);
        const blobUrl = URL.createObjectURL(
          new Blob([copy], { type: 'model/gltf-binary' })
        );
        loader.load(
          blobUrl,
          (gltf) => {
            URL.revokeObjectURL(blobUrl);
            if (cancelled || !sceneRef.current) {
              disposeObjectTree(gltf.scene);
              return;
            }
            clearPrevious();
            const root = new THREE.Group();
            root.name = 'naysoft_glb_model';
            // Normalize scale & center model cleanly at origin
            const box = new THREE.Box3().setFromObject(gltf.scene);
            const size = box.getSize(new THREE.Vector3());
            const center = box.getCenter(new THREE.Vector3());
            const maxDim = Math.max(size.x, size.y, size.z, 0.001);
            const scale = 2.0 / maxDim;
            gltf.scene.scale.setScalar(scale);
            gltf.scene.position.sub(center.multiplyScalar(scale));
            root.add(gltf.scene);
            sceneRef.current.add(root);
            modelGroupRef.current = root;
            onStatsChangeRef.current?.({ triangles: countTriangles(root), mode: 'glb' });
            requestRenderRef.current();
          },
          undefined,
          () => {
            URL.revokeObjectURL(blobUrl);
            onStatsChangeRef.current?.({ triangles: 0, mode: 'empty' });
          }
        );
        return () => {
          cancelled = true;
        };
      }

      if (reliefParams) {
        clearPrevious();
        const group = buildReliefMeshGroup(reliefParams);
        scene.add(group);
        modelGroupRef.current = group;
        onStatsChangeRef.current?.({ triangles: countTriangles(group), mode: 'relief' });
        requestRenderRef.current();
        return;
      }

      clearPrevious();
      onStatsChangeRef.current?.({ triangles: 0, mode: 'empty' });
      requestRenderRef.current();
    }, [glbBytes, reliefParams]);

    if (glUnavailable) {
      return (
        <div className="w-full h-full min-h-[380px] rounded-xl bg-surface-2 border border-hairline flex items-center justify-center p-6 text-center">
          <div className="space-y-1.5 max-w-sm">
            <p className="text-sm font-medium text-ink">WebGL tidak tersedia</p>
            <p className="text-xs text-ink-muted">
              Perangkat atau browser ini belum mendukung akselerasi 3D WebGL.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div
        ref={containerRef}
        aria-label="Kanvas pratinjau model 3D interaktif"
        className="w-full h-full min-h-[420px] rounded-xl overflow-hidden border border-hairline bg-[#0c111d] cursor-grab active:cursor-grabbing"
      />
    );
  }
);

Model3DViewer.displayName = 'Model3DViewer';
