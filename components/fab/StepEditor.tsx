"use client";
// Virtual Fab — recipe (process flow) editor: ordered step list, inline
// parameter forms with live physics readouts, add/remove/reorder.

import { ChangeEvent, ReactNode, useState } from "react";
import { MASK_LAYERS, Recipe, RecipeStep, Step, StepKind, uid } from "./types";
import { dealGrove, dtUm2, fmtLen, fmtSci, implantRange, predepDose } from "./physics";
import { stepLabel } from "./engine";

export const STEP_CATEGORY: Record<StepKind, { color: string; group: string }> = {
  oxidize: { color: "#eeaf61", group: "furnace" },
  anneal: { color: "#eeaf61", group: "furnace" },
  predep: { color: "#eeaf61", group: "furnace" },
  "forming-gas": { color: "#eeaf61", group: "furnace" },
  deposit: { color: "#7ec8d8", group: "film" },
  "spin-resist": { color: "#7ec8d8", group: "film" },
  litho: { color: "#ce4993", group: "pattern" },
  etch: { color: "#ce4993", group: "pattern" },
  "strip-resist": { color: "#ce4993", group: "pattern" },
  implant: { color: "#6ab0ff", group: "doping" },
  cmp: { color: "#c9ccd4", group: "planarize" },
};

const BLURBS: Record<StepKind, string> = {
  oxidize:
    "Grows SiO₂ by consuming silicon (0.46× the grown thickness). Blocked by nitride — that's how LOCOS isolation works. Any furnace time also diffuses every dopant already in the wafer.",
  deposit: "Adds a conformal thin film on top of everything.",
  "spin-resist": "Coats the wafer with photoresist. Resist planarizes topography somewhat.",
  litho: "Expose through a mask layer + develop. Positive tone: resist stays under drawn (chrome) shapes. Dark-field flips it. Misalignment shifts the image.",
  etch: "Removes the target material where it's exposed. Anisotropy 1 = vertical RIE sidewalls; 0 = wet etch that undercuts the mask by ~the etch depth.",
  "strip-resist": "O₂ plasma ash removes all photoresist.",
  implant: "Ballistic doping: Gaussian at the projected range Rp. Masked by anything thick enough — including the poly gate (self-alignment).",
  predep: "Furnace doping from a solid-solubility surface source (no implanter needed). Dose grows with √(Dt). Blocked by >30 nm of oxide.",
  anneal: "Inert drive-in: activates dopants and diffuses them, σ² += 2Dt. Also spreads junctions laterally under mask edges.",
  cmp: "Chemical-mechanical polish: shaves everything above a plane. Planarizes topography.",
  "forming-gas": "425 °C H₂/N₂ sinter. Passivates interface traps and fixed charge — watch Vth shift toward its ideal value.",
};

const DEFAULT_STEPS: Record<StepKind, Step> = {
  oxidize: { kind: "oxidize", ambient: "dry", tempC: 1000, minutes: 30 },
  deposit: { kind: "deposit", mat: "oxide", nm: 300, method: "CVD" },
  "spin-resist": { kind: "spin-resist", nm: 800 },
  litho: { kind: "litho", maskLayer: "metal", invert: false, alignUm: 0 },
  etch: { kind: "etch", target: "oxide", mode: "all", nm: 100, aniso: 0.9 },
  "strip-resist": { kind: "strip-resist" },
  implant: { kind: "implant", species: "P", keV: 60, dose: 1e13 },
  predep: { kind: "predep", species: "B", tempC: 950, minutes: 30 },
  anneal: { kind: "anneal", tempC: 1000, minutes: 30 },
  cmp: { kind: "cmp", removeUm: 0.5 },
  "forming-gas": { kind: "forming-gas" },
};

const ADD_GROUPS: { name: string; kinds: StepKind[] }[] = [
  { name: "Furnace", kinds: ["oxidize", "anneal", "predep", "forming-gas"] },
  { name: "Films", kinds: ["deposit", "spin-resist"] },
  { name: "Pattern", kinds: ["litho", "etch", "strip-resist"] },
  { name: "Dope", kinds: ["implant"] },
  { name: "Polish", kinds: ["cmp"] },
];

// ---------------------------------------------------------------------------

const rowFont = "ui-monospace, SFMono-Regular, Menlo, monospace";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "rgba(255,255,255,0.7)" }}>
      <span style={{ minWidth: 62 }}>{label}</span>
      {children}
    </label>
  );
}

const inputStyle: React.CSSProperties = {
  background: "rgba(0,0,0,0.35)",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: 5,
  color: "#fff",
  padding: "3px 6px",
  fontSize: 11.5,
  fontFamily: rowFont,
  width: 76,
};

