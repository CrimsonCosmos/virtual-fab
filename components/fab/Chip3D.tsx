"use client";
// Virtual Fab — 3-D chip viewer. Renders a GridState (grid3d.ts) as a real
// 3-D topography mesh: LOCOS field oxide raised above the active area, poly
// gate lines crossing over it, metal traces on top, doped silicon colored by
// type where exposed. Vertical scale is exaggerated for visibility, same as
// a real fab SEM cross-section would be.

import { useEffect, useRef, useState } from "react";
import { streetRaf, cancelStreetRaf } from "@/lib/streetLod";
import { GridState, netDopingGrid, surfaceHeightGrid } from "./grid3d";
import { MATERIAL_INFO } from "./types";

const Z_SCALE = 14; // vertical exaggeration

function hexToRgb01(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  ];
}

const MAT_COLOR: Record<string, [number, number, number]> = Object.fromEntries(
  Object.entries(MATERIAL_INFO).map(([k, v]) => [k, hexToRgb01(v.color)]),
);
const N_COLOR: [number, number, number] = hexToRgb01("#6ab0ff");
const P_COLOR: [number, number, number] = hexToRgb01("#ff7a90");
const SI_COLOR: [number, number, number] = hexToRgb01("#3d4756");

function topMaterial(g: GridState, i: number): string | null {
  for (let k = g.stacks[i].length - 1; k >= 0; k--) {
    if (g.stacks[i][k].t >= 1e-5) return g.stacks[i][k].mat;
  }
  return null;
}

function cellColor(g: GridState, i: number): [number, number, number] {
  const mat = topMaterial(g, i);
  if (mat) {
    const base = MAT_COLOR[mat] ?? [0.6, 0.6, 0.6];
    // slightly translucent oxide is hard in vertex colors; just lighten it
    if (mat === "oxide") return [base[0] * 0.9 + 0.1, base[1] * 0.9 + 0.1, base[2] * 0.9 + 0.1];
    return base;
  }
  const net = netDopingGrid(g, i, g.siTop[i] + 0.03);
  const mag = Math.abs(net);
  if (mag < 3 * g.substrate.conc || mag < 1e16) return SI_COLOR;
  const t = Math.min(1, (Math.log10(mag) - 16) / 4);
  const c = net >= 0 ? N_COLOR : P_COLOR;
  return [SI_COLOR[0] + (c[0] - SI_COLOR[0]) * t, SI_COLOR[1] + (c[1] - SI_COLOR[1]) * t, SI_COLOR[2] + (c[2] - SI_COLOR[2]) * t];
}

