# Calafia City — district plan

Coordinate system: metres, +Y up, `rotationY` degrees CCW around +Y. House and garage
prefabs model their front facade on local **-Z**, so `90°` faces west (-X) and `270°`
faces east (+X). Every number below is produced by `scripts/build-layout.mjs` from fixed
tables; nothing is randomised.

## Road module

| Piece | Prefab | Size | Notes |
| --- | --- | --- | --- |
| Straight | `avenue_straight_16m` | 16 m corridor, 16 m long | asphalt 16 wide, 2.5 m sidewalks at \|x\| 8..10.5, curb lip, 4 m expansion joints |
| Junction | `avenue_cross_16m` | 16 x 16 | asphalt fills the tile, four 2.5 m corner squares carry the sidewalk across each quadrant, four stop lines |
| Cul-de-sac | `avenue_culdesac_60m` | 28 m asphalt bulb, 60 m deep | pivot on the mouth plane, bulb 28 m down local -Z |
| Turnaround | `street_end_20m` | 9 m bulb | pivot on the road end plane, bulb 9 m down local -Z, 12 ring colliders |

Lots always sit **24 m** off a street axis, so the shared `driveway_pad` (kerb end at
local z -14.4) reaches the sidewalk band exactly. Lot pitch on the side streets is 24 m,
which leaves a 12 m side yard between neighbours.

## Built today

| District | Inspiration | Extent | Content |
| --- | --- | --- | --- |
| Ganton — Grove Street | Ganton cul-de-sac | bulb centre (0, -260), R 28 asphalt / 30.5 outer curb | 6 houses at R 50, plaza palms, fences, hydrant, lamps |
| Jefferson — the avenue | Ganton Boulevard | X = 0, Z -232 .. 88 | 9 houses at X ±24, garage at (22, -52), clothing store at (24, 35), dump lot at (44, -101), overpass at Z -210 |
| Idlewood — the cross | Idlewood / East LS grid | Z = 96, X -88 .. 88 | 4-way junction at (0, 96), 5 tiles per arm, 9 m turnarounds at X ±88, 12 lots in two rows at Z 72 / 120 |
| Idlewood — north arm | Ganton north | X = 0, Z 104 .. 184 | 5 tiles, 4 lots at Z 144 / 168, turnaround at Z 184, benches on the bulb verge |
| East Los Santos — the east street | East LS side street | X = 96, Z -104 .. 96 | junction on the cross, 12 tiles, turnaround at Z -104, 6 lots at X 72, chain fence + palm boundary on the east verge |

Totals: 1013 layout instances, 35 prefabs, 36 houses (6 cul-de-sac), 196 palms, 45 bushes,
3126 static colliders, 0 validation errors, 370 draw calls, 328 k triangles at spawn.

## Next districts (same generator, same tables)

Each phase is a self-contained block in `build-layout.mjs` plus a validator block, so a
phase can ship on its own.

### Phase 2 — Willowfield (south industrial strip)
- New east-west street at **Z = -180** meeting the avenue at a 4-way junction
  (`avenue_cross_16m` at (0, -180)), arms to X ±88 with turnarounds.
- The avenue keeps its tiling north and south of the junction; the tiles at Z -176 / -184
  are replaced by the junction.
- Arm lots at X ±54 and ±78 so the existing avenue lots at (±24, -180) stay untouched.
- Landmarks: two warehouse shells (12 x 18 m, flat roof, roller door) at (±54, -204) and
  (±78, -156); a fenced yard with `car_wreck` + `barrel` clusters; a chain fence along
  Z -216 so the overpass reads as the district edge.

### Phase 3 — close the east block into a drivable loop
- The X = 96 street is built as a dead-end street (junction at Z 96, turnaround at Z -104).
  Connecting it back to the avenue needs a corridor between Z -95 and -120, which the dump
  lot at (44, -101) and the avenue's gap fences both occupy.
- Plan: move the dump lot to (44, -150) and shift `house_gray_east` from -90 to -96, then
  run a connector at **Z = -112** from X 8 to X 88 with a junction on the avenue. That
  closes the loop avenue → cross → X 96 → Z -112 → avenue.
- Two more lots fit at X 72, Z -112 / -136 once the connector lands.

### Phase 4 — El Corona (south-west)
- West arm of the Z = 96 cross continues past the turnaround: replace `street_end_20m` at
  X -88 with a junction and run west to X -184, then south along X -184 to Z -100.
- Corner shops: reuse `clothing_store` at (-160, 60) rotated 90, plus a `parking_pad`
  forecourt.

### Phase 5 — Idlewood infill
- Fill the block bounded by X ±24, Z 104..184 behind the north-arm lots with backyard
  fences, `bush` rows and two `garage_open_door` sheds at (±40, 128).

### Phase 6 — Verona Beach edge
- North-east corner: sand strip (new `beach_sand` prefab, 60 x 30 m) from (120, 120) to
  (180, 150), boardwalk of `walkway_pad` segments, palms at 8 m pitch, two benches.

## Rules for every new district

1. No `Math.random` — every coordinate comes from a fixed table or a running counter.
2. Lots 24 m off the axis, 24 m pitch, front facade facing the street.
3. Nothing but road prefabs may stand within 8 m of a street axis.
4. Every new block needs validator coverage before it ships: tiling continuity, lot
   setback and facing, clearance from the roadway, and the house count.
5. `npm run validate:layout`, `npx tsc --noEmit`, `npm run build` must all pass, and the
   layout must stay inside `[-500, 500]` on both axes.