function Num({
  value,
  onChange,
  min,
  max,
  step,
  unit,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  unit: string;
}) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const v = parseFloat(e.target.value);
          if (isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
        }}
        style={inputStyle}
      />
      <span style={{ fontSize: 10.5, opacity: 0.6 }}>{unit}</span>
    </span>
  );
}

function Sci({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      type="text"
      value={text ?? fmtSci(value)}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseFloat(e.target.value);
        if (isFinite(v) && v > 0) onChange(v);
      }}
      onBlur={() => setText(null)}
      style={{ ...inputStyle, width: 70 }}
    />
  );
}

function Select<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      style={{ ...inputStyle, width: "auto", cursor: "pointer" }}
    >
      {options.map(([v, label]) => (
        <option key={v} value={v} style={{ background: "#1a1a2e" }}>
          {label}
        </option>
      ))}
    </select>
  );
}

// ---------------------------------------------------------------------------

function StepForm({ step, onChange }: { step: Step; onChange: (s: Step) => void }) {
  const set = (patch: Partial<Step>) => onChange({ ...step, ...patch } as Step);

  switch (step.kind) {
    case "oxidize": {
      const grown = dealGrove(step.ambient, step.tempC, step.minutes, 0);
      return (
        <>
          <Field label="ambient">
            <Select value={step.ambient} onChange={(v) => set({ ambient: v })} options={[["dry", "dry O₂"], ["wet", "wet H₂O"]]} />
          </Field>
          <Field label="temp"><Num value={step.tempC} onChange={(v) => set({ tempC: v })} min={700} max={1200} step={25} unit="°C" /></Field>
          <Field label="time"><Num value={step.minutes} onChange={(v) => set({ minutes: v })} min={1} max={600} step={5} unit="min" /></Field>
          <Hint>≈ {fmtLen(grown)} on bare Si (Deal–Grove)</Hint>
        </>
      );
    }
    case "deposit":
      return (
        <>
          <Field label="film">
            <Select
              value={step.mat}
              onChange={(v) => set({ mat: v, method: v === "metal" ? "Sputter" : v === "oxide" ? "CVD" : "LPCVD" })}
              options={[["oxide", "SiO₂"], ["nitride", "Si₃N₄"], ["poly", "polysilicon"], ["metal", "aluminum"]]}
            />
          </Field>
          <Field label="thickness"><Num value={step.nm} onChange={(v) => set({ nm: v })} min={10} max={2000} step={10} unit="nm" /></Field>
        </>
      );
    case "spin-resist":
      return (
        <Field label="thickness"><Num value={step.nm} onChange={(v) => set({ nm: v })} min={200} max={2000} step={50} unit="nm" /></Field>
      );
    case "litho":
      return (
        <>
          <Field label="mask">
            <Select
              value={step.maskLayer}
              onChange={(v) => set({ maskLayer: v })}
              options={MASK_LAYERS.map((l) => [l.id, l.name])}
            />
          </Field>
          <Field label="dark-field">
            <input type="checkbox" checked={step.invert} onChange={(e) => set({ invert: e.target.checked })} />
            <span style={{ fontSize: 10.5, opacity: 0.6 }}>open the drawn shapes (windows)</span>
          </Field>
          <Field label="misalign">
            <input
              type="range"
              min={-2}
              max={2}
              step={0.1}
              value={step.alignUm}
              onChange={(e) => set({ alignUm: parseFloat(e.target.value) })}
              style={{ width: 110 }}
            />
            <span style={{ fontSize: 10.5, width: 52 }}>{step.alignUm.toFixed(1)} µm</span>
          </Field>
        </>
      );
    case "etch": {
      const style = step.aniso >= 0.85 ? "RIE (vertical)" : step.aniso <= 0.2 ? "wet (undercuts)" : "plasma";
      return (
        <>
          <Field label="target">
            <Select
              value={step.target}
              onChange={(v) => set({ target: v })}
              options={[["oxide", "SiO₂"], ["nitride", "Si₃N₄"], ["poly", "polysilicon"], ["metal", "aluminum"], ["si", "silicon"]]}
            />
          </Field>
          <Field label="mode">
            <Select value={step.mode} onChange={(v) => set({ mode: v })} options={[["all", "to endpoint (clear film)"], ["timed", "timed depth"]]} />
          </Field>
          {step.mode === "timed" ? (
            <Field label="depth"><Num value={step.nm} onChange={(v) => set({ nm: v })} min={5} max={3000} step={5} unit="nm" /></Field>
          ) : null}
          <Field label="anisotropy">
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={step.aniso}
              onChange={(e) => set({ aniso: parseFloat(e.target.value) })}
              style={{ width: 110 }}
            />
            <span style={{ fontSize: 10.5, width: 100 }}>{step.aniso.toFixed(2)} — {style}</span>
          </Field>
        </>
      );
    }
    case "implant": {
      const { rp, drp } = implantRange(step.species, step.keV);
      return (
        <>
          <Field label="species">
            <Select value={step.species} onChange={(v) => set({ species: v })} options={[["B", "B (p)"], ["P", "P (n)"], ["As", "As (n)"]]} />
          </Field>
          <Field label="energy"><Num value={step.keV} onChange={(v) => set({ keV: v })} min={5} max={300} step={5} unit="keV" /></Field>
          <Field label="dose"><Sci value={step.dose} onChange={(v) => set({ dose: v })} /><span style={{ fontSize: 10.5, opacity: 0.6 }}>cm⁻²</span></Field>
          <Hint>Rp = {fmtLen(rp)}, ΔRp = {fmtLen(drp)} in Si</Hint>
        </>
      );
    }
    case "predep": {
      const q = predepDose(step.species, step.tempC, step.minutes);
      return (
        <>
          <Field label="species">
            <Select value={step.species} onChange={(v) => set({ species: v })} options={[["B", "B (p)"], ["P", "P (n)"], ["As", "As (n)"]]} />
          </Field>
          <Field label="temp"><Num value={step.tempC} onChange={(v) => set({ tempC: v })} min={800} max={1200} step={25} unit="°C" /></Field>
          <Field label="time"><Num value={step.minutes} onChange={(v) => set({ minutes: v })} min={1} max={240} step={5} unit="min" /></Field>
          <Hint>Q ≈ {fmtSci(q)} cm⁻² (solid-solubility limited)</Hint>
        </>
      );
    }
    case "anneal": {
      const spread = Math.sqrt(2 * dtUm2("B", step.tempC, step.minutes));
      return (
        <>
          <Field label="temp"><Num value={step.tempC} onChange={(v) => set({ tempC: v })} min={700} max={1200} step={25} unit="°C" /></Field>
          <Field label="time"><Num value={step.minutes} onChange={(v) => set({ minutes: v })} min={1} max={600} step={5} unit="min" /></Field>
          <Hint>boron spreads √(2Dt) ≈ {fmtLen(spread)}</Hint>
        </>
      );
    }
    case "cmp":
      return (
        <Field label="remove"><Num value={step.removeUm} onChange={(v) => set({ removeUm: v })} min={0.05} max={3} step={0.05} unit="µm" /></Field>
      );
    case "strip-resist":
    case "forming-gas":
      return null;
  }
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <div style={{ fontSize: 10.5, color: "#eeaf61", opacity: 0.9, fontFamily: rowFont }}>{children}</div>
  );
}

