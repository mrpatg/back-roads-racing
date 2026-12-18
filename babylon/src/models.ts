import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { CreateBoxVertexData } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinderVertexData } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateIcoSphereVertexData } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder';
import { CreatePolyhedronVertexData } from '@babylonjs/core/Meshes/Builders/polyhedronBuilder';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import type { DecorKind } from '../../src/track/schema.ts';
import { hex, merge, part, Soup } from './geom.ts';

/** Low-poly props built from Babylon primitives with baked vertex colors. All face +z. */

const box = (w: number, h: number, d: number) => CreateBoxVertexData({ width: w, height: h, depth: d });
const cyl = (rTop: number, rBot: number, h: number, seg: number) =>
  CreateCylinderVertexData({ diameterTop: rTop * 2, diameterBottom: rBot * 2, height: h, tessellation: seg });
const ico = (r: number, sub = 1) => CreateIcoSphereVertexData({ radius: r, subdivisions: sub, flat: true });

/** Triangular prism roof along z: base width w at y0, ridge at y0 + h. */
function prismRoof(w: number, h: number, len: number, y0: number, color: string) {
  const s = new Soup();
  const c = hex(color);
  const z0 = -len / 2,
    z1 = len / 2;
  const L = (z: number) => new Vector3(-w / 2, y0, z),
    R = (z: number) => new Vector3(w / 2, y0, z),
    T = (z: number) => new Vector3(0, y0 + h, z);
  s.quad(L(z1), R(z1), R(z0), L(z0), c); // bottom (faces down)
  s.quad(L(z0), T(z0), T(z1), L(z1), c);
  s.quad(R(z1), T(z1), T(z0), R(z0), c);
  s.tri(L(z1), R(z1), T(z1), c);
  s.tri(R(z0), L(z0), T(z0), c);
  return s;
}

const cache = new Map<DecorKind, Soup>();

export function propSoup(kind: DecorKind): Soup {
  const hit = cache.get(kind);
  if (hit) return hit;
  let g: Soup;
  switch (kind) {
    case 'tree':
      g = merge([
        part(cyl(0.25, 0.35, 3, 5), '#6b4a2f', 0, 1.5, 0),
        part(ico(2.4), '#4f8a3a', 0, 4.6, 0, 0, 1, 1.1, 1),
        part(ico(1.6), '#5e9a42', 0.9, 3.6, 0.6),
      ]);
      break;
    case 'pine':
      g = merge([
        part(cyl(0.2, 0.3, 2, 5), '#5a3d26', 0, 1, 0),
        part(cyl(0, 2.2, 4, 6), '#2f6b3a', 0, 3.5, 0),
        part(cyl(0, 1.6, 3.4, 6), '#357841', 0, 5.8, 0),
        part(cyl(0, 1.0, 2.4, 6), '#3c8448', 0, 7.7, 0),
      ]);
      break;
    case 'bush':
      g = part(ico(1.1), '#4c7d36', 0, 0.6, 0, 0, 1.3, 0.8, 1);
      break;
    case 'rock':
      g = part(CreatePolyhedronVertexData({ type: 2, size: 0.6 }), '#8c8a84', 0, 0.4, 0, 0, 1.4, 0.8, 1.1);
      break;
    case 'house':
      g = merge([
        part(box(7, 3.4, 6), '#e8e2d0', 0, 1.7, 0),
        part(cyl(0, 5.6, 2.6, 4), '#7a3b2e', 0, 4.7, 0, Math.PI / 4, 1, 1, 0.85),
        part(box(1.1, 2, 0.1), '#5a3d26', 0, 1, 3.03),
        part(box(1.2, 1, 0.1), '#a9c7d8', -2.2, 1.8, 3.03),
        part(box(1.2, 1, 0.1), '#a9c7d8', 2.2, 1.8, 3.03),
        part(box(7.6, 0.25, 2.2), '#6b5a4a', 0, 2.6, 4.0),
      ]);
      break;
    case 'barn':
      g = merge([
        part(box(8, 5, 11), '#a83228', 0, 2.5, 0),
        prismRoof(8.8, 2.6, 11.8, 5, '#3d3d40'),
        part(box(3.4, 3.8, 0.1), '#f0ebe0', 0, 1.9, 5.53),
      ]);
      break;
    case 'mailbox':
      g = merge([
        part(box(0.12, 1.1, 0.12), '#6b4a2f', 0, 0.55, 0),
        part(box(0.3, 0.3, 0.5), '#5d6a78', 0, 1.2, 0),
        part(box(0.04, 0.2, 0.06), '#d6332a', 0.17, 1.35, -0.12),
      ]);
      break;
    case 'sign':
      g = part(cyl(0.05, 0.05, 1.4, 4), '#9a9a9a', 0, 0.7, -0.05);
      break;
    case 'hay': {
      const vd = cyl(0.75, 0.75, 1.3, 8);
      vd.transform(Matrix.RotationZ(Math.PI / 2));
      g = part(vd, '#d8b45a', 0, 0.75, 0);
      break;
    }
    case 'post':
      g = part(box(0.15, 1.2, 0.15), '#7a5a3a', 0, 0.6, 0);
      break;
  }
  cache.set(kind, g);
  return g;
}

