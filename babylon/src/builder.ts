import earcut from 'earcut';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { CreateBoxVertexData } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Material } from '@babylonjs/core/Materials/material';
import type { Texture } from '@babylonjs/core/Materials/Textures/texture';
import type { Scene } from '@babylonjs/core/scene';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { ContextIndex, groundAt, placeDecor } from '../../src/track/decor.ts';
import { noise1 } from '../../src/track/geo.ts';
import { SHOULDER, TrackPath, type Sample } from '../../src/track/path.ts';
import { type AreaKind, type DecorKind, type Surface, type Track, SURFACES } from '../../src/track/schema.ts';
import { hex, instanceMatrices, merge, part, setInstances, Soup, type Vector3Like } from './geom.ts';
import { propSoup } from './models.ts';
import { bannerTexture, checkerTexture, chevronTexture, roadTexture } from './textures.ts';

export interface BuiltTrack {
  meshes: Mesh[];
  path: TrackPath;
  startSample: number;
  finishSample: number;
  checkpointSamples: number[];
  bounds: { min: Vector3Like; max: Vector3Like };
  /** Shared flat-shaded vertex-color material (also used by the kart). */
  propMat: StandardMaterial;
  dispose(): void;
}

const CHUNK = 120;
const TERRAIN_COLS = [1.5, 4, 10, 22, 40, 65, 95];

const AREA_COLORS: Record<AreaKind | 'none', string> = {
  woods: '#3e6a2e',
  farmland: '#a9a955',
  meadow: '#7ea548',
  water: '#4a7896',
  residential: '#77a24a',
  industrial: '#8d8a7e',
  rock: '#8a8578',
  other: '#6a9140',
  none: '#5e8a38',
};

export function lambert(scene: Scene, name: string, opts: { color?: string; map?: Texture; doubleSided?: boolean; unlit?: boolean } = {}) {
  const m = new StandardMaterial(name, scene);
  // Our geometry is wound counter-clockwise (Three.js / OpenGL convention) in a right-handed scene.
  m.sideOrientation = Material.CounterClockWiseSideOrientation;
  m.specularColor = Color3.Black();
  m.diffuseColor = opts.color ? hex(opts.color) : Color3.White();
  if (opts.map) m.diffuseTexture = opts.map;
  if (opts.doubleSided) m.backFaceCulling = false;
  if (opts.unlit) {
    m.disableLighting = true;
    m.emissiveColor = Color3.White();
  }
  return m;
}

