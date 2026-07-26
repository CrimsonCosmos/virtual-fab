"use client";
// Virtual Fab — 3-D fab floor. A stylized cleanroom you orbit around: front-end
// wafer-fab bays (litho, furnace, implant, etch, CVD, CMP, metrology) feed
// into back-end packaging bays (dicing, die attach, wire bond, mold, test),
// with wafer-lot carriers gliding along an overhead rail between them.
//
// Follows this repo's established Three.js convention (see san-francisco /
// geneseo pages): dynamic import, renderer appended into a container div,
// OrbitControls, requestAnimationFrame loop, ResizeObserver + full dispose
// on unmount. No shared Three.js hook exists in the repo, so this owns its
// own boilerplate.

import { useEffect, useRef } from "react";
import { streetRaf, cancelStreetRaf } from "@/lib/streetLod";
import { STATIONS, StationKind } from "./factoryStations";

type THREE_NS = typeof import("three");

export default function FactoryFloor({
  onHoverStation,
  onSelectStation,
}: {
  onHoverStation: (id: StationKind | null) => void;
  onSelectStation: (id: StationKind | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const hoverRef = useRef<(id: StationKind | null) => void>(onHoverStation);
  const selectRef = useRef<(id: StationKind | null) => void>(onSelectStation);
  hoverRef.current = onHoverStation;
  selectRef.current = onSelectStation;

  useEffect(() => {
    let disposed = false;
    const cleanupFns: Array<() => void> = [];
    const container = containerRef.current;
    if (!container) return;

    (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      if (disposed || !container) return;

      const w = container.clientWidth || 900;
      const h = container.clientHeight || 560;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0a0d14);
      scene.fog = new THREE.Fog(0x0a0d14, 70, 210);

      const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 800);
      camera.position.set(6, 46, 66);

      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(w, h);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      container.appendChild(renderer.domElement);
      cleanupFns.push(() => container.removeChild(renderer.domElement));

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.target.set(0, 4, 0);
      controls.maxPolarAngle = Math.PI / 2.15;
      controls.minDistance = 20;
      controls.maxDistance = 150;
      controls.autoRotate = true;
      controls.autoRotateSpeed = 0.5;
      controls.addEventListener("start", () => { controls.autoRotate = false; });

      scene.add(new THREE.AmbientLight(0xffffff, 0.5));
      scene.add(new THREE.HemisphereLight(0x9fc6ff, 0x14181f, 0.55));
      const sun = new THREE.DirectionalLight(0xffffff, 1.0);
      sun.position.set(40, 60, 20);
      scene.add(sun);

      // ---- helpers ----
      const disposables: Array<{ dispose: () => void }> = [];
      const track = <T extends { dispose: () => void }>(x: T): T => { disposables.push(x); return x; };

      const mat = (color: number, emissive = 0x000000, emissiveIntensity = 1, opacity = 1) =>
        track(new THREE.MeshStandardMaterial({
          color, emissive, emissiveIntensity, roughness: 0.6, metalness: 0.25,
          transparent: opacity < 1, opacity,
        }));

      const box = (wid: number, hei: number, dep: number, m: InstanceType<THREE_NS["MeshStandardMaterial"]>) => {
        const geo = track(new THREE.BoxGeometry(wid, hei, dep));
        return new THREE.Mesh(geo, m);
      };
      const cyl = (r: number, hei: number, m: InstanceType<THREE_NS["MeshStandardMaterial"]>, seg = 20) => {
        const geo = track(new THREE.CylinderGeometry(r, r, hei, seg));
        return new THREE.Mesh(geo, m);
      };
      const cone = (r: number, hei: number, m: InstanceType<THREE_NS["MeshStandardMaterial"]>) => {
        const geo = track(new THREE.ConeGeometry(r, hei, 16));
        return new THREE.Mesh(geo, m);
      };
      const torus = (r: number, tube: number, m: InstanceType<THREE_NS["MeshStandardMaterial"]>) => {
        const geo = track(new THREE.TorusGeometry(r, tube, 12, 24));
        return new THREE.Mesh(geo, m);
      };

      function makeLabelSprite(text: string, color: string): InstanceType<THREE_NS["Sprite"]> {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 72;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "rgba(6,9,15,0.72)";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.font = "bold 28px ui-monospace, Menlo, monospace";
        ctx.fillStyle = color;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, canvas.width / 2, canvas.height / 2);
        const tex = track(new THREE.CanvasTexture(canvas));
        const smat = track(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
        const sprite = new THREE.Sprite(smat);
        sprite.scale.set(7.5, 1.7, 1);
        return sprite;
      }

      // ---- floor + shell ----
      const floorMat = mat(0x1a2029);
      const floor = box(96, 0.4, 56, floorMat);
      floor.position.y = -0.2;
      scene.add(floor);

      const gridHelper = new THREE.GridHelper(96, 24, 0x2a3444, 0x1c232e);
      gridHelper.position.y = 0.02;
      scene.add(gridHelper);
      cleanupFns.push(() => gridHelper.dispose());

      const wallMat = mat(0x232c3a, 0x000000, 1, 0.5);
      const wallN = box(96, 12, 0.5, wallMat);
      wallN.position.set(0, 6, -28);
      const wallS = box(96, 12, 0.5, wallMat);
      wallS.position.set(0, 6, 28);
      const wallE = box(0.5, 12, 56, wallMat);
      wallE.position.set(48, 6, 0);
      const wallW = box(0.5, 12, 56, wallMat);
      wallW.position.set(-48, 6, 0);
      scene.add(wallN, wallS, wallE, wallW);

      const lightStripMat = mat(0xffffff, 0xdfeeff, 1.6);
      const strip1 = box(70, 0.15, 1, lightStripMat);
      strip1.position.set(0, 11.4, -13);
      const strip2 = box(70, 0.15, 1, lightStripMat);
      strip2.position.set(0, 11.4, 13);
      scene.add(strip1, strip2);

      const titleSprite = makeLabelSprite("VIRTUAL FAB — CLEANROOM FLOOR", "#eeaf61");
      titleSprite.position.set(0, 11.8, -27.6);
      titleSprite.scale.set(16, 3.4, 1);
      scene.add(titleSprite);

      // ---- stations ----
      const stationRoots: { id: StationKind; group: InstanceType<THREE_NS["Group"]>; baseScale: number }[] = [];

      function colorOf(hex: string): number {
        return parseInt(hex.replace("#", "0x"), 16);
      }

      function buildTool(kind: StationKind, accentHex: string): InstanceType<THREE_NS["Group"]> {
        const group = new THREE.Group();
        const accent = colorOf(accentHex);
        const dark = mat(0x2a3140);
        const darker = mat(0x1e2430);
        const glow = mat(accent, accent, 1.4);
        const accentMat = mat(accent);

        switch (kind) {
          case "litho": {
            const cabinet = box(3.2, 3.4, 3.2, dark);
            cabinet.position.y = 1.7;
            const turret = cyl(0.6, 1.2, glow);
            turret.position.y = 4.0;
            const platen = box(1.6, 0.3, 1.6, accentMat);
            platen.position.set(0, 0.15, 2.3);
            group.add(cabinet, turret, platen);
            break;
          }
          case "furnace": {
            const rack = box(4.2, 0.3, 1.8, darker);
            rack.position.y = 0.15;
            group.add(rack);
            for (const y of [1.0, 1.85, 2.7]) {
              const tube = cyl(0.34, 3.4, glow);
              tube.rotation.z = Math.PI / 2;
              tube.position.set(0, y, 0);
              group.add(tube);
            }
            break;
          }
          case "implant": {
            const source = box(0.9, 0.9, 0.9, dark);
            source.position.set(-2.0, 1, 0);
            const beam = cyl(0.14, 3.4, accentMat);
            beam.rotation.z = Math.PI / 2;
            beam.position.set(-0.2, 1, 0);
            const chamber = box(1.3, 1.3, 1.3, dark);
            chamber.position.set(1.9, 1, 0);
            group.add(source, beam, chamber);
            for (const x of [-1.2, -0.2, 0.9]) {
              const ring = torus(0.38, 0.07, glow);
              ring.rotation.y = Math.PI / 2;
              ring.position.set(x, 1, 0);
              group.add(ring);
            }
            break;
          }
          case "etch":
          case "cvd": {
            const chamber = cyl(1.0, 1.7, dark);
            chamber.position.y = 0.85;
            const ring = torus(0.85, 0.07, glow);
            ring.position.y = 1.75;
            ring.rotation.x = Math.PI / 2;
            group.add(chamber, ring);
            if (kind === "cvd") {
              const dome = new THREE.Mesh(track(new THREE.SphereGeometry(1.0, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2)), dark);
              dome.position.y = 1.7;
              group.add(dome);
            }
            for (const x of [-0.5, 0.5]) {
              const line = cyl(0.06, 0.9, accentMat);
              line.position.set(x, 2.3, 0);
              group.add(line);
            }
            break;
          }
          case "cmp": {
            const disk = cyl(1.4, 0.25, dark);
            disk.position.y = 0.15;
            const arm = box(0.25, 0.25, 1.4, accentMat);
            arm.position.set(1.3, 0.5, 0);
            const pad = cyl(0.5, 0.2, glow);
            pad.position.set(2.0, 0.35, 0);
            group.add(disk, arm, pad);
            break;
          }
          case "metrology": {
            const pedestal = box(0.9, 1.1, 0.9, dark);
            pedestal.position.y = 0.55;
            const arm = box(0.15, 0.15, 1.6, accentMat);
            arm.rotation.y = Math.PI / 2;
            arm.position.set(0.7, 1.2, 0);
            const head = cone(0.22, 0.4, glow);
            head.rotation.x = Math.PI;
            head.position.set(1.45, 0.9, 0);
            group.add(pedestal, arm, head);
            break;
          }
          case "dicing": {
            const table = box(2.6, 0.3, 1.8, dark);
            table.position.y = 0.15;
            const blade = cyl(0.9, 0.05, glow, 32);
            blade.rotation.z = Math.PI / 2;
            blade.position.set(0, 1.0, 0);
            group.add(table, blade);
            break;
          }
          case "die-attach":
          case "wire-bond": {
            const pedestal = box(0.7, 0.7, 0.7, dark);
            pedestal.position.y = 0.35;
            const upperArm = box(0.22, 0.22, 1.1, accentMat);
            upperArm.position.set(0, 1.0, 0);
            upperArm.rotation.x = -0.5;
            const lowerArm = box(0.16, 0.16, 0.8, accentMat);
            lowerArm.position.set(0, 1.75, 0.55);
            lowerArm.rotation.x = 0.9;
            const tip = kind === "die-attach" ? box(0.3, 0.08, 0.3, glow) : cone(0.08, 0.35, glow);
            tip.position.set(0, 1.4, 1.05);
            group.add(pedestal, upperArm, lowerArm, tip);
            break;
          }
          case "mold": {
            const bottom = box(1.9, 0.3, 1.9, dark);
            bottom.position.y = 0.15;
            const top = box(1.9, 0.3, 1.9, dark);
            top.position.y = 1.7;
            const ram = cyl(0.16, 1.4, accentMat);
            ram.position.y = 0.95;
            for (const [x, z] of [[0.8, 0.8], [-0.8, -0.8]] as [number, number][]) {
              const col = cyl(0.08, 1.4, glow);
              col.position.set(x, 0.95, z);
              group.add(col);
            }
            group.add(bottom, top, ram);
            break;
          }
          case "test": {
            const enclosure = box(1.7, 1.7, 1.7, dark);
            enclosure.position.y = 0.85;
            group.add(enclosure);
            let y = 0.1;
            for (let i = 0; i < 4; i++) {
              const tray = box(1.0, 0.08, 1.0, i % 2 === 0 ? accentMat : glow);
              tray.position.set(1.6, y, 0);
              group.add(tray);
              y += 0.28;
            }
            break;
          }
        }

        const footprint = new THREE.Mesh(
          track(new THREE.CircleGeometry(3.4, 28)),
          mat(accent, accent, 0.25, 0.35),
        );
        footprint.rotation.x = -Math.PI / 2;
        footprint.position.y = 0.03;
        group.add(footprint);

        return group;
      }

      for (const st of STATIONS) {
        const group = buildTool(st.id, st.color);
        group.position.set(st.x, 0, st.z);
        group.userData.stationId = st.id;
        group.traverse((obj) => { obj.userData.stationId = st.id; });
        scene.add(group);
        stationRoots.push({ id: st.id, group, baseScale: 1 });

        const label = makeLabelSprite(st.name, st.color);
        label.position.set(st.x, 5.4, st.z);
        scene.add(label);
      }

      // ---- overhead rail + traveling carriers ----
      const railPts = STATIONS.map((s) => new THREE.Vector3(s.x, 7.5, s.z));
      const curve = new THREE.CatmullRomCurve3(railPts, true, "catmullrom", 0.4);
      const railGeo = track(new THREE.TubeGeometry(curve, 200, 0.08, 8, true));
      const railMat = mat(0x3a4152);
      const rail = new THREE.Mesh(railGeo, railMat);
      scene.add(rail);

      const carrierCount = 4;
      const carriers: { mesh: InstanceType<THREE_NS["Group"]>; t: number; speed: number }[] = [];
      for (let i = 0; i < carrierCount; i++) {
        const g = new THREE.Group();
        const bodyMat = mat(0xe8ecf2, 0x000000, 1);
        const body = box(0.95, 0.85, 0.95, bodyMat);
        const stripe = box(1.0, 0.15, 1.0, mat(colorOf(STATIONS[i % STATIONS.length].color), 0x000000, 0.4));
        stripe.position.y = -0.1;
        const led = new THREE.Mesh(track(new THREE.SphereGeometry(0.06, 8, 8)), mat(0x7CFF9C, 0x7CFF9C, 2));
        led.position.set(0.4, 0.3, 0.48);
        g.add(body, stripe, led);
        g.position.copy(curve.getPointAt(i / carrierCount));
        scene.add(g);
        carriers.push({ mesh: g, t: i / carrierCount, speed: 0.012 });
      }

      // ---- raycasting for hover/click ----
      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      let lastHover: StationKind | null = null;

      function pickStation(clientX: number, clientY: number): StationKind | null {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(stationRoots.map((s) => s.group), true);
        if (!hits.length) return null;
        return (hits[0].object.userData.stationId as StationKind) ?? null;
      }

      const onMove = (e: PointerEvent) => {
        const id = pickStation(e.clientX, e.clientY);
        if (id !== lastHover) {
          lastHover = id;
          hoverRef.current(id);
          renderer.domElement.style.cursor = id ? "pointer" : "default";
        }
      };
      const onClick = (e: PointerEvent) => {
        const id = pickStation(e.clientX, e.clientY);
        selectRef.current(id);
      };
      renderer.domElement.addEventListener("pointermove", onMove);
      renderer.domElement.addEventListener("click", onClick);
      cleanupFns.push(() => {
        renderer.domElement.removeEventListener("pointermove", onMove);
        renderer.domElement.removeEventListener("click", onClick);
      });

      // ---- animation loop ----
      const clock = new THREE.Clock();
      let rafId = 0;
      const animate = () => {
        // Throttled/parked by THE STREET when embedded (see lib/streetLod.ts).
        rafId = streetRaf(animate);
        const dt = Math.min(clock.getDelta(), 0.1);
        for (const c of carriers) {
          c.t = (c.t + c.speed * dt * 4) % 1;
          const p = curve.getPointAt(c.t);
          const ahead = curve.getPointAt((c.t + 0.004) % 1);
          c.mesh.position.copy(p);
          c.mesh.lookAt(ahead);
        }
        for (const s of stationRoots) {
          const target = lastHover === s.id ? 1.12 : 1.0;
          s.group.scale.lerp(new THREE.Vector3(target, target, target), 0.15);
        }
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
      cleanupFns.push(() => { for (const d of disposables) d.dispose(); });
    })();

    return () => {
      disposed = true;
      for (const fn of cleanupFns.reverse()) {
        try { fn(); } catch { /* already gone */ }
      }
    };
  }, []);

  return <div ref={containerRef} style={{ width: "100%", height: "100%" }} />;
}
