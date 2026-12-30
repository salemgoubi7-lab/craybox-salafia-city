// Locked Calafia City / Southeast District style bible.
// Single source of truth for every prefab colour. Generated into
// public/assets/prefabs/style_palette.json and consumed by the runtime UI.

export const PALETTE = {
  asphalt: '#5A5C5E',
  sidewalk: '#D0CEC6',
  driveway: '#C8C6BE',
  line_yellow: '#D6B24A',
  line_white: '#E8E8E4',
  grass: '#7BA55C',
  grass_light: '#8FB86A',
  grass_dark: '#6B9550',
  dirt: '#C4B08A',
  hill_earth: '#A79475',
  hill_olive: '#8C9668',
  hill_light: '#9FA873',
  fence_wood: '#9C7A54',
  fence_chain: '#9AA0A6',
  house_blue: '#5F7D95',
  trim: '#D8D5CC',
  roof_grey: '#8B8379',
  house_pink: '#C98E7C',
  house_beige: '#B8A88A',
  house_gray: '#D9D9D4',
  palm_trunk: '#8B7355',
  palm_leaf: '#5B8C4A',
  palm_leaf_light: '#7BA55C',
  hydrant: '#C63B2F',
  overpass: '#B8B5AE',
  barrier: '#B8B5AE',
  // Derived tones inside the locked family (documented in style_palette.json).
  asphalt_edge: '#3F4144',
  curb_face: '#B0ADA6',
  glass: '#3C4650',
  wood_dark: '#7B5E3F',
  door_wood: '#6E5A46',
  garage_door: '#C6B49A',
  metal: '#8A8F94',
  concrete_base: '#A9A69E',
  roof_dark: '#6D655D',
  trim_dark: '#C3C0B7',
  leaf_shadow: '#3F6930',
};

// Palette hexes are authored display values. Prefab materials are registered with CSM (1x sun,
// not the summed cascades), and the bake applies this gamma so the lit surface lands on the
// authored colour instead of reading chalky. Tuned against rendered pixel samples.
export const ALBEDO_GAMMA = 1.45;

// Very light colours already sit high on the tone curve, so they need less compensation to
// land on their authored hex (measured on the rendered sidewalk / driveway / paint).
export const ALBEDO_GAMMA_OVERRIDES = {
  sidewalk: 1.2,
  driveway: 1.2,
  curb_top: 1.25,
  curb_face: 1.3,
  trim: 1.2,
  overpass: 1.25,
  line_white: 1.1,
  line_yellow: 1.15,
};

export const MATERIALS = {
  cb_lowpoly: { roughnessFactor: 0.85, metallicFactor: 0.0 },
};

export const STYLE_BIBLE = {
  version: 1,
  project: 'CRAY BOX — Southeast District (Calafia City)',
  unit: 'meter',
  up: '+Y',
  look: 'clean low-poly Californian suburb, vertex colours, crisp edges, no baked lights',
  sky: { top: '#8FBCE0', horizon: '#DCE8F0', sun: '#FFF4E0', fogNear: 150, fogFar: 600 },
  palette: PALETTE,
  materials: MATERIALS,
  rules: [
    'Y-up, 1 unit = 1 m, prefab pivot at bottom-centre (0,0,0) unless pivot says otherwise',
    'No embedded cameras, lights or animations in prefabs',
    'Vertex colours only (COLOR_0) + one shared material — no texture upload cost',
    'Box colliders only; doorways and garage openings stay free of colliders',
  ],
};