export function buildTrack(track: Track, scene: Scene): BuiltTrack {
  const path = new TrackPath(track);
  const ctx = new ContextIndex(path);
  const meshes: Mesh[] = [];
  const mats: StandardMaterial[] = [];
  const texs: Texture[] = [];
  const add = (m: Mesh | null) => {
    if (m) meshes.push(m);
    return m;
  };
  const mat = (m: StandardMaterial) => (mats.push(m), m);
  const tex = <T extends Texture>(t: T) => (texs.push(t), t);
  const S = path.samples;
  const M = S.length;
  const lastIdx = path.closed ? M : M - 1; // closed: index M wraps to 0

  const vtx = (k: number) => S[k % M];
  const sOf = (k: number) => (k >= M ? path.length : S[k].s);

  // ---------- road ----------
  const roadMats = SURFACES.map((s) => {
    const m = mat(lambert(scene, `road-${s}`, { map: tex(roadTexture(s, scene)) }));
    m.zOffset = -1;
    return m;
  });
  const propMat = mat(lambert(scene, 'vcolor'));
  const tmpC = new Color3();
  const rock = hex('#7d7564');

  for (let a = 0; a < lastIdx; a += CHUNK) {
    const b = Math.min(a + CHUNK, lastIdx);
    // Road ribbon: one mesh per surface present in this chunk.
    const pos: number[] = [],
      uv: number[] = [];
    const bySurface: number[][] = SURFACES.map(() => []);
    for (let k = a; k <= b; k++) {
      const sm = vtx(k);
      for (const side of [-1, 1]) {
        pos.push(sm.p.x + sm.r.x * side * sm.half, sm.p.y + 0.02, sm.p.z + sm.r.z * side * sm.half);
        uv.push(side < 0 ? 0 : 1, sOf(k) / 10);
      }
      if (k < b) {
        const i = (k - a) * 2;
        bySurface[SURFACES.indexOf(sm.surface)].push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
      }
    }
    bySurface.forEach((idx, si) => {
      if (!idx.length) return;
      const m = new Mesh(`road-${a}-${si}`, scene);
      const vd = new VertexData();
      vd.positions = pos;
      vd.uvs = uv;
      vd.indices = idx;
      vd.normals = smoothNormals(pos, idx);
      vd.applyToMesh(m, false);
      m.material = roadMats[si];
      add(m);
    });

    // Shoulders + terrain skirt (vertex colored, flat shaded)
    const gp: number[] = [],
      gc: number[] = [];
    const cols = 2 + TERRAIN_COLS.length; // per side
    const perSample = cols * 2;
    for (let k = a; k <= b; k++) {
      const kk = k % M;
      const sm = vtx(k);
      for (const side of [-1, 1] as const) {
        const inner = (sm.curv > 0 && side > 0) || (sm.curv < 0 && side < 0);
        const maxOff = inner && Math.abs(sm.curv) > 1e-4 ? 0.92 / Math.abs(sm.curv) : Infinity;
        const edge = sm.half + SHOULDER;
        const offs = [sm.half, edge, ...TERRAIN_COLS.map((o) => Math.max(edge + 1, Math.min(edge + o, maxOff)))];
        offs.forEach((o, ci) => {
          let y: number;
          if (sm.tunnel) y = sm.p.y + (ci < 2 ? -0.03 : 4 + o * 0.2);
          else if (ci === 0) y = sm.p.y - 0.01;
          else if (ci === 1) y = sm.p.y - 0.08;
          else y = path.terrainY(kk, side, o);
          const x = sm.p.x + sm.r.x * side * o,
            z = sm.p.z + sm.r.z * side * o;
          gp.push(x, y, z);
          if (ci < 2) tmpC.copyFrom(hex(shoulderColor(sm.surface)));
          else {
            const area = ctx.areaAt(x, z) ?? 'none';
            tmpC.copyFrom(hex(AREA_COLORS[area]));
            const steep = Math.abs(y - sm.p.y) / Math.max(1, o - edge);
            if (area !== 'water' && steep > 0.6) Color3.LerpToRef(tmpC, rock, 0.6, tmpC);
            if (area === 'farmland' && Math.floor(sm.s / 18) % 2) offsetHSL(tmpC, 0.02, 0, -0.05);
            offsetHSL(tmpC, 0, 0, noise1(path.seed + 77, x * 0.05 + z * 0.031) * 0.04);
          }
          gc.push(tmpC.r, tmpC.g, tmpC.b);
        });
      }
    }
    const soup = new Soup();
    const P = (i: number) => ({ x: gp[i * 3], y: gp[i * 3 + 1], z: gp[i * 3 + 2] });
    const C = (i: number) => new Color3(gc[i * 3], gc[i * 3 + 1], gc[i * 3 + 2]);
    const T = (i: number, j: number, k: number) => soup.tri(P(i), P(j), P(k), C(i), C(j), C(k));
    for (let k = a; k < b; k++) {
      const base = (k - a) * perSample;
      for (let s = 0; s < 2; s++) {
        for (let c = 0; c < cols - 1; c++) {
          const i0 = base + s * cols + c,
            i1 = i0 + 1,
            j0 = i0 + perSample,
            j1 = i1 + perSample;
          // Wind triangles so the upward face points up on both sides.
          if (s === 0) {
            T(i0, j0, i1);
            T(i1, j0, j1);
          } else {
            T(i0, i1, j0);
            T(i1, j1, j0);
          }
        }
      }
    }
    add(soup.toMesh(`ground-${a}`, scene, propMat));
  }

  // ---------- barriers ----------
  const bar = new Soup();
  const railCol = hex('#b8bec4'),
    woodCol = hex('#8a6440'),
    red = hex('#d0352b'),
    white = hex('#f0f0f0');
  const posts: { x: number; y: number; z: number; rot: number; kind: 'steel' | 'wood' }[] = [];
  const edgePt = (sm: Sample, side: number, off: number, h: number) =>
    new Vector3(sm.p.x + sm.r.x * side * off, sm.p.y + h, sm.p.z + sm.r.z * side * off);
  for (const side of [-1, 1]) {
    for (let k = 0; k < lastIdx; k++) {
      const a = vtx(k),
        b = vtx(k + 1);
      const style = side < 0 ? a.barrierL : a.barrierR;
      const styleB = side < 0 ? b.barrierL : b.barrierR;
      const wa = path.wallOffset(a),
        wb = path.wallOffset(b);
      if (style === 'guardrail' && styleB === 'guardrail') {
        bar.quad(edgePt(a, side, wa, 0.45), edgePt(b, side, wb, 0.45), edgePt(b, side, wb, 0.85), edgePt(a, side, wa, 0.85), railCol);
      } else if (style === 'fence' && styleB === 'fence') {
        for (const h of [0.45, 0.85])
          bar.quad(edgePt(a, side, wa, h), edgePt(b, side, wb, h), edgePt(b, side, wb, h + 0.1), edgePt(a, side, wa, h + 0.1), woodCol);
      } else if (style === 'curb' && styleB === 'curb') {
        const col = Math.floor(k / 2) % 2 ? red : white;
        bar.quad(edgePt(a, side, wa - 0.6, 0.0), edgePt(b, side, wb - 0.6, 0.0), edgePt(b, side, wb, 0.3), edgePt(a, side, wa, 0.3), col);
      }
      if (k % 2 === 0 && (style === 'guardrail' || style === 'fence')) {
        const p = edgePt(a, side, wa + 0.05, 0);
        posts.push({ x: p.x, y: p.y, z: p.z, rot: Math.atan2(a.t.x, a.t.z), kind: style === 'guardrail' ? 'steel' : 'wood' });
      }
    }
  }
  // Bridge deck edges + tunnel tubes
  const tunnelCol = hex('#4b4a48'),
    deckCol = hex('#8d8d88');
  for (let k = 0; k < lastIdx; k++) {
    const a = vtx(k),
      b = vtx(k + 1);
    if (a.bridge && b.bridge)
      for (const side of [-1, 1]) {
        const wa = path.wallOffset(a),
          wb = path.wallOffset(b);
        bar.quad(edgePt(a, side, wa, -1.2), edgePt(b, side, wb, -1.2), edgePt(b, side, wb, 0), edgePt(a, side, wa, 0), deckCol);
      }
    if (a.tunnel && b.tunnel) {
      const ra = path.wallOffset(a) + 0.3,
        rb = path.wallOffset(b) + 0.3;
      const ring = (sm: Sample, r: number, ang: number) =>
        new Vector3(sm.p.x + sm.r.x * Math.cos(ang) * r, sm.p.y + Math.sin(ang) * r * 0.75, sm.p.z + sm.r.z * Math.cos(ang) * r);
      for (let j = 0; j < 8; j++) {
        const a0 = (j / 8) * Math.PI,
          a1 = ((j + 1) / 8) * Math.PI;
        bar.quad(ring(a, ra, a0), ring(b, rb, a0), ring(b, rb, a1), ring(a, ra, a1), tunnelCol);
      }
    }
  }
  add(bar.toMesh('barriers', scene, mat(Object.assign(lambert(scene, 'barrier'), { backFaceCulling: false }))));

  for (const kind of ['steel', 'wood'] as const) {
    const list = posts.filter((p) => p.kind === kind);
    if (!list.length) continue;
    const steel = kind === 'steel';
    const m = part(
      CreateBoxVertexData({ width: steel ? 0.12 : 0.18, height: steel ? 0.95 : 1.15, depth: 0.12 }),
      steel ? '#7f868c' : '#6e4e30',
      0,
      steel ? 0.47 : 0.57,
      0,
    ).toMesh(`posts-${kind}`, scene, propMat)!;
    setInstances(m, instanceMatrices(list));
    add(m);
  }

  // Bridge pillars
  const pillarList: Sample[] = [];
  for (let k = 0; k < M; k += 10) if (S[k].bridge) pillarList.push(S[k]);
  if (pillarList.length) {
    const m = part(CreateBoxVertexData({ size: 1 }), '#9a9892', 0, 0, 0, 0, 1.6, 1, 1.6).toMesh('pillars', scene, propMat)!;
    const list = pillarList.flatMap((sm) =>
      [-1, 1].map((side) => {
        const off = sm.half * 0.6 * side;
        return { x: sm.p.x + sm.r.x * off, y: sm.p.y - 11, z: sm.p.z + sm.r.z * off, rot: Math.atan2(sm.t.x, sm.t.z), sy: 20 };
      }),
    );
    setInstances(m, instanceMatrices(list));
    add(m);
  }

  // ---------- start / finish / checkpoints ----------
  const startSample = path.sampleForCenterIndex(track.start);
  const finishSample = path.closed ? startSample : path.sampleForCenterIndex(track.finish ?? track.centerline.length - 1);
  const checkpointSamples = track.checkpoints.map((c) => path.sampleForCenterIndex(c));
  const checker = tex(checkerTexture(scene));
  const checkerMat = mat(lambert(scene, 'checker', { map: checker }));
  checkerMat.zOffset = -2;
  const postMat = mat(lambert(scene, 'arch-post', { color: '#e7e7e7' }));
  const addLine = (k: number, label: string, color: string) => {
    const sm = S[k];
    const w = path.wallOffset(sm);
    const rotY = Math.atan2(sm.t.x, sm.t.z);
    const reps = Math.max(1, Math.round(sm.half / 4));
    const strip = texturedQuad(scene, `line-${k}`, sm.half * 2, 2, 'flat', reps);
    strip.material = checkerMat;
    strip.position.set(sm.p.x, sm.p.y + 0.03, sm.p.z);
    strip.rotation.y = rotY;
    add(strip);
    const post = part(CreateBoxVertexData({ width: 0.5, height: 6, depth: 0.5 }), '#ffffff');
    for (const side of [-1, 1]) {
      const p = post.toMesh(`arch-post-${k}`, scene, postMat)!;
      p.position.set(sm.p.x + sm.r.x * side * (w + 0.4), sm.p.y + 3, sm.p.z + sm.r.z * side * (w + 0.4));
      p.rotation.y = rotY;
      add(p);
    }
    const bannerMat = mat(lambert(scene, `banner-${k}`, { map: tex(bannerTexture(scene, label, color)), unlit: true }));
    // Two single-sided quads so the text reads correctly from both directions.
    for (const flip of [0, Math.PI]) {
      const banner = texturedQuad(scene, `banner-${k}`, 2 * w + 1.3, 1.6, 'upright');
      banner.material = bannerMat;
      banner.position.set(sm.p.x, sm.p.y + 5.6, sm.p.z);
      banner.rotation.y = rotY + flip;
      add(banner);
    }
  };
  if (path.closed) addLine(startSample, 'BACK ROADS RACING', '#d6332a');
  else {
    addLine(startSample, 'START', '#2d7a3e');
    addLine(finishSample, 'FINISH', '#d6332a');
  }
  if (checkpointSamples.length) {
    const flag = merge([
      part(CreateBoxVertexData({ width: 0.15, height: 2.4, depth: 0.15 }), '#f0f0f0', 0, 1.2, 0),
      part(CreateBoxVertexData({ width: 0.05, height: 0.6, depth: 0.9 }), '#ff8a1f', 0, 2.05, 0.45),
    ]).toMesh('flags', scene, propMat)!;
    const list = checkpointSamples.flatMap((k) => {
      const sm = S[k];
      return [-1, 1].map((side) => {
        const off = (path.wallOffset(sm) + 0.4) * side;
        return { x: sm.p.x + sm.r.x * off, y: sm.p.y, z: sm.p.z + sm.r.z * off, rot: Math.atan2(-sm.t.x, -sm.t.z) };
      });
    });
    setInstances(flag, instanceMatrices(list));
    add(flag);
  }

  // ---------- context: water + buildings ----------
  const water = new Soup();
  const waterCol = hex('#4f86a8');
  for (const a of ctx.areas) {
    if (a.kind !== 'water') continue;
    const cx = (a.minX + a.maxX) / 2,
      cz = (a.minZ + a.maxZ) / 2;
    const near = path.distanceToRoad(cx, cz);
    const y = (near.k >= 0 ? S[near.k].p.y : 0) - 2.5;
    capUp(water, a.ring, y, waterCol);
  }
  const waterMat = mat(lambert(scene, 'water'));
  waterMat.alpha = 0.85;
  add(water.toMesh('water', scene, waterMat));

  const bld = new Soup();
  const wallColors = ['#e6e0cf', '#d9d2c2', '#c9b99a', '#b9c4c9', '#e2d4b5', '#a85a45'];
  for (const b of ctx.buildings) {
    if (path.distanceToRoad(b.cx, b.cz).d > 150) continue;
    const y0 = groundAt(path, b.cx, b.cz) - 0.6;
    const col = hex(wallColors[Math.abs(Math.floor(b.cx * 7 + b.cz * 13)) % wallColors.length]);
    extrude(bld, b.ring, y0, b.height, col);
  }
  add(bld.toMesh('buildings', scene, propMat));

  // ---------- decoration (overrides > OSM context > seeded rules) ----------
  const placements = placeDecor(path, ctx);
  const byKind = new Map<DecorKind, typeof placements>();
  for (const p of placements) {
    let l = byKind.get(p.kind);
    if (!l) byKind.set(p.kind, (l = []));
    l.push(p);
  }
  const tint = new Color3();
  for (const [kind, list] of byKind) {
    const m = propSoup(kind).toMesh(`decor-${kind}`, scene, propMat)!;
    const colors = new Float32Array(list.length * 4);
    list.forEach((p, i) => {
      const h = (Math.sin(p.x * 12.9898 + p.z * 78.233) * 43758.5453) % 1;
      const v = 0.85 + Math.abs(h) * 0.3;
      tint.set(v, v, v);
      if (kind === 'house') Color3.HSVtoRGBToRef(Math.abs(h) * 360, 0.15, 0.9, tint);
      colors.set([tint.r, tint.g, tint.b, 1], i * 4);
    });
    setInstances(
      m,
      instanceMatrices(list.map((p) => ({ x: p.x, y: p.y - 0.1, z: p.z, rot: p.rot, sx: p.scale, sy: p.scale, sz: p.scale }))),
      colors,
    );
    add(m);
    if (kind === 'sign') {
      const plate = texturedQuad(scene, 'sign-plates', 0.9, 0.9, 'upright', 1, 1.75);
      plate.material = mat(lambert(scene, 'chevron', { map: tex(chevronTexture(scene)), doubleSided: true }));
      setInstances(plate, instanceMatrices(list));
      add(plate);
    }
  }

  // Far ground so gaps in the skirts never show the sky.
  const min = { x: Infinity, y: Infinity, z: Infinity },
    max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const sm of S) {
    min.x = Math.min(min.x, sm.p.x);
    min.y = Math.min(min.y, sm.p.y);
    min.z = Math.min(min.z, sm.p.z);
    max.x = Math.max(max.x, sm.p.x);
    max.y = Math.max(max.y, sm.p.y);
    max.z = Math.max(max.z, sm.p.z);
  }
  const far = texturedQuad(scene, 'far-ground', max.x - min.x + 3000, max.z - min.z + 3000, 'flat');
  far.material = mat(lambert(scene, 'far', { color: '#4d7530' }));
  far.position.set((min.x + max.x) / 2, min.y - 25, (min.z + max.z) / 2);
  add(far);

  // Everything here is static: freeze transforms and materials so Babylon skips per-frame work.
  for (const m of meshes) {
    m.isPickable = false;
    m.freezeWorldMatrix();
    m.doNotSyncBoundingInfo = true;
  }
  for (const m of mats) if (m !== propMat) m.freeze();

  return {
    meshes,
    path,
    startSample,
    finishSample,
    checkpointSamples,
    bounds: { min, max },
    propMat,
    dispose() {
      meshes.forEach((m) => m.dispose());
      mats.forEach((m) => m.dispose());
      texs.forEach((t) => t.dispose());
    },
  };
}

