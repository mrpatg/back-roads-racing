import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import type { Scene } from '@babylonjs/core/scene';
import { rng } from '../../src/track/geo.ts';
import type { Surface } from '../../src/track/schema.ts';

/** Same canvas-drawn textures as the Three.js build, wrapped as Babylon DynamicTextures. */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function finish(c: HTMLCanvasElement, scene: Scene, repeat = true, sampling = Texture.TRILINEAR_SAMPLINGMODE) {
  const t = new DynamicTexture('canvas', c, scene, true, sampling);
  t.wrapU = t.wrapV = repeat ? Texture.WRAP_ADDRESSMODE : Texture.CLAMP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 4;
  t.update(true);
  return t;
}

function speckle(ctx: CanvasRenderingContext2D, w: number, h: number, n: number, colors: string[], seed: number) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[Math.floor(R() * colors.length)];
    const s = 1 + R() * 2;
    ctx.fillRect(R() * w, R() * h, s, s);
  }
}

/** Road textures: u runs across the road (0 = left edge), v along it (1 unit = 10 m). */
export function roadTexture(surface: Surface, scene: Scene): DynamicTexture {
  const [c, ctx] = canvas(128, 256);
  if (surface === 'asphalt') {
    ctx.fillStyle = '#4a4c52';
    ctx.fillRect(0, 0, 128, 256);
    speckle(ctx, 128, 256, 1400, ['#55575d', '#3f4146', '#5d5f66'], 1);
    ctx.fillStyle = '#e9e6dc';
    ctx.fillRect(4, 0, 4, 256);
    ctx.fillRect(120, 0, 4, 256);
    ctx.fillStyle = '#e8c33a';
    ctx.fillRect(61, 0, 3, 150);
    ctx.fillRect(65, 0, 3, 150);
  } else if (surface === 'gravel') {
    ctx.fillStyle = '#9b8f7a';
    ctx.fillRect(0, 0, 128, 256);
    speckle(ctx, 128, 256, 2600, ['#b3a68e', '#857a66', '#a89c84', '#6f6656'], 2);
    ctx.fillStyle = 'rgba(80,70,58,0.25)';
    ctx.fillRect(30, 0, 14, 256);
    ctx.fillRect(84, 0, 14, 256);
  } else {
    ctx.fillStyle = '#8a6a48';
    ctx.fillRect(0, 0, 128, 256);
    speckle(ctx, 128, 256, 1800, ['#7a5c3e', '#9a7854', '#6c5036'], 3);
    ctx.fillStyle = 'rgba(60,40,25,0.3)';
    ctx.fillRect(28, 0, 16, 256);
    ctx.fillRect(84, 0, 16, 256);
  }
  return finish(c, scene);
}

export function checkerTexture(scene: Scene): DynamicTexture {
  const [c, ctx] = canvas(64, 16);
  for (let x = 0; x < 16; x++)
    for (let y = 0; y < 4; y++) {
      ctx.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4';
      ctx.fillRect(x * 4, y * 4, 4, 4);
    }
  return finish(c, scene, true, Texture.NEAREST_NEAREST_MIPLINEAR);
}

export function bannerTexture(scene: Scene, text: string, bg = '#d6332a'): DynamicTexture {
  const [c, ctx] = canvas(512, 64);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 64);
  for (let x = 0; x < 8; x++) {
    ctx.fillStyle = x % 2 ? '#111' : '#fff';
    ctx.fillRect(x * 8, 0, 8, 32);
    ctx.fillStyle = x % 2 ? '#fff' : '#111';
    ctx.fillRect(x * 8, 32, 8, 32);
    ctx.fillStyle = x % 2 ? '#111' : '#fff';
    ctx.fillRect(448 + x * 8, 0, 8, 32);
    ctx.fillStyle = x % 2 ? '#fff' : '#111';
    ctx.fillRect(448 + x * 8, 32, 8, 32);
  }
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 40px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 34);
  return finish(c, scene, false);
}

export function chevronTexture(scene: Scene): DynamicTexture {
  const [c, ctx] = canvas(64, 64);
  ctx.fillStyle = '#f2c230';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#111';
  ctx.beginPath();
  ctx.moveTo(18, 8);
  ctx.lineTo(42, 32);
  ctx.lineTo(18, 56);
  ctx.lineTo(28, 56);
  ctx.lineTo(52, 32);
  ctx.lineTo(28, 8);
  ctx.fill();
  return finish(c, scene, false);
}
