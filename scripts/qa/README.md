# Salafia City road QA

Automated inspection for the Southeast BOX road network. Everything runs against the real
district booted in headless Chromium, so the checks see exactly the geometry the player sees.

## Pipeline

```bash
npm run build:engine                 # public/build/sketchbook.min.js
node scripts/build-road-audit.mjs    # public/build/road-audit.js (audit engine + mesh builder)

AUDIT_STEP=2 node scripts/qa/audit-roads.mjs        # Phase 1, 2 m sampling
AUDIT_STEP=1 AUDIT_STRICT=1 node scripts/qa/audit-roads.mjs   # full pass, 1 m sampling
node scripts/qa/visual-sweep.mjs     # Phase 2, camera sweep + screenshots
```

Artefacts land in `tools/qa-output/`:

- `reports/road-audit.md` / `.json` — the audit verdict, per category and per hotspot.
- `reports/sweep-shots.json`, `screens/sweep/**` — camera sweep targets and PNGs (not committed).

## What the audit checks

Every road surface is sampled on a grid (2 m by default, 1 m strict) and each sample is
classified against the graded heightfield:

| category | rule |
| --- | --- |
| `terrain-clipping` | deck less than 0.02 m above the ground under it (grass poking through, z-fighting) |
| `floating-surface` | at-grade deck more than 0.25 m above the ground with nothing underneath |
| `sidewalk-overlap` | sidewalk slab inside another carriageway footprint |
| `missing-curb` | sidewalk run with no curb face between slab and asphalt |
| `disconnected-junction` | road end or bridge landing that does not weld into a junction |
| `extreme-slope` / `cross-slope` | longitudinal or cross fall beyond a drivable grade |

`PASS` requires zero critical findings in every category.
