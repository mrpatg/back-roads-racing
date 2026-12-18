import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';

/**
 * Flat-shaded triangle soup with per-vertex RGB colors.
 * Winding convention: counter-clockwise seen from the front, normal = (b - a) x (c - a),
 * in the game's right-handed world (x = east, y = up, z = south), same as the Three.js build.
 */
export class Soup {
  pos: number[] = [];
  col: number[] = [];

  tri(a: Vector3Like, b: Vector3Like, c: Vector3Like, ca: Color3, cb = ca, cc = ca) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  }

  quad(a: Vector3Like, b: Vector3Like, c: Vector3Like, d: Vector3Like, col: Color3) {
    this.tri(a, b, c, col);
    this.tri(a, c, d, col);
  }

  append(o: Soup) {
    for (const v of o.pos) this.pos.push(v);
    for (const v of o.col) this.col.push(v);
    return this;
  }

  get count() {
    return this.pos.length / 3;
  }

  /** Babylon mesh with flat normals. Empty soups return null. */
  toMesh(name: string, scene: Scene, mat: Material): Mesh | null {
    if (!this.pos.length) return null;
    const m = new Mesh(name, scene);
    const n = this.count;
    const normals = new Float32Array(n * 3);
    const p = this.pos;
    for (let i = 0; i < n; i += 3) {
      const ax = p[i * 3],
        ay = p[i * 3 + 1],
        az = p[i * 3 + 2];
      const ux = p[i * 3 + 3] - ax,
        uy = p[i * 3 + 4] - ay,
        uz = p[i * 3 + 5] - az;
      const vx = p[i * 3 + 6] - ax,
        vy = p[i * 3 + 7] - ay,
        vz = p[i * 3 + 8] - az;
      let nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      for (let j = 0; j < 3; j++) normals.set([nx, ny, nz], (i + j) * 3);
    }
    const colors = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      colors[i * 4] = this.col[i * 3];
      colors[i * 4 + 1] = this.col[i * 3 + 1];
      colors[i * 4 + 2] = this.col[i * 3 + 2];
      colors[i * 4 + 3] = 1;
    }
    const vd = new VertexData();
    vd.positions = new Float32Array(p);
    vd.normals = normals;
    vd.colors = colors;
    vd.indices = n > 65535 ? new Uint32Array(n).map((_, i) => i) : new Uint16Array(n).map((_, i) => i);
    vd.applyToMesh(m, false);
    m.hasVertexAlpha = false;
    m.material = mat;
    return m;
  }
}

export interface Vector3Like {
  x: number;
  y: number;
  z: number;
}

export const hex = (s: string) => Color3.FromHexString(s);

/**
 * Turn Babylon VertexData (from its primitive builders) into a colored soup, transformed and
 * re-wound so every face follows the soup's counter-clockwise convention.
 */
export function part(vd: VertexData, color: string, x = 0, y = 0, z = 0, ry = 0, sx = 1, sy = 1, sz = 1): Soup {
  const m = Matrix.Compose(new Vector3(sx, sy, sz), Quaternion.RotationAxis(Vector3.Up(), ry), new Vector3(x, y, z));
  return partM(vd, color, m);
}

export function partM(vd: VertexData, color: string, m: Matrix): Soup {
  const pos = vd.positions!,
    nrm = vd.normals!,
    idx = vd.indices!;
  const s = new Soup();
  const c = hex(color);
  const v = (i: number) => Vector3.TransformCoordinates(new Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), m);
  const nv = (i: number) => Vector3.TransformNormal(new Vector3(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]), m);
  for (let t = 0; t < idx.length; t += 3) {
    const a = v(idx[t]),
      b = v(idx[t + 1]),
      cc = v(idx[t + 2]);
    const fn = Vector3.Cross(b.subtract(a), cc.subtract(a));
    const avg = nv(idx[t]).add(nv(idx[t + 1])).add(nv(idx[t + 2]));
    // Scale with mirroring would flip normals; use the centroid direction as a tie-breaker.
    if (Vector3.Dot(fn, avg) < 0) s.tri(a, cc, b, c);
    else s.tri(a, b, cc, c);
  }
  return s;
}

export function merge(parts: Soup[]): Soup {
  const s = new Soup();
  for (const p of parts) s.append(p);
  return s;
}

/** Fill a thin-instance matrix buffer. */
export function instanceMatrices(list: { x: number; y: number; z: number; rot: number; sx?: number; sy?: number; sz?: number }[]) {
  const buf = new Float32Array(list.length * 16);
  const m = new Matrix();
  const q = new Quaternion();
  const s = new Vector3(),
    t = new Vector3();
  list.forEach((p, i) => {
    Quaternion.RotationAxisToRef(Vector3.Up(), p.rot, q);
    Matrix.ComposeToRef(s.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1), q, t.set(p.x, p.y, p.z), m);
    m.copyToArray(buf, i * 16);
  });
  return buf;
}

export function setInstances(mesh: Mesh, matrices: Float32Array, colors?: Float32Array) {
  mesh.thinInstanceSetBuffer('matrix', matrices, 16, true);
  if (colors) mesh.thinInstanceSetBuffer('color', colors, 4, true);
  mesh.thinInstanceRefreshBoundingInfo(false);
}

export { VertexBuffer };