/** Kart: low-poly body, driver, wheels. Faces +z. */
export function buildKart(scene: Scene, mat: StandardMaterial, color = '#e8432e') {
  const group = new TransformNode('kart', scene);
  const body = merge([
    part(box(1.3, 0.35, 2.1), color, 0, 0.45, 0),
    part(box(1.0, 0.3, 0.7), color, 0, 0.55, 1.15),
    part(box(1.5, 0.12, 0.35), '#222222', 0, 0.42, 1.45),
    part(box(0.8, 0.5, 0.5), '#222222', 0, 0.8, -0.35),
    part(box(1.4, 0.08, 0.3), color, 0, 1.1, -1.05),
    part(box(0.08, 0.5, 0.08), '#333333', -0.45, 0.85, -1.0),
    part(box(0.08, 0.5, 0.08), '#333333', 0.45, 0.85, -1.0),
    // driver
    part(box(0.55, 0.55, 0.4), '#2c5aa0', 0, 1.05, -0.2),
    part(ico(0.32, 2), '#f4f4f4', 0, 1.55, -0.15),
    part(box(0.46, 0.14, 0.1), '#222222', 0, 1.57, 0.12),
    // steering wheel
    part(box(0.4, 0.06, 0.06), '#222222', 0, 1.0, 0.35),
  ]).toMesh('kart-body', scene, mat)!;
  body.parent = group;
  const wheelVd = cyl(0.32, 0.32, 0.32, 10);
  wheelVd.transform(Matrix.RotationZ(Math.PI / 2));
  const wheelProto = part(wheelVd, '#1d1d1f').toMesh('wheel', scene, mat)!;
  const wheels: Mesh[] = [];
  [
    [-0.75, 0.75],
    [0.75, 0.75],
    [-0.75, -0.75],
    [0.75, -0.75],
  ].forEach(([x, z], i) => {
    const w = i === 0 ? wheelProto : (wheelProto.clone(`wheel${i}`) as Mesh);
    w.position.set(x, 0.32, z);
    w.parent = group;
    wheels.push(w);
  });
  // Blob shadow (cheap, no shadow maps).
  const shadowMat = new StandardMaterial('shadow', scene);
  shadowMat.diffuseColor = Color3.Black();
  shadowMat.specularColor = Color3.Black();
  shadowMat.disableLighting = true;
  shadowMat.alpha = 0.3;
  shadowMat.disableDepthWrite = true;
  shadowMat.backFaceCulling = false;
  const shadow = CreateDisc('kart-shadow', { radius: 1.3, tessellation: 16 }, scene);
  shadow.rotation.x = Math.PI / 2;
  shadow.material = shadowMat;
  shadow.parent = group;
  shadow.position.y = 0.03;
  shadow.scaling.set(0.9, 1.3, 1);
  return { group, wheels, body, shadow };
}
