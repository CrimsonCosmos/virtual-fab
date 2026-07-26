"use client";
// Virtual Fab — top-view mask layout editor.
//
// SVG canvas in die coordinates (µm). Draw rectangles per mask layer, drag to
// move, corner-handle to resize, drag the A–A′ cutline to choose where the
// cross-section is taken. Every change flows up through onChange and re-runs
// the process simulation.

import { PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { Layout, MASK_LAYERS, MaskRect } from "./types";

const SNAP = 0.5; // µm

interface Sel {
  layer: string;
  idx: number;
}

type DragMode =
  | { kind: "draw"; x0: number; y0: number }
  | { kind: "move"; sel: Sel; dx: number; dy: number }
  | { kind: "resize"; sel: Sel; corner: number }
  | { kind: "cutline" }
  | null;

function snap(v: number): number {
  return Math.round(v / SNAP) * SNAP;
}

function norm(r: MaskRect): MaskRect {
  return {
    x0: Math.min(r.x0, r.x1),
    y0: Math.min(r.y0, r.y1),
    x1: Math.max(r.x0, r.x1),
    y1: Math.max(r.y0, r.y1),
  };
}

export default function MaskEditor({
  layout,
  onChange,
  usedLayers,
}: {
  layout: Layout;
  onChange: (l: Layout) => void;
  usedLayers: string[];
}) {
  const [active, setActive] = useState<string>(usedLayers[0] ?? "metal");
  const [sel, setSel] = useState<Sel | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragMode>(null);

  const { dieW, dieH, cutY } = layout;

  const toUm = (e: ReactPointerEvent): { x: number; y: number } => {
    const svg = svgRef.current!;
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * dieW,
      y: ((e.clientY - rect.top) / rect.height) * dieH,
    };
  };

  const update = (fn: (l: Layout) => void) => {
    const next: Layout = {
      ...layout,
      rects: Object.fromEntries(
        Object.entries(layout.rects).map(([k, v]) => [k, v.map((r) => ({ ...r }))]),
      ),
    };
    fn(next);
    onChange(next);
  };

  const onDownBackground = (e: ReactPointerEvent) => {
    const p = toUm(e);
    // near the cutline? grab it
    if (Math.abs(p.y - cutY) < 0.8) {
      dragRef.current = { kind: "cutline" };
    } else {
      setSel(null);
      dragRef.current = { kind: "draw", x0: snap(p.x), y0: snap(p.y) };
      update((l) => {
        if (!l.rects[active]) l.rects[active] = [];
        l.rects[active].push({ x0: snap(p.x), y0: snap(p.y), x1: snap(p.x), y1: snap(p.y) });
      });
      setSel({ layer: active, idx: (layout.rects[active]?.length ?? 0) });
    }
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  const onDownRect = (e: ReactPointerEvent, layer: string, idx: number) => {
    e.stopPropagation();
    const p = toUm(e);
    const r = layout.rects[layer][idx];
    setSel({ layer, idx });
    setActive(layer);
    dragRef.current = { kind: "move", sel: { layer, idx }, dx: p.x - r.x0, dy: p.y - r.y0 };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  const onDownHandle = (e: ReactPointerEvent, s: Sel, corner: number) => {
    e.stopPropagation();
    dragRef.current = { kind: "resize", sel: s, corner };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  const onMove = (e: ReactPointerEvent) => {
    const p = toUm(e);
    setCursor(p);
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === "cutline") {
      update((l) => {
        l.cutY = Math.min(dieH - 1, Math.max(1, snap(p.y)));
      });
    } else if (drag.kind === "draw") {
      update((l) => {
        const arr = l.rects[active];
        const r = arr[arr.length - 1];
        r.x1 = Math.min(dieW, Math.max(0, snap(p.x)));
        r.y1 = Math.min(dieH, Math.max(0, snap(p.y)));
      });
    } else if (drag.kind === "move") {
      update((l) => {
        const r = l.rects[drag.sel.layer][drag.sel.idx];
        const w = r.x1 - r.x0;
        const h = r.y1 - r.y0;
        r.x0 = snap(p.x - drag.dx);
        r.y0 = snap(p.y - drag.dy);
        r.x1 = r.x0 + w;
        r.y1 = r.y0 + h;
      });
    } else if (drag.kind === "resize") {
      update((l) => {
        const r = l.rects[drag.sel.layer][drag.sel.idx];
        const n = norm(r);
        if (drag.corner === 0) {
          n.x0 = snap(p.x);
          n.y0 = snap(p.y);
        } else if (drag.corner === 1) {
          n.x1 = snap(p.x);
          n.y0 = snap(p.y);
        } else if (drag.corner === 2) {
          n.x1 = snap(p.x);
          n.y1 = snap(p.y);
        } else {
          n.x0 = snap(p.x);
          n.y1 = snap(p.y);
        }
        Object.assign(r, n);
      });
    }
  };

  const onUp = () => {
    const drag = dragRef.current;
    if (drag && drag.kind === "draw") {
      // drop degenerate rects
      update((l) => {
        const arr = l.rects[active] ?? [];
        const r = arr[arr.length - 1];
        if (r && (Math.abs(r.x1 - r.x0) < SNAP / 2 || Math.abs(r.y1 - r.y0) < SNAP / 2)) {
          arr.pop();
          setSel(null);
        } else if (r) {
          Object.assign(r, norm(r));
        }
      });
    }
    dragRef.current = null;
  };

  const deleteSel = () => {
    if (!sel) return;
    update((l) => {
      l.rects[sel.layer]?.splice(sel.idx, 1);
    });
    setSel(null);
  };

  const selRect = sel ? layout.rects[sel.layer]?.[sel.idx] : null;

  // grid paths
  let minor = "";
  let major = "";
  for (let x = 0; x <= dieW; x += 1) {
    (x % 5 === 0 ? (major += `M${x} 0V${dieH}`) : (minor += `M${x} 0V${dieH}`));
  }
  for (let y = 0; y <= dieH; y += 1) {
    (y % 5 === 0 ? (major += `M0 ${y}H${dieW}`) : (minor += `M0 ${y}H${dieW}`));
  }

  return (
    <div>
      {/* layer palette */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
        {MASK_LAYERS.map((l) => {
          const count = layout.rects[l.id]?.length ?? 0;
          const used = usedLayers.includes(l.id);
          return (
            <button
              key={l.id}
              onClick={() => setActive(l.id)}
              title={used ? `${l.name} — referenced by the recipe` : `${l.name} — not used by any litho step`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                padding: "3px 8px",
                borderRadius: 6,
                fontSize: 11,
                cursor: "pointer",
                border: active === l.id ? `1px solid ${l.color}` : "1px solid rgba(255,255,255,0.12)",
                background: active === l.id ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.04)",
                color: "rgba(255,255,255,0.85)",
                opacity: used || count > 0 ? 1 : 0.45,
              }}
            >
              <span style={{ width: 9, height: 9, borderRadius: 2, background: l.color, display: "inline-block" }} />
              {l.name}
              {count > 0 ? <span style={{ opacity: 0.6 }}>({count})</span> : null}
            </button>
          );
        })}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${dieW} ${dieH}`}
        style={{
          width: "100%",
          display: "block",
          background: "#0b0f16",
          borderRadius: 8,
          border: "1px solid rgba(255,255,255,0.1)",
          touchAction: "none",
          cursor: "crosshair",
        }}
        onPointerDown={onDownBackground}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={() => setCursor(null)}
      >
        <path d={minor} stroke="rgba(255,255,255,0.05)" strokeWidth={0.04} fill="none" />
        <path d={major} stroke="rgba(255,255,255,0.10)" strokeWidth={0.06} fill="none" />

        {MASK_LAYERS.map((l) =>
          (layout.rects[l.id] ?? []).map((r, i) => {
            const n = norm(r);
            const isSel = sel?.layer === l.id && sel.idx === i;
            return (
              <rect
                key={`${l.id}-${i}`}
                x={n.x0}
                y={n.y0}
                width={Math.max(n.x1 - n.x0, 0.01)}
                height={Math.max(n.y1 - n.y0, 0.01)}
                fill={l.color}
                fillOpacity={l.id === active ? 0.38 : 0.22}
                stroke={l.color}
                strokeOpacity={isSel ? 1 : 0.75}
                strokeWidth={isSel ? 0.22 : 0.1}
                style={{ cursor: "move" }}
                onPointerDown={(e) => onDownRect(e, l.id, i)}
              />
            );
          }),
        )}

        {/* resize handles */}
        {sel && selRect
          ? (() => {
              const n = norm(selRect);
              const corners = [
                [n.x0, n.y0],
                [n.x1, n.y0],
                [n.x1, n.y1],
                [n.x0, n.y1],
              ];
              return corners.map(([cx, cy], k) => (
                <rect
                  key={k}
                  x={cx - 0.45}
                  y={cy - 0.45}
                  width={0.9}
                  height={0.9}
                  fill="#fff"
                  stroke="#000"
                  strokeWidth={0.08}
                  style={{ cursor: "nwse-resize" }}
                  onPointerDown={(e) => onDownHandle(e, sel, k)}
                />
              ));
            })()
          : null}

        {/* cutline */}
        <line x1={0} x2={dieW} y1={cutY} y2={cutY} stroke="#eeaf61" strokeWidth={0.14} strokeDasharray="1 0.6" style={{ cursor: "ns-resize" }} />
        <text x={0.5} y={cutY - 0.5} fill="#eeaf61" fontSize={1.6} fontFamily="monospace">
          A
        </text>
        <text x={dieW - 1.8} y={cutY - 0.5} fill="#eeaf61" fontSize={1.6} fontFamily="monospace">
          A′
        </text>
      </svg>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginTop: 6,
          fontSize: 11,
          color: "rgba(255,255,255,0.55)",
          fontFamily: "ui-monospace, monospace",
          minHeight: 22,
        }}
      >
        <span>
          {cursor ? `${cursor.x.toFixed(1)}, ${cursor.y.toFixed(1)} µm` : "drag to draw on the active layer"}
          {" · cross-section along A–A′"}
        </span>
        {sel && selRect ? (
          <button
            onClick={deleteSel}
            style={{
              background: "rgba(238,93,108,0.18)",
              border: "1px solid rgba(238,93,108,0.5)",
              color: "#ffb3bb",
              borderRadius: 6,
              padding: "2px 8px",
              fontSize: 11,
              cursor: "pointer",
            }}
          >
            delete rect
          </button>
        ) : null}
      </div>
    </div>
  );
}
