# virtual-fab

A browser-based semiconductor process simulator: draw a mask layout, run it
through a process-step engine (oxidation, ion implant, diffusion, deposition,
etch), extract MOSFET/inverter devices from the resulting doping profile, and
view a 3D chip cross-section — plus a separate factory-floor view for
tool/lot dispatch.

Extracted from [ramandu.com](https://www.ramandu.com)'s `/fab` page
(source repo: [wintern-next](https://github.com/CrimsonCosmos/wintern-next)).
Different tool from `/fab2` (a software-defined *factory* simulator, now at
[fab2-control-plane](https://github.com/CrimsonCosmos/fab2-control-plane)) —
they share no code.

- `components/fab/engine.ts`, `physics.ts`, `device.ts`, `gds.ts`,
  `grid3d.ts`, `render.ts` — the actual process/device simulation, framework
  agnostic.
- `components/fab/FabTool.tsx`, `MaskEditor.tsx`, `StepEditor.tsx`,
  `DevicePanel.tsx`, `Charts.tsx`, `Chip3D.tsx` — the React UI.
- `components/fab/collab.ts` — the client half of real-time collaboration via
  [PartyKit](https://www.partykit.io/) (`NEXT_PUBLIC_PARTYKIT_HOST`, defaults
  to `localhost:1999`). `party/fab.ts` is the server half — one PartyKit room
  per session id, holding the authoritative design document (recipe + mask
  layout) with a monotonically increasing revision, persisted to durable room
  storage so a session survives everyone leaving and coming back days later.
  Sync model is deliberately simple full-document last-write-wins (debounced
  client-side) rather than operational transforms — the doc is a few tens of
  KB and edits happen at human speed. Run it locally with `npm run party:dev`.
- `lib/streetLod.ts` — a small frame-rate governor for when this page is
  embedded as an iframe on ramandu.com's "THE STREET"; transparently falls
  back to native `requestAnimationFrame` everywhere else (including here).
- `app/fab/` — the two Next.js route pages (`page.tsx` = the fab tool,
  `floor/page.tsx` = the factory-floor view). Included for reference; wiring
  them into a real Next.js app (routing, global CSS) is left as an exercise,
  same as the rest of this snapshot.

Typechecks clean standalone: `npm install && npx tsc --noEmit`.

## Note on sync

This is a periodic snapshot of the source published from the
[wintern-next](https://github.com/CrimsonCosmos/wintern-next) monorepo, not
a live two-way mirror — changes made here won't automatically appear on the
site, and vice versa.