// ---------------------------------------------------------------------------

export default function StepEditor({
  recipe,
  onChange,
  activeStepId,
  onJumpTo,
}: {
  recipe: Recipe;
  onChange: (r: Recipe) => void;
  activeStepId: string | null; // step at the timeline cursor
  onJumpTo: (stepId: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const replaceSteps = (steps: RecipeStep[]) => onChange({ ...recipe, steps });

  const updateStep = (id: string, step: Step) =>
    replaceSteps(recipe.steps.map((rs) => (rs.id === id ? { ...rs, step } : rs)));

  const toggle = (id: string) =>
    replaceSteps(recipe.steps.map((rs) => (rs.id === id ? { ...rs, enabled: !rs.enabled } : rs)));

  const remove = (id: string) => replaceSteps(recipe.steps.filter((rs) => rs.id !== id));

  const duplicate = (id: string) => {
    const i = recipe.steps.findIndex((rs) => rs.id === id);
    if (i < 0) return;
    const copy: RecipeStep = { id: uid("st"), step: { ...recipe.steps[i].step }, enabled: true };
    const steps = [...recipe.steps];
    steps.splice(i + 1, 0, copy);
    replaceSteps(steps);
  };

  const move = (id: string, dir: -1 | 1) => {
    const i = recipe.steps.findIndex((rs) => rs.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= recipe.steps.length) return;
    const steps = [...recipe.steps];
    [steps[i], steps[j]] = [steps[j], steps[i]];
    replaceSteps(steps);
  };

  const add = (kind: StepKind) => {
    replaceSteps([...recipe.steps, { id: uid("st"), step: { ...DEFAULT_STEPS[kind] }, enabled: true }]);
    setAddOpen(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ fontSize: 11, color: "rgba(255,255,255,0.55)", marginBottom: 2 }}>
        substrate: {recipe.substrate.type}-type, {fmtSci(recipe.substrate.conc)} cm⁻³ ·{" "}
        <SubstrateEditor recipe={recipe} onChange={onChange} />
      </div>

      {recipe.steps.map((rs, i) => {
        const cat = STEP_CATEGORY[rs.step.kind];
        const isOpen = openId === rs.id;
        const isActive = activeStepId === rs.id;
        return (
          <div
            key={rs.id}
            style={{
              borderRadius: 7,
              border: isActive ? `1px solid ${cat.color}` : "1px solid rgba(255,255,255,0.09)",
              background: isActive ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.03)",
              overflow: "hidden",
            }}
          >
            <div
              role="button"
              tabIndex={0}
              onClick={() => {
                setOpenId(isOpen ? null : rs.id);
                onJumpTo(rs.id);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setOpenId(isOpen ? null : rs.id);
                  onJumpTo(rs.id);
                }
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                padding: "5px 8px",
                cursor: "pointer",
                opacity: rs.enabled ? 1 : 0.4,
              }}
            >
              <span
                style={{
                  width: 20,
                  textAlign: "right",
                  fontSize: 10,
                  color: "rgba(255,255,255,0.45)",
                  fontFamily: rowFont,
                }}
              >
                {i + 1}
              </span>
              <span style={{ width: 8, height: 8, borderRadius: 2, background: cat.color, flexShrink: 0 }} />
              <span style={{ fontSize: 12, color: "rgba(255,255,255,0.9)", flex: 1, fontFamily: rowFont }}>
                {stepLabel(rs.step)}
              </span>
              <input
                type="checkbox"
                checked={rs.enabled}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggle(rs.id)}
                title="enable/disable this step"
                style={{ cursor: "pointer" }}
              />
            </div>
            {isOpen ? (
              <div style={{ padding: "6px 10px 10px 35px", display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid rgba(255,255,255,0.07)" }}>
                <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.5)", lineHeight: 1.45 }}>{BLURBS[rs.step.kind]}</div>
                <StepForm step={rs.step} onChange={(s) => updateStep(rs.id, s)} />
                <div style={{ display: "flex", gap: 5, marginTop: 2 }}>
                  <MiniBtn onClick={() => move(rs.id, -1)}>↑</MiniBtn>
                  <MiniBtn onClick={() => move(rs.id, 1)}>↓</MiniBtn>
                  <MiniBtn onClick={() => duplicate(rs.id)}>duplicate</MiniBtn>
                  <MiniBtn danger onClick={() => remove(rs.id)}>delete</MiniBtn>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}

      <div style={{ position: "relative", marginTop: 4 }}>
        <button
          onClick={() => setAddOpen((v) => !v)}
          style={{
            width: "100%",
            background: "rgba(255,255,255,0.06)",
            border: "1px dashed rgba(255,255,255,0.25)",
            color: "rgba(255,255,255,0.75)",
            borderRadius: 7,
            padding: "6px 0",
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          + add step
        </button>
        {addOpen ? (
          <div
            style={{
              marginTop: 5,
              border: "1px solid rgba(255,255,255,0.15)",
              borderRadius: 8,
              background: "rgba(10,14,22,0.97)",
              padding: 8,
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            {ADD_GROUPS.map((g) => (
              <div key={g.name} style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                <span style={{ fontSize: 10, color: "rgba(255,255,255,0.4)", width: 48 }}>{g.name}</span>
                {g.kinds.map((k) => (
                  <button
                    key={k}
                    onClick={() => add(k)}
                    style={{
                      background: "rgba(255,255,255,0.07)",
                      border: `1px solid ${STEP_CATEGORY[k].color}55`,
                      color: "rgba(255,255,255,0.85)",
                      borderRadius: 6,
                      padding: "3px 8px",
                      fontSize: 11,
                      cursor: "pointer",
                      fontFamily: rowFont,
                    }}
                  >
                    {k}
                  </button>
                ))}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SubstrateEditor({ recipe, onChange }: { recipe: Recipe; onChange: (r: Recipe) => void }) {
  return (
    <span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}>
      <select
        value={recipe.substrate.type}
        onChange={(e) =>
          onChange({ ...recipe, substrate: { ...recipe.substrate, type: e.target.value as "p" | "n" } })
        }
        style={{ ...inputStyle, width: "auto", padding: "1px 4px", fontSize: 10.5 }}
      >
        <option value="p" style={{ background: "#1a1a2e" }}>p</option>
        <option value="n" style={{ background: "#1a1a2e" }}>n</option>
      </select>
      <Sci
        value={recipe.substrate.conc}
        onChange={(v) => onChange({ ...recipe, substrate: { ...recipe.substrate, conc: v } })}
      />
    </span>
  );
}

function MiniBtn({
  children,
  onClick,
  danger,
}: {
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        background: danger ? "rgba(238,93,108,0.15)" : "rgba(255,255,255,0.07)",
        border: danger ? "1px solid rgba(238,93,108,0.45)" : "1px solid rgba(255,255,255,0.18)",
        color: danger ? "#ffb3bb" : "rgba(255,255,255,0.8)",
        borderRadius: 5,
        padding: "2px 8px",
        fontSize: 10.5,
        cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}
