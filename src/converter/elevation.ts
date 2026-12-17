/** AWS Terrain Tiles (Terrarium encoding). Free, no key. ~10 m in the US, ~30 m elsewhere. */

export const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const ELEVATION_ZOOM = 14;

export interface RgbaTile {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export type TileLoader = (z: number, x: number, y: number) => Promise<RgbaTile>;

export function tileUrl(z: number, x: number, y: number) {
  return TERRARIUM_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

/** Browser loader: fetch PNG, decode via canvas. */
export const browserTileLoader: TileLoader = async (z, x, y) => {
  const res = await fetch(tileUrl(z, x, y), { mode: 'cors' });
  if (!res.ok) throw new Error(`elevation tile HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bmp.width, bmp.height) : document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  return { width: img.width, height: img.height, data: img.data };
};

function worldPx(lat: number, lon: number, z: number): [number, number] {
  const n = 2 ** z * 256;
  const x = ((lon + 180) / 360) * n;
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  return [x, y];
}

export class ElevationSampler {
  private tiles = new Map<string, Promise<RgbaTile>>();
  constructor(
    private load: TileLoader,
    private z = ELEVATION_ZOOM,
  ) {}

  private tile(x: number, y: number) {
    const key = `${x}/${y}`;
    let t = this.tiles.get(key);
    if (!t) this.tiles.set(key, (t = this.load(this.z, x, y)));
    return t;
  }

  /** Preload all tiles covering a bbox (fewer round trips, deterministic errors). */
  async preload(points: [number, number][]) {
    const keys = new Set<string>();
    for (const [lat, lon] of points) {
      const [px, py] = worldPx(lat, lon, this.z);
      for (const dx of [-1, 1])
        for (const dy of [-1, 1]) keys.add(`${Math.floor((px + dx) / 256)}/${Math.floor((py + dy) / 256)}`);
    }
    await Promise.all([...keys].map((k) => this.tile(+k.split('/')[0], +k.split('/')[1])));
    return keys.size;
  }

  private async pixel(px: number, py: number): Promise<number> {
    const tx = Math.floor(px / 256),
      ty = Math.floor(py / 256);
    const t = await this.tile(tx, ty);
    const ix = Math.min(t.width - 1, Math.floor(px - tx * 256));
    const iy = Math.min(t.height - 1, Math.floor(py - ty * 256));
    const i = (iy * t.width + ix) * 4;
    return t.data[i] * 256 + t.data[i + 1] + t.data[i + 2] / 256 - 32768;
  }

  /** Bilinear elevation in metres. */
  async sample(lat: number, lon: number): Promise<number> {
    const [x, y] = worldPx(lat, lon, this.z);
    const x0 = Math.floor(x - 0.5),
      y0 = Math.floor(y - 0.5);
    const fx = x - 0.5 - x0,
      fy = y - 0.5 - y0;
    const [a, b, c, d] = await Promise.all([
      this.pixel(x0, y0),
      this.pixel(x0 + 1, y0),
      this.pixel(x0, y0 + 1),
      this.pixel(x0 + 1, y0 + 1),
    ]);
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  }
}
