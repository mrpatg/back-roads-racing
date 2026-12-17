import * as THREE from 'three';
import { ContextIndex, groundAt, placeDecor } from './decor.ts';
import { noise1 } from './geo.ts';
import { merge, propGeometry } from './models.ts';
import { SHOULDER, TrackPath, type Sample } from './path.ts';
import { type AreaKind, type DecorKind, type Surface, type Track, SURFACES } from './schema.ts';
import { bannerTexture, checkerTexture, chevronTexture, roadTexture } from './textures.ts';

export interface BuiltTrack {
  group: THREE.Group;
  path: TrackPath;
  startSample: number;
  finishSample: number;
  checkpointSamples: number[];
  bounds: THREE.Box3;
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

export function buildTrack(track: Track): BuiltTrack {
  const path = new TrackPath(track);
  const ctx = new ContextIndex(path);
  const group = new THREE.Group();
  group.name = 'track';
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);
  const S = path.samples;
  const M = S.length;
  const lastIdx = path.closed ? M : M - 1; // closed: index M wraps to 0

  const vtx = (k: number) => S[k % M];
  const sOf = (k: number) => (k >= M ? path.length : S[k].s);

  // ---------- road ----------
  const roadMats = SURFACES.map((s) =>
    keep(new THREE.MeshLambertMaterial({ map: keep(roadTexture(s)), polygonOffset: true, polygonOffsetFactor: -1 })),
  );
  const groundMat = keep(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  const tmpC = new THREE.Color();

  for (let a = 0; a < lastIdx; a += CHUNK) {
    const b = Math.min(a + CHUNK, lastIdx);
    // Road ribbon
    const pos: number[] = [],
      uv: number[] = [],
      nrm: number[] = [];
    const bySurface: number[][] = SURFACES.map(() => []);
    for (let k = a; k <= b; k++) {
      const sm = vtx(k);
      for (const side of [-1, 1]) {
        pos.push(sm.p.x + sm.r.x * side * sm.half, sm.p.y + 0.02, sm.p.z + sm.r.z * side * sm.half);
        uv.push(side < 0 ? 0 : 1, sOf(k) / 10);
        nrm.push(0, 1, 0);
      }
      if (k < b) {
        const i = (k - a) * 2;
        bySurface[SURFACES.indexOf(sm.surface)].push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
      }
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    rg.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    const idx: number[] = [];
    bySurface.forEach((list, m) => {
      if (!list.length) return;
      rg.addGroup(idx.length, list.length, m);
      idx.push(...list);
    });
    rg.setIndex(idx);
    rg.computeVertexNormals();
    group.add(new THREE.Mesh(keep(rg), roadMats));

    // Shoulders + terrain skirt (vertex colored, flat shaded)
    const gp: number[] = [],
      gc: number[] = [],
      gi: number[] = [];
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
          if (ci < 2) tmpC.set(shoulderColor(sm.surface));
          else {
            const area = ctx.areaAt(x, z) ?? 'none';
            tmpC.set(AREA_COLORS[area]);
            const steep = Math.abs(y - sm.p.y) / Math.max(1, o - edge);
            if (area !== 'water' && steep > 0.6) tmpC.lerp(new THREE.Color('#7d7564'), 0.6);
            if (area === 'farmland' && Math.floor(sm.s / 18) % 2) tmpC.offsetHSL(0.02, 0, -0.05);
            tmpC.offsetHSL(0, 0, noise1(path.seed + 77, x * 0.05 + z * 0.031) * 0.04);
          }
          gc.push(tmpC.r, tmpC.g, tmpC.b);
        });
      }
      if (k < b) {
        const base = (k - a) * perSample;
        for (let s = 0; s < 2; s++) {
          for (let c = 0; c < cols - 1; c++) {
            const i0 = base + s * cols + c,
              i1 = i0 + 1,
              j0 = i0 + perSample,
              j1 = i1 + perSample;
            // Wind triangles so the upward face points up on both sides.
            if (s === 0) gi.push(i0, j0, i1, i1, j0, j1);
            else gi.push(i0, i1, j0, i1, j1, j0);
          }
        }
      }
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
    gg.setAttribute('color', new THREE.Float32BufferAttribute(gc, 3));
    gg.setIndex(gi);
    const flat = gg.toNonIndexed();
    flat.computeVertexNormals();
    gg.dispose();
    group.add(new THREE.Mesh(keep(flat), groundMat));
  }

  // ---------- barriers ----------
  const bPos: number[] = [],
    bCol: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, col: THREE.Color) => {
    for (const v of [a, b, c, a, c, d]) {
      bPos.push(v.x, v.y, v.z);
      bCol.push(col.r, col.g, col.b);
    }
  };
  const railCol = new THREE.Color('#b8bec4'),
    woodCol = new THREE.Color('#8a6440'),
    red = new THREE.Color('#d0352b'),
    white = new THREE.Color('#f0f0f0');
  const posts: { x: number; y: number; z: number; rot: number; kind: 'steel' | 'wood' }[] = [];
  const edgePt = (sm: Sample, side: number, off: number, h: number) =>
    new THREE.Vector3(sm.p.x + sm.r.x * side * off, sm.p.y + h, sm.p.z + sm.r.z * side * off);
  for (const side of [-1, 1]) {
    for (let k = 0; k < lastIdx; k++) {
      const a = vtx(k),
        b = vtx(k + 1);
      const style = side < 0 ? a.barrierL : a.barrierR;
      const styleB = side < 0 ? b.barrierL : b.barrierR;
      const wa = path.wallOffset(a),
        wb = path.wallOffset(b);
      if (style === 'guardrail' && styleB === 'guardrail') {
        quad(edgePt(a, side, wa, 0.45), edgePt(b, side, wb, 0.45), edgePt(b, side, wb, 0.85), edgePt(a, side, wa, 0.85), railCol);
      } else if (style === 'fence' && styleB === 'fence') {
        for (const h of [0.45, 0.85])
          quad(edgePt(a, side, wa, h), edgePt(b, side, wb, h), edgePt(b, side, wb, h + 0.1), edgePt(a, side, wa, h + 0.1), woodCol);
      } else if (style === 'curb' && styleB === 'curb') {
        const col = Math.floor(k / 2) % 2 ? red : white;
        quad(edgePt(a, side, wa - 0.6, 0.0), edgePt(b, side, wb - 0.6, 0.0), edgePt(b, side, wb, 0.3), edgePt(a, side, wa, 0.3), col);
      }
      if (k % 2 === 0 && (style === 'guardrail' || style === 'fence')) {
        const p = edgePt(a, side, wa + 0.05, 0);
        posts.push({ x: p.x, y: p.y, z: p.z, rot: Math.atan2(a.t.x, a.t.z), kind: style === 'guardrail' ? 'steel' : 'wood' });
      }
    }
  }
  // Bridge deck edges + tunnel tubes
  const tunnelCol = new THREE.Color('#4b4a48'),
    deckCol = new THREE.Color('#8d8d88');
  for (let k = 0; k < lastIdx; k++) {
    const a = vtx(k),
      b = vtx(k + 1);
    if (a.bridge && b.bridge)
      for (const side of [-1, 1]) {
        const wa = path.wallOffset(a),
          wb = path.wallOffset(b);
        quad(edgePt(a, side, wa, -1.2), edgePt(b, side, wb, -1.2), edgePt(b, side, wb, 0), edgePt(a, side, wa, 0), deckCol);
      }
    if (a.tunnel && b.tunnel) {
      const ra = path.wallOffset(a) + 0.3,
        rb = path.wallOffset(b) + 0.3;
      const ring = (sm: Sample, r: number, ang: number) =>
        new THREE.Vector3(sm.p.x + sm.r.x * Math.cos(ang) * r, sm.p.y + Math.sin(ang) * r * 0.75, sm.p.z + sm.r.z * Math.cos(ang) * r);
      for (let j = 0; j < 8; j++) {
        const a0 = (j / 8) * Math.PI,
          a1 = ((j + 1) / 8) * Math.PI;
        quad(ring(a, ra, a0), ring(b, rb, a0), ring(b, rb, a1), ring(a, ra, a1), tunnelCol);
      }
    }
  }
  if (bPos.length) {
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3));
    bg.setAttribute('color', new THREE.Float32BufferAttribute(bCol, 3));
    bg.computeVertexNormals();
    group.add(
      new THREE.Mesh(keep(bg), keep(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true }))),
    );
  }
  const propMat = keep(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  const m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0),
    v3 = new THREE.Vector3(),
    sc = new THREE.Vector3();
  for (const kind of ['steel', 'wood'] as const) {
    const list = posts.filter((p) => p.kind === kind);
    if (!list.length) continue;
    const geo = keep(
      merge([
        (() => {
          const g = new THREE.BoxGeometry(kind === 'steel' ? 0.12 : 0.18, kind === 'steel' ? 0.95 : 1.15, 0.12).toNonIndexed();
          g.translate(0, kind === 'steel' ? 0.47 : 0.57, 0);
          const c = new THREE.Color(kind === 'steel' ? '#7f868c' : '#6e4e30');
          const n = g.getAttribute('position').count;
          g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => [c.r, c.g, c.b][i % 3]), 3));
          g.deleteAttribute('uv');
          return g;
        })(),
      ]),
    );
    const im = new THREE.InstancedMesh(geo, propMat, list.length);
    list.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      im.setMatrixAt(i, m4.compose(v3.set(p.x, p.y, p.z), q, sc.set(1, 1, 1)));
    });
    im.computeBoundingSphere();
    group.add(im);
  }

  // Bridge pillars
  const pillarList: Sample[] = [];
  for (let k = 0; k < M; k += 10) if (S[k].bridge) pillarList.push(S[k]);
  if (pillarList.length) {
    const g = keep(new THREE.BoxGeometry(1.6, 1, 1.6));
    const im = new THREE.InstancedMesh(g, keep(new THREE.MeshLambertMaterial({ color: '#9a9892' })), pillarList.length * 2);
    pillarList.forEach((sm, i) => {
      for (const side of [-1, 1]) {
        const off = sm.half * 0.6 * side;
        im.setMatrixAt(
          i * 2 + (side > 0 ? 1 : 0),
          m4.compose(
            v3.set(sm.p.x + sm.r.x * off, sm.p.y - 11, sm.p.z + sm.r.z * off),
            q.setFromAxisAngle(up, Math.atan2(sm.t.x, sm.t.z)),
            sc.set(1, 20, 1),
          ),
        );
      }
    });
    im.computeBoundingSphere();
    group.add(im);
  }

  // ---------- start / finish / checkpoints ----------
  const startSample = path.sampleForCenterIndex(track.start);
  const finishSample = path.closed ? startSample : path.sampleForCenterIndex(track.finish ?? track.centerline.length - 1);
  const checkpointSamples = track.checkpoints.map((c) => path.sampleForCenterIndex(c));
  const checker = keep(checkerTexture());
  const addLine = (k: number, label: string, color: string) => {
    const sm = S[k];
    const w = path.wallOffset(sm);
    const strip = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(sm.half * 2, 2).rotateX(-Math.PI / 2)),
      keep(new THREE.MeshLambertMaterial({ map: checker, polygonOffset: true, polygonOffsetFactor: -2 })),
    );
    strip.position.set(sm.p.x, sm.p.y + 0.03, sm.p.z);
    strip.rotation.y = Math.atan2(sm.t.x, sm.t.z);
    checker.repeat.set(Math.max(1, Math.round(sm.half / 4)), 1);
    group.add(strip);
    const arch = new THREE.Group();
    const postGeo = keep(new THREE.BoxGeometry(0.5, 6, 0.5));
    const postMat = keep(new THREE.MeshLambertMaterial({ color: '#e7e7e7' }));
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(postGeo, postMat);
      p.position.set(side * (w + 0.4), 3, 0);
      arch.add(p);
    }
    const banner = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(2 * w + 1.3, 1.6)),
      keep(new THREE.MeshBasicMaterial({ map: keep(bannerTexture(label, color)), side: THREE.DoubleSide })),
    );
    banner.position.y = 5.6;
    arch.add(banner);
    arch.position.copy(sm.p);
    arch.rotation.y = Math.atan2(sm.t.x, sm.t.z);
    group.add(arch);
  };
  if (path.closed) addLine(startSample, 'BACK ROADS RACING', '#d6332a');
  else {
    addLine(startSample, 'START', '#2d7a3e');
    addLine(finishSample, 'FINISH', '#d6332a');
  }
  const flagGeo = keep(
    merge([
      (() => {
        const g = new THREE.BoxGeometry(0.15, 2.4, 0.15).toNonIndexed();
        g.translate(0, 1.2, 0);
        return colorize(g, '#f0f0f0');
      })(),
      (() => {
        const g = new THREE.BoxGeometry(0.05, 0.6, 0.9).toNonIndexed();
        g.translate(0, 2.05, 0.45);
        return colorize(g, '#ff8a1f');
      })(),
    ]),
  );
  const flags = new THREE.InstancedMesh(flagGeo, propMat, checkpointSamples.length * 2);
  checkpointSamples.forEach((k, i) => {
    const sm = S[k];
    for (const side of [-1, 1]) {
      const off = (path.wallOffset(sm) + 0.4) * side;
      flags.setMatrixAt(
        i * 2 + (side > 0 ? 1 : 0),
        m4.compose(v3.set(sm.p.x + sm.r.x * off, sm.p.y, sm.p.z + sm.r.z * off), q.setFromAxisAngle(up, Math.atan2(-sm.t.x, -sm.t.z)), sc.set(1, 1, 1)),
      );
    }
  });
  flags.computeBoundingSphere();
  if (checkpointSamples.length) group.add(flags);

  // ---------- context: water + buildings ----------
  const waterShapes: THREE.BufferGeometry[] = [];
  for (const a of ctx.areas) {
    if (a.kind !== 'water') continue;
    const shape = new THREE.Shape();
    for (let i = 0; i < a.ring.length; i += 2) {
      const x = a.ring[i],
        n = -a.ring[i + 1];
      if (i === 0) shape.moveTo(x, n);
      else shape.lineTo(x, n);
    }
    const g = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
    const cx = (a.minX + a.maxX) / 2,
      cz = (a.minZ + a.maxZ) / 2;
    const near = path.distanceToRoad(cx, cz);
    g.translate(0, (near.k >= 0 ? S[near.k].p.y : 0) - 2.5, 0);
    waterShapes.push(g);
  }
  if (waterShapes.length) {
    const g = keep(merge(waterShapes));
    group.add(new THREE.Mesh(g, keep(new THREE.MeshLambertMaterial({ color: '#4f86a8', transparent: true, opacity: 0.85 }))));
  }
  const bldParts: THREE.BufferGeometry[] = [];
  const wallColors = ['#e6e0cf', '#d9d2c2', '#c9b99a', '#b9c4c9', '#e2d4b5', '#a85a45'];
  for (const b of ctx.buildings) {
    if (path.distanceToRoad(b.cx, b.cz).d > 150) continue;
    const shape = new THREE.Shape();
    for (let i = 0; i < b.ring.length; i += 2) {
      const x = b.ring[i],
        n = -b.ring[i + 1];
      if (i === 0) shape.moveTo(x, n);
      else shape.lineTo(x, n);
    }
    const g = new THREE.ExtrudeGeometry(shape, { depth: b.height, bevelEnabled: false }).rotateX(-Math.PI / 2);
    g.deleteAttribute('uv');
    g.translate(0, groundAt(path, b.cx, b.cz) - 0.6, 0);
    bldParts.push(colorize(g.index ? g.toNonIndexed() : g, wallColors[Math.abs(Math.floor(b.cx * 7 + b.cz * 13)) % wallColors.length]));
  }
  if (bldParts.length) group.add(new THREE.Mesh(keep(merge(bldParts)), propMat));

  // ---------- decoration (overrides > OSM context > seeded rules) ----------
  const placements = placeDecor(path, ctx);
  const byKind = new Map<DecorKind, typeof placements>();
  for (const p of placements) {
    let l = byKind.get(p.kind);
    if (!l) byKind.set(p.kind, (l = []));
    l.push(p);
  }
  const tint = new THREE.Color();
  for (const [kind, list] of byKind) {
    const im = new THREE.InstancedMesh(propGeometry(kind), propMat, list.length);
    list.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      im.setMatrixAt(i, m4.compose(v3.set(p.x, p.y - 0.1, p.z), q, sc.setScalar(p.scale)));
      const h = (Math.sin(p.x * 12.9898 + p.z * 78.233) * 43758.5453) % 1;
      tint.setScalar(0.85 + Math.abs(h) * 0.3);
      if (kind === 'house') tint.setHSL(Math.abs(h), 0.25, 0.85);
      im.setColorAt(i, tint);
    });
    im.computeBoundingSphere();
    group.add(im);
    if (kind === 'sign') {
      const plate = new THREE.InstancedMesh(
        keep(new THREE.PlaneGeometry(0.9, 0.9).translate(0, 1.75, 0)),
        keep(new THREE.MeshLambertMaterial({ map: keep(chevronTexture()), side: THREE.DoubleSide })),
        list.length,
      );
      list.forEach((p, i) => {
        q.setFromAxisAngle(up, p.rot);
        plate.setMatrixAt(i, m4.compose(v3.set(p.x, p.y, p.z), q, sc.setScalar(1)));
      });
      plate.computeBoundingSphere();
      group.add(plate);
    }
  }

  // Far ground so gaps in the skirts never show the sky.
  const bounds = new THREE.Box3();
  for (const sm of S) bounds.expandByPoint(sm.p);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const far = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(size.x + 3000, size.z + 3000).rotateX(-Math.PI / 2)),
    keep(new THREE.MeshLambertMaterial({ color: '#4d7530' })),
  );
  far.position.set(center.x, bounds.min.y - 25, center.z);
  group.add(far);

  return {
    group,
    path,
    startSample,
    finishSample,
    checkpointSamples,
    bounds,
    dispose() {
      disposables.forEach((d) => d.dispose());
      group.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) o.dispose();
      });
    },
  };
}

function shoulderColor(s: Surface) {
  return s === 'asphalt' ? '#7a8f4a' : s === 'gravel' ? '#9a8f78' : '#8a7356';
}

function colorize(g: THREE.BufferGeometry, color: string) {
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(arr, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  return g;
}
