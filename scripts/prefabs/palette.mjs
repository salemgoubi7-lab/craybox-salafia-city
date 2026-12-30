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
  house_blue: '#7A9BB8',
  trim: '#D8D5CC',
  roof_grey: '#8B8379',
  house_pink: '#E8B4A0',
  house_beige: '#D4C4A8',
  house_gray: '#C8C8C0',
  house_white: '#E8E6DC',
  house_yellow: '#E0D4A0',
  roof_brown: '#7A5A44',
  roof_charcoal: '#4E5257',
  floor_wood: '#FFC287',
  floor_tile: '#E8DCC8',
  wall_int: '#FFEEDC',
  ceiling: '#F1EADC',
  palm_trunk: '#8B7355',
  palm_leaf: '#5B8C4A',
  palm_leaf_light: '#7BA55C',
  hydrant: '#C63B2F',
  overpass: '#B8B5AE',
  barrier: '#B8B5AE',
  // Derived tones inside the locked family (documented in style_palette.json).
  asphalt_edge: '#3F4144',
  curb_face: '#B0ADA6',
  glass: '#CFE0EA',
  wood_dark: '#7B5E3F',
  door_wood: '#6E5A46',
  garage_door: '#C6B49A',
  metal: '#8A8F94',
  concrete_base: '#A9A69E',
  roof_dark: '#6D655D',
  trim_dark: '#C3C0B7',
  leaf_shadow: '#3F6930',
};

// Palette hexes are authored sRGB display values. The renderer writes sRGB (renderer.outputEncoding),
// so vertex colours are converted with the sRGB transfer function (gamma 2.2) and land back on the
// authored hex once the light and tone mapping are applied.
export const ALBEDO_GAMMA = 2.2;

// Per-key tweaks kept for the few tones that read a touch darker after ACES tone mapping.
export const ALBEDO_GAMMA_OVERRIDES = {
  line_white: 2.1,
  line_yellow: 2.1,
  glass: 2.05,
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
