## Low-poly prop and kart meshes (port of src/track/models.ts).
extends RefCounted

const MeshKit := preload("res://scripts/mesh_kit.gd")

static var _cache := {}


static func mesh(kind: String) -> ArrayMesh:
	if _cache.has(kind):
		return _cache[kind]
	var k := MeshKit.new()
	match kind:
		"tree":
			k.cylinder(MeshKit.at(0, 1.5, 0), 0.25, 0.35, 3, 5, Color("#6b4a2f"))
			k.ico(MeshKit.at(0, 4.6, 0, 0.0, Vector3(1, 1.1, 1)), 2.4, Color("#4f8a3a"))
			k.ico(MeshKit.at(0.9, 3.6, 0.6), 1.6, Color("#5e9a42"))
		"pine":
			k.cylinder(MeshKit.at(0, 1, 0), 0.2, 0.3, 2, 5, Color("#5a3d26"))
			k.cylinder(MeshKit.at(0, 3.5, 0), 0.0, 2.2, 4, 6, Color("#2f6b3a"))
			k.cylinder(MeshKit.at(0, 5.8, 0), 0.0, 1.6, 3.4, 6, Color("#357841"))
			k.cylinder(MeshKit.at(0, 7.7, 0), 0.0, 1.0, 2.4, 6, Color("#3c8448"))
		"bush":
			k.ico(MeshKit.at(0, 0.6, 0, 0.0, Vector3(1.3, 0.8, 1)), 1.1, Color("#4c7d36"))
		"rock":
			k.ico(MeshKit.at(0, 0.4, 0, 0.0, Vector3(1.4, 0.8, 1.1)), 1.0, Color("#8c8a84"))
		"house":
			k.box(MeshKit.at(0, 1.7, 0), Vector3(7, 3.4, 6), Color("#e8e2d0"))
			k.roof(Transform3D(Basis(Vector3.UP, PI / 2), Vector3(0, 3.4, 0)), 6.6, 2.4, 7.6, Color("#7a3b2e"))
			k.box(MeshKit.at(0, 1, 3.03), Vector3(1.1, 2, 0.1), Color("#5a3d26"))
			k.box(MeshKit.at(-2.2, 1.8, 3.03), Vector3(1.2, 1, 0.1), Color("#a9c7d8"))
			k.box(MeshKit.at(2.2, 1.8, 3.03), Vector3(1.2, 1, 0.1), Color("#a9c7d8"))
			k.box(MeshKit.at(0, 2.6, 4.0), Vector3(7.6, 0.25, 2.2), Color("#6b5a4a"))
		"barn":
			k.box(MeshKit.at(0, 2.5, 0), Vector3(8, 5, 11), Color("#a83228"))
			k.roof(MeshKit.at(0, 5.0, 0), 8.8, 3.2, 11.4, Color("#3d3d40"))
			k.box(MeshKit.at(0, 1.9, 5.53), Vector3(3.4, 3.8, 0.1), Color("#f0ebe0"))
		"mailbox":
			k.box(MeshKit.at(0, 0.55, 0), Vector3(0.12, 1.1, 0.12), Color("#6b4a2f"))
			k.box(MeshKit.at(0, 1.2, 0), Vector3(0.3, 0.3, 0.5), Color("#5d6a78"))
			k.box(MeshKit.at(0.17, 1.35, -0.12), Vector3(0.04, 0.2, 0.06), Color("#d6332a"))
		"sign":
			k.cylinder(MeshKit.at(0, 0.7, -0.05), 0.05, 0.05, 1.4, 4, Color("#9a9a9a"))
			k.box(MeshKit.at(0, 1.75, 0), Vector3(0.9, 0.9, 0.04), Color("#f2c230"))
			# chevron arrow on both faces
			for zf: float in [0.03, -0.03]:
				k.box(Transform3D(Basis(Vector3.BACK, 0.7), Vector3(0.05, 1.9, zf)), Vector3(0.12, 0.42, 0.01), Color("#1a1a1a"))
				k.box(Transform3D(Basis(Vector3.BACK, -0.7), Vector3(0.05, 1.6, zf)), Vector3(0.12, 0.42, 0.01), Color("#1a1a1a"))
		"hay":
			k.cylinder(Transform3D(Basis(Vector3.BACK, PI / 2), Vector3(0, 0.75, 0)), 0.75, 0.75, 1.3, 8, Color("#d8b45a"))
		_:
			k.box(MeshKit.at(0, 0.6, 0), Vector3(0.15, 1.2, 0.15), Color("#7a5a3a"))
	var m := k.commit()
	_cache[kind] = m
	return m


## Kart body (faces +z) and one wheel mesh.
static func kart_body(color: Color) -> ArrayMesh:
	var k := MeshKit.new()
	k.box(MeshKit.at(0, 0.45, 0), Vector3(1.3, 0.35, 2.1), color)
	k.box(MeshKit.at(0, 0.55, 1.15), Vector3(1.0, 0.3, 0.7), color)
	k.box(MeshKit.at(0, 0.42, 1.45), Vector3(1.5, 0.12, 0.35), Color("#222222"))
	k.box(MeshKit.at(0, 0.8, -0.35), Vector3(0.8, 0.5, 0.5), Color("#222222"))
	k.box(MeshKit.at(0, 1.1, -1.05), Vector3(1.4, 0.08, 0.3), color)
	k.box(MeshKit.at(-0.45, 0.85, -1.0), Vector3(0.08, 0.5, 0.08), Color("#333333"))
	k.box(MeshKit.at(0.45, 0.85, -1.0), Vector3(0.08, 0.5, 0.08), Color("#333333"))
	k.box(MeshKit.at(0, 1.05, -0.2), Vector3(0.55, 0.55, 0.4), Color("#2c5aa0"))
	k.ico(MeshKit.at(0, 1.55, -0.15), 0.32, Color("#f4f4f4"), 1)
	k.box(MeshKit.at(0, 1.57, 0.12), Vector3(0.46, 0.14, 0.1), Color("#222222"))
	k.box(MeshKit.at(0, 1.0, 0.35), Vector3(0.4, 0.06, 0.06), Color("#222222"))
	return k.commit()


static func wheel() -> ArrayMesh:
	var k := MeshKit.new()
	k.cylinder(Transform3D(Basis(Vector3.BACK, PI / 2), Vector3.ZERO), 0.32, 0.32, 0.32, 10, Color("#1d1d1f"))
	return k.commit()
