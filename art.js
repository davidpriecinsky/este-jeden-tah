// Kreslená mapa z hexov. Všetko je SVG poskladané z pár tvarov, farby sú v style.css (--t-*, --i-*).

const HEX = '50,0 100,28.9 100,86.6 50,115.5 0,86.6 0,28.9';

const tree = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})">
  <path d="M-2.500 0h5v7h-5z" fill="var(--i-wood)"/><path d="M-13 1 0-17 13 1z" fill="var(--i-tree)"/><path d="M-10-10 0-28 10-10z" fill="var(--i-tree)"/></g>`;
const wave = (x, y) => `<path d="M${x} ${y}q5-5 10 0t10 0 10 0" fill="none" stroke="var(--i-wave)" stroke-width="2.500" stroke-linecap="round"/>`;
const wheat = (x, y) => `<g transform="translate(${x} ${y})" stroke="var(--i-gold)" stroke-width="3" stroke-linecap="round" fill="none">
  <path d="M0 0V-30M0-10l-6-6M0-10l6-6M0-19l-6-6M0-19l6-6M0-28l-5-6M0-28l5-6"/></g>`;

const ICONS = {
  forest: tree(34, 72, 1) + tree(68, 70, 0.95) + tree(51, 84, 1.25),
  mountain: `<path d="M44 86 68 46 92 86z" fill="var(--i-rock-2)"/><path d="M10 86 42 32 74 86z" fill="var(--i-rock)"/>
    <path d="M42 32 53 50.500l-6-2-5 5-5-5-6 2z" fill="var(--i-snow)"/>`,
  sea: `<path d="M52 34v30H30q15-8 22-30z" fill="var(--i-snow)"/><path d="M56 42v22h15q-11-7-15-22z" fill="var(--i-stone)"/>
    <path d="M26 68h50l-8 11H34z" fill="var(--i-wood)"/>${wave(20, 88)}${wave(50, 88)}`,
  desert: `<circle cx="74" cy="38" r="8" fill="var(--i-gold)"/><path d="M16 84 48 38 80 84z" fill="var(--i-sand)"/>
    <path d="M48 38 80 84H57z" fill="var(--i-sand-2)"/>`,
  plains: wheat(32, 82) + wheat(50, 88) + wheat(68, 82),
  city: `<path d="M22 54 50 36l28 18z" fill="var(--i-stone)"/><path d="M26 58h7v20h-7zM40 58h7v20h-7zM53 58h7v20h-7zM67 58h7v20h-7z" fill="var(--i-stone)"/>
    <path d="M20 80h60v6H20z" fill="var(--i-stone)"/><circle cx="50" cy="48" r="3" fill="var(--i-gold)"/>`,
  hills: `<path d="M44 84q22-44 46 0z" fill="var(--i-hill-2)"/><path d="M10 84q26-54 56 0z" fill="var(--i-hill)"/>`,
  snow: `<path d="M22 82a28 28 0 0 1 56 0z" fill="var(--i-snow)"/><path d="M41 82V71a9 9 0 0 1 18 0v11z" fill="var(--i-rock)"/>
    <path d="M29 66h13M58 66h13M37 58h26" stroke="var(--i-rock-2)" stroke-width="1.500"/>`,
};
export const TERRAINS = Object.keys(ICONS);

const tile = (kind, x, y, w, icon = true, gap = 0.97) => {
  const s = (w / 100) * gap;
  return `<g transform="translate(${x + (w * (1 - gap)) / 2} ${y + (w * 1.155 * (1 - gap)) / 2}) scale(${s})">
    <polygon points="${HEX}" fill="var(--t-${kind})"/>${icon ? ICONS[kind] : ''}</g>`;
};

function svg(markup, width, height, cls = '') {
  const box = document.createElement('div');
  box.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" class="${cls}" aria-hidden="true">${markup}</svg>`;
  return box.firstElementChild;
}

export const icon = (kind) => svg(ICONS[kind], 100, 115.5, 'icon');

/** Jeden hex s obrázkom, na prázdne obrazovky. */
export const bigTile = (kind) => svg(tile(kind, 0, 0, 100), 100, 116, 'big-tile');

/** Pobrežie v hlavičke: vľavo more, vpravo pevnina. */
export function scene() {
  const rows = [
    'sea water water plains forest hills mountain mountain forest desert plains hills',
    'water sea water city plains forest hills mountain desert desert forest plains',
    'water water plains plains hills forest city plains desert sea water plains',
  ];
  const w = 78;
  let out = '';
  rows.forEach((row, r) => row.split(' ').forEach((kind, c) => {
    out += tile(kind === 'water' ? 'sea' : kind, c * w + (r % 2 ? w / 2 : 0), r * w * 0.866, w, kind !== 'water');
  }));
  return svg(out, 12.5 * w, 3 * w * 0.866 + w * 0.29);
}

function hash(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Každá rozohraná hra má vlastnú mapku, vždy rovnakú podľa jej id. */
export function miniMap(id) {
  let seed = hash(id);
  const next = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 16) % n; };
  const w = 40;
  let out = '';
  const capital = next(2);
  [3, 4, 3].forEach((count, r) => {
    for (let c = 0; c < count; c++) {
      const isCapital = r === 1 && c === (capital ? 1 : 2);
      const kind = isCapital ? 'city' : TERRAINS[next(TERRAINS.length)];
      out += tile(kind === 'city' && !isCapital ? 'plains' : kind, c * w + (r % 2 ? 0 : w / 2), r * w * 0.866, w);
    }
  });
  return svg(out, 4 * w, 2 * w * 0.866 + w * 1.155, 'mini-map');
}

/** Hráč má svoj terén podľa id; kým stačia terény, dvaja nemajú rovnaký. */
export function terrainOf(members) {
  const used = new Set();
  return new Map(members.map((m) => {
    let i = hash(m.id) % TERRAINS.length;
    if (used.size < TERRAINS.length) while (used.has(i)) i = (i + 1) % TERRAINS.length;
    used.add(i);
    return [m.id, TERRAINS[i]];
  }));
}

export const moon = () => svg('<path d="M14.500 11.500A7 7 0 0 1 8 2a7 7 0 1 0 8 9z" fill="currentColor"/>', 18, 18, 'sky');
export const sun = () => svg('<circle cx="9" cy="9" r="3.600" fill="currentColor"/><path d="M9 1.500v2M9 14.500v2M1.500 9h2M14.500 9h2M3.700 3.700l1.400 1.400M12.900 12.900l1.400 1.400M14.300 3.700l-1.400 1.400M5.100 12.900l-1.400 1.400" stroke="currentColor" stroke-width="1.700" stroke-linecap="round"/>', 18, 18, 'sky');
