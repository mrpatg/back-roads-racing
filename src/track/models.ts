import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DecorKind } from './schema.ts';

/** Low-poly props built from primitives with baked vertex colors. All face +z. */

function paint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(color);
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(arr, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  geo.deleteAttribute('uv');
  return geo;
}

function at(g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry),
    new THREE.Vector3(sx, sy, sz),
  );
  g.applyMatrix4(m);
  return g;
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false)!;
  g.computeVertexNormals();
  return g;
}

const cache = new Map<DecorKind, THREE.BufferGeometry>();

export function propGeometry(kind: DecorKind): THREE.BufferGeometry {
  const hit = cache.get(kind);
  if (hit) return hit;
  let g: THREE.BufferGeometry;
  switch (kind) {
    case 'tree':
      g = merge([
        paint(at(new THREE.CylinderGeometry(0.25, 0.35, 3, 5), 0, 1.5, 0), '#6b4a2f'),
        paint(at(new THREE.IcosahedronGeometry(2.4, 0), 0, 4.6, 0, 0, 1, 1.1, 1), '#4f8a3a'),
        paint(at(new THREE.IcosahedronGeometry(1.6, 0), 0.9, 3.6, 0.6), '#5e9a42'),
      ]);
      break;
    case 'pine':
      g = merge([
        paint(at(new THREE.CylinderGeometry(0.2, 0.3, 2, 5), 0, 1, 0), '#5a3d26'),
        paint(at(new THREE.ConeGeometry(2.2, 4, 6), 0, 3.5, 0), '#2f6b3a'),
        paint(at(new THREE.ConeGeometry(1.6, 3.4, 6), 0, 5.8, 0), '#357841'),
        paint(at(new THREE.ConeGeometry(1.0, 2.4, 6), 0, 7.7, 0), '#3c8448'),
      ]);
      break;
    case 'bush':
      g = merge([paint(at(new THREE.IcosahedronGeometry(1.1, 0), 0, 0.6, 0, 0, 1.3, 0.8, 1), '#4c7d36')]);
      break;
    case 'rock':
      g = merge([paint(at(new THREE.DodecahedronGeometry(1, 0), 0, 0.4, 0, 0, 1.4, 0.8, 1.1), '#8c8a84')]);
      break;
    case 'house': {
      const roof = new THREE.ConeGeometry(5.6, 2.6, 4, 1);
      roof.rotateY(Math.PI / 4);
      g = merge([
        paint(at(new THREE.BoxGeometry(7, 3.4, 6), 0, 1.7, 0), '#e8e2d0'),
        paint(at(roof, 0, 4.7, 0, 0, 1, 1, 0.85), '#7a3b2e'),
        paint(at(new THREE.BoxGeometry(1.1, 2, 0.1), 0, 1, 3.03), '#5a3d26'),
        paint(at(new THREE.BoxGeometry(1.2, 1, 0.1), -2.2, 1.8, 3.03), '#a9c7d8'),
        paint(at(new THREE.BoxGeometry(1.2, 1, 0.1), 2.2, 1.8, 3.03), '#a9c7d8'),
        paint(at(new THREE.BoxGeometry(7.6, 0.25, 2.2), 0, 2.6, 4.0), '#6b5a4a'),
      ]);
      break;
    }
    case 'barn': {
      const roof = new THREE.CylinderGeometry(4.3, 4.3, 12, 3, 1);
      roof.rotateX(Math.PI / 2);
      roof.rotateZ(Math.PI / 2);
      g = merge([
        paint(at(new THREE.BoxGeometry(8, 5, 11), 0, 2.5, 0), '#a83228'),
        paint(at(roof, 0, 6.4, 0, Math.PI / 2, 1, 0.55, 0.95), '#3d3d40'),
        paint(at(new THREE.BoxGeometry(3.4, 3.8, 0.1), 0, 1.9, 5.53), '#f0ebe0'),
      ]);
      break;
    }
    case 'mailbox':
      g = merge([
        paint(at(new THREE.BoxGeometry(0.12, 1.1, 0.12), 0, 0.55, 0), '#6b4a2f'),
        paint(at(new THREE.BoxGeometry(0.3, 0.3, 0.5), 0, 1.2, 0), '#5d6a78'),
        paint(at(new THREE.BoxGeometry(0.04, 0.2, 0.06), 0.17, 1.35, -0.12), '#d6332a'),
      ]);
      break;
    case 'sign':
      g = merge([paint(at(new THREE.CylinderGeometry(0.05, 0.05, 1.4, 4), 0, 0.7, -0.05), '#9a9a9a')]);
      break;
    case 'hay':
      g = merge([paint(at(new THREE.CylinderGeometry(0.75, 0.75, 1.3, 8).rotateZ(Math.PI / 2), 0, 0.75, 0), '#d8b45a')]);
      break;
    case 'post':
      g = merge([paint(at(new THREE.BoxGeometry(0.15, 1.2, 0.15), 0, 0.6, 0), '#7a5a3a')]);
      break;
  }
  cache.set(kind, g);
  return g;
}

/** Kart: low-poly body, driver, wheels. Faces +z. Returns group + wheel refs. */
export function buildKart(color = '#e8432e') {
  const group = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const body = new THREE.Mesh(
    merge([
      paint(at(new THREE.BoxGeometry(1.3, 0.35, 2.1), 0, 0.45, 0), color),
      paint(at(new THREE.BoxGeometry(1.0, 0.3, 0.7), 0, 0.55, 1.15), color),
      paint(at(new THREE.BoxGeometry(1.5, 0.12, 0.35), 0, 0.42, 1.45), '#222'),
      paint(at(new THREE.BoxGeometry(0.8, 0.5, 0.5), 0, 0.8, -0.35), '#222'),
      paint(at(new THREE.BoxGeometry(1.4, 0.08, 0.3), 0, 1.1, -1.05), color),
      paint(at(new THREE.BoxGeometry(0.08, 0.5, 0.08), -0.45, 0.85, -1.0), '#333'),
      paint(at(new THREE.BoxGeometry(0.08, 0.5, 0.08), 0.45, 0.85, -1.0), '#333'),
      // driver
      paint(at(new THREE.BoxGeometry(0.55, 0.55, 0.4), 0, 1.05, -0.2), '#2c5aa0'),
      paint(at(new THREE.IcosahedronGeometry(0.32, 1), 0, 1.55, -0.15), '#f4f4f4'),
      paint(at(new THREE.BoxGeometry(0.46, 0.14, 0.1), 0, 1.57, 0.12), '#222'),
      // steering wheel
      paint(at(new THREE.BoxGeometry(0.4, 0.06, 0.06), 0, 1.0, 0.35), '#222'),
    ]),
    mat,
  );
  group.add(body);
  const wheelGeo = merge([paint(new THREE.CylinderGeometry(0.32, 0.32, 0.32, 10).rotateZ(Math.PI / 2), '#1d1d1f')]);
  const wheels: THREE.Mesh[] = [];
  for (const [x, z] of [
    [-0.75, 0.75],
    [0.75, 0.75],
    [-0.75, -0.75],
    [0.75, -0.75],
  ]) {
    const w = new THREE.Mesh(wheelGeo, mat);
    w.position.set(x, 0.32, z);
    group.add(w);
    wheels.push(w);
  }
  // Blob shadow (cheap, no shadow maps).
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(1.3, 16).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }),
  );
  shadow.position.y = 0.03;
  shadow.scale.set(0.9, 1, 1.3);
  group.add(shadow);
  return { group, wheels, body, shadow };
}
