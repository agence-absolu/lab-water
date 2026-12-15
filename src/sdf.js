import { ABSOLU_PATH, BOUNDS } from './logo-path.js';
import { POOL, LOGO_WIDTH } from './config.js';

// Échelle logo (unités SVG) → monde, et centre de l'emprise.
export const LOGO_SCALE = LOGO_WIDTH / (BOUNDS.maxX - BOUNDS.minX);
const CX = (BOUNDS.minX + BOUNDS.maxX) / 2;
const CY = (BOUNDS.minY + BOUNDS.maxY) / 2;

/** Point du repère SVG → coordonnées monde (x, z) sur le plan d'eau. */
export function logoToWorld(x, y) {
  return { x: (x - CX) * LOGO_SCALE, z: (y - CY) * LOGO_SCALE };
}

/**
 * Champ de distance signée du logo, en unités monde (positif à l'intérieur),
 * sur une grille width × height qui couvre tout le bassin.
 * La ligne 0 correspond à z = -POOL.depth / 2 (le fond de la scène).
 */
export function buildLogoSdf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  // Monde → pixel : x ∈ [-w/2, w/2] → [0, width].
  const pxPerWorld = width / POOL.width;
  const k = LOGO_SCALE * pxPerWorld;
  ctx.setTransform(k, 0, 0, k, width / 2 - CX * k, height / 2 - CY * k);
  ctx.fill(new Path2D(ABSOLU_PATH));

  const { data } = ctx.getImageData(0, 0, width, height);
  const n = width * height;
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = data[i * 4 + 3] > 127 ? 1 : 0;

  // Distance (au carré) de chaque pixel au pixel le plus proche de l'autre région.
  const toOutside = edt(inside, width, height, 1);
  const toInside = edt(inside, width, height, 0);

  const sdf = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const d = inside[i] ? Math.sqrt(toOutside[i]) - 0.5 : -(Math.sqrt(toInside[i]) - 0.5);
    sdf[i] = d / pxPerWorld;
  }

  // Un flou d'un pixel gomme les marches du tracé pixelisé, sans émousser
  // les arêtes vives du glaçon.
  boxBlur(sdf, width, height, 1);
  return sdf;
}

/** Flou moyen séparable, en place. */
function boxBlur(data, w, h, r) {
  const tmp = new Float32Array(Math.max(w, h));
  const blurLine = (get, set, n) => {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += get(Math.min(Math.max(i, 0), n - 1));
    for (let i = 0; i < n; i++) {
      tmp[i] = sum / (2 * r + 1);
      sum += get(Math.min(i + r + 1, n - 1)) - get(Math.max(i - r, 0));
    }
    for (let i = 0; i < n; i++) set(i, tmp[i]);
  };
  for (let y = 0; y < h; y++) {
    const row = y * w;
    blurLine((x) => data[row + x], (x, v) => (data[row + x] = v), w);
  }
  for (let x = 0; x < w; x++) {
    blurLine((y) => data[y * w + x], (y, v) => (data[y * w + x] = v), h);
  }
}

const INF = 1e20;

/**
 * Transformée de distance euclidienne exacte (Felzenszwalb & Huttenlocher).
 * Renvoie, pour chaque pixel valant `region`, la distance au carré au plus
 * proche pixel qui n'en fait pas partie ; 0 ailleurs.
 */
function edt(mask, w, h, region) {
  const grid = new Float64Array(w * h);
  for (let i = 0; i < grid.length; i++) grid[i] = mask[i] === region ? INF : 0;

  const size = Math.max(w, h);
  const f = new Float64Array(size);
  const d = new Float64Array(size);
  const v = new Int32Array(size);
  const z = new Float64Array(size + 1);

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, d, v, z, h);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1d(f, d, v, z, w);
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
  }
  return grid;
}

function edt1d(f, d, v, z, n) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s;
    do {
      const r = v[k];
      s = (f[q] + q * q - (f[r] + r * r)) / (2 * q - 2 * r);
    } while (s <= z[k] && --k >= 0);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    d[q] = (q - r) * (q - r) + f[r];
  }
}