function shoulderColor(s: Surface) {
  return s === 'asphalt' ? '#7a8f4a' : s === 'gravel' ? '#9a8f78' : '#8a7356';
}

/** Smooth vertex normals for an indexed CCW mesh. */
function smoothNormals(pos: number[], idx: number[]) {
  const n = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const ux = pos[b] - pos[a],
      uy = pos[b + 1] - pos[a + 1],
      uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a],
      vy = pos[c + 1] - pos[a + 1],
      vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      n[i] += nx;
      n[i + 1] += ny;
      n[i + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
}

/**
 * A textured rectangle. 'flat' lies on the ground with width along x and depth along z;
 * 'upright' stands in the x/y plane facing +z. uRepeat tiles the texture across the width.
 */
function texturedQuad(scene: Scene, name: string, w: number, h: number, kind: 'flat' | 'upright', uRepeat = 1, yOff = 0) {
  const x = w / 2,
    y = h / 2;
  const pos =
    kind === 'flat'
      ? [-x, 0, -y, x, 0, -y, x, 0, y, -x, 0, y]
      : [-x, yOff - y, 0, x, yOff - y, 0, x, yOff + y, 0, -x, yOff + y, 0];
  const nrm = kind === 'flat' ? [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0] : [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  // CCW from the front: flat quads face up, upright quads face +z.
  const idx = kind === 'flat' ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
  const m = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.normals = nrm;
  vd.uvs = [0, 0, uRepeat, 0, uRepeat, 1, 0, 1];
  vd.indices = idx;
  vd.applyToMesh(m, false);
  return m;
}

/** Horizontal polygon cap at height y, triangulated with earcut, every face pointing up. */
function capUp(s: Soup, ring: ArrayLike<number>, y: number, col: Color3) {
  const flat = Array.from(ring);
  const tris = earcut(flat);
  const P = (i: number) => ({ x: flat[i * 2], y, z: flat[i * 2 + 1] });
  for (let t = 0; t < tris.length; t += 3) {
    const a = P(tris[t]),
      b = P(tris[t + 1]),
      c = P(tris[t + 2]);
    // Up-facing means (b-a)x(c-a) has positive y: (bz-az)(cx-ax) - (bx-ax)(cz-az) > 0
    const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    if (ny >= 0) s.tri(a, b, c, col);
    else s.tri(a, c, b, col);
  }
}

/** Building: walls from the footprint ring plus a flat roof. */
function extrude(s: Soup, ring: ArrayLike<number>, y0: number, h: number, col: Color3) {
  const n = ring.length / 2;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1];
  }
  const roof = new Color3(col.r * 0.8, col.g * 0.8, col.b * 0.8);
  for (let i = 0; i < n; i++) {
    let a = i,
      b = (i + 1) % n;
    if (area > 0) [a, b] = [b, a];
    const A = { x: ring[a * 2], z: ring[a * 2 + 1] },
      B = { x: ring[b * 2], z: ring[b * 2 + 1] };
    s.quad({ x: A.x, y: y0, z: A.z }, { x: B.x, y: y0, z: B.z }, { x: B.x, y: y0 + h, z: B.z }, { x: A.x, y: y0 + h, z: A.z }, col);
  }
  capUp(s, ring, y0 + h, roof);
}

/** Shift a color in HSL space (like THREE.Color.offsetHSL). */
function offsetHSL(c: Color3, dh: number, ds: number, dl: number) {
  const max = Math.max(c.r, c.g, c.b),
    min = Math.min(c.r, c.g, c.b);
  let h = 0,
    s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6 : 0);
    else if (max === c.g) h = (c.b - c.r) / d + 2;
    else h = (c.r - c.g) / d + 4;
    h /= 6;
  }
  const H = (((h + dh) % 1) + 1) % 1,
    Sx = Math.min(1, Math.max(0, s + ds)),
    L = Math.min(1, Math.max(0, l + dl));
  const q = L < 0.5 ? L * (1 + Sx) : L + Sx - L * Sx,
    p = 2 * L - q;
  const f = (t: number) => {
    t = ((t % 1) + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  c.set(f(H + 1 / 3), f(H), f(H - 1 / 3));
}