export default function Chip3D({ grid }: { grid: GridState }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    const cleanupFns: Array<() => void> = [];
    const container = containerRef.current;
    if (!container) return;

    (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      if (disposed || !container) return;

      const w = container.clientWidth || 600;
      const h = container.clientHeight || 420;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0b0f16);
      scene.fog = new THREE.Fog(0x0b0f16, 60, 220);

      const camera = new THREE.PerspectiveCamera(38, w / h, 0.1, 1000);
      const diag = Math.hypot(grid.width, grid.height);
      camera.position.set(diag * 0.55, diag * 0.62, diag * 0.75);

      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(w, h);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      container.appendChild(renderer.domElement);
      cleanupFns.push(() => container.removeChild(renderer.domElement));

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.target.set(0, 0, 0);
      controls.maxPolarAngle = Math.PI / 2.02;
      controls.minDistance = diag * 0.15;
      controls.maxDistance = diag * 2.2;

      scene.add(new THREE.AmbientLight(0xffffff, 0.55));
      const dir = new THREE.DirectionalLight(0xffffff, 1.1);
      dir.position.set(diag * 0.6, diag * 1.2, diag * 0.4);
      scene.add(dir);
      const fill = new THREE.DirectionalLight(0xbfd8ff, 0.35);
      fill.position.set(-diag * 0.5, diag * 0.4, -diag * 0.6);
      scene.add(fill);

      // --- build the topography mesh, centered at origin, x→X, y→-Z(depth), height→Y ---
      const { nx, ny, width, height: dieH } = grid;
      const geo = new THREE.BufferGeometry();
      const positions = new Float32Array(nx * ny * 3);
      const colors = new Float32Array(nx * ny * 3);

      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const i = iy * nx + ix;
          const x = (ix + 0.5) * grid.dx - width / 2;
          const z = (iy + 0.5) * grid.dy - dieH / 2;
          const y = surfaceHeightGrid(grid, i) * Z_SCALE;
          const p = i * 3;
          positions[p] = x;
          positions[p + 1] = y;
          positions[p + 2] = z;
          const [r, g, b] = cellColor(grid, i);
          colors[p] = r;
          colors[p + 1] = g;
          colors[p + 2] = b;
        }
      }

      const indices: number[] = [];
      for (let iy = 0; iy < ny - 1; iy++) {
        for (let ix = 0; ix < nx - 1; ix++) {
          const a = iy * nx + ix;
          const b = iy * nx + ix + 1;
          const c = (iy + 1) * nx + ix;
          const d = (iy + 1) * nx + ix + 1;
          indices.push(a, c, b, b, c, d);
        }
      }

      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05, flatShading: false });
      const mesh = new THREE.Mesh(geo, mat);
      scene.add(mesh);
      cleanupFns.push(() => { geo.dispose(); mat.dispose(); });

      // wafer body beneath the surface (silicon block)
      const bodyGeo = new THREE.BoxGeometry(width, 2.5, dieH);
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0x252b36, roughness: 0.9 });
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.y = -1.3;
      scene.add(body);
      cleanupFns.push(() => { bodyGeo.dispose(); bodyMat.dispose(); });

      // ground grid for scale
      const gridHelper = new THREE.GridHelper(Math.max(width, dieH) * 1.4, 12, 0x334155, 0x1c2432);
      gridHelper.position.y = -2.56;
      scene.add(gridHelper);
      cleanupFns.push(() => gridHelper.dispose());

      // --- hover readout via raycasting ---
      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      const onMove = (e: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hit = raycaster.intersectObject(mesh)[0];
        if (!hit) { setHover(null); return; }
        const xUm = hit.point.x + width / 2;
        const zUm = hit.point.z + dieH / 2;
        const ix = Math.min(nx - 1, Math.max(0, Math.floor(xUm / grid.dx)));
        const iy = Math.min(ny - 1, Math.max(0, Math.floor(zUm / grid.dy)));
        const i = iy * nx + ix;
        const m = topMaterial(grid, i);
        const label = m ? MATERIAL_INFO[m as keyof typeof MATERIAL_INFO].name : "Silicon";
        setHover(`x=${xUm.toFixed(1)} y=${zUm.toFixed(1)} µm · ${label}`);
      };
      renderer.domElement.addEventListener("pointermove", onMove);
      cleanupFns.push(() => renderer.domElement.removeEventListener("pointermove", onMove));

      let rafId = 0;
      const animate = () => {
        // Throttled/parked by THE STREET when embedded (see lib/streetLod.ts).
        rafId = streetRaf(animate);
        controls.update();
        renderer.render(scene, camera);
      };
      animate();
      cleanupFns.push(() => cancelStreetRaf(rafId));

      const ro = new ResizeObserver(() => {
        if (!container) return;
        const nw = container.clientWidth || w;
        const nh = container.clientHeight || h;
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      });
      ro.observe(container);
      cleanupFns.push(() => ro.disconnect());
      cleanupFns.push(() => controls.dispose());
      cleanupFns.push(() => renderer.dispose());
    })();

    return () => {
      disposed = true;
      for (const fn of cleanupFns.reverse()) {
        try { fn(); } catch { /* already gone */ }
      }
    };
  }, [grid]);

  return (
    <div style={{ position: "relative" }}>
      <div ref={containerRef} style={{ width: "100%", height: "min(46vw, 400px)", minHeight: 260, borderRadius: 8, overflow: "hidden" }} />
      <div
        style={{
          position: "absolute",
          left: 8,
          top: 8,
          fontSize: 10.5,
          fontFamily: "ui-monospace, monospace",
          color: "rgba(255,255,255,0.55)",
          background: "rgba(5,8,14,0.6)",
          padding: "3px 7px",
          borderRadius: 5,
          pointerEvents: "none",
        }}
      >
        drag to orbit · scroll to zoom · vertical scale ×{Z_SCALE}
      </div>
      {hover ? (
        <div
          style={{
            position: "absolute",
            left: 8,
            bottom: 8,
            fontSize: 11,
            fontFamily: "ui-monospace, monospace",
            color: "rgba(255,255,255,0.9)",
            background: "rgba(5,8,14,0.75)",
            padding: "3px 8px",
            borderRadius: 5,
            pointerEvents: "none",
          }}
        >
          {hover}
        </div>
      ) : null}
    </div>
  );
}
