## Flat-shaded, vertex-coloured low-poly mesh building (no asset files).
## Triangles are given counter-clockwise seen from the front (Three.js
## convention) and flipped to Godot's clockwise order on output.
extends RefCounted

var verts := PackedVector3Array()
var normals := PackedVector3Array()
var colors := PackedColorArray()
var uvs := PackedVector2Array()
var with_uv := false


func tri(a: Vector3, b: Vector3, c: Vector3, col: Color) -> void:
	var n := (b - a).cross(c - a)
	if n.length_squared() < 1e-12:
		return
	n = n.normalized()
	verts.append(a); verts.append(c); verts.append(b)
	for i in 3:
		normals.append(n)
		colors.append(col)


func quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, col: Color) -> void:
	tri(a, b, c, col)
	tri(a, c, d, col)


## Double sided quad (for thin rails and fences).
func quad2(a: Vector3, b: Vector3, c: Vector3, d: Vector3, col: Color) -> void:
	quad(a, b, c, d, col)
	quad(a, d, c, b, col)


func box(xf: Transform3D, size: Vector3, col: Color) -> void:
	var h := size * 0.5
	var p := [
		Vector3(-h.x, -h.y, -h.z), Vector3(h.x, -h.y, -h.z), Vector3(h.x, h.y, -h.z), Vector3(-h.x, h.y, -h.z),
		Vector3(-h.x, -h.y, h.z), Vector3(h.x, -h.y, h.z), Vector3(h.x, h.y, h.z), Vector3(-h.x, h.y, h.z),
	]
	for i in 8:
		p[i] = xf * p[i]
	quad(p[4], p[5], p[6], p[7], col) # +z
	quad(p[1], p[0], p[3], p[2], col) # -z
	quad(p[5], p[1], p[2], p[6], col) # +x
	quad(p[0], p[4], p[7], p[3], col) # -x
	quad(p[7], p[6], p[2], p[3], col) # +y
	quad(p[0], p[1], p[5], p[4], col) # -y


## Cylinder / cone along +y, centred on the origin like Three's geometries.
func cylinder(xf: Transform3D, r_top: float, r_bot: float, height: float, seg: int, col: Color) -> void:
	var hy := height * 0.5
	for i in seg:
		var a0 := TAU * i / seg
		var a1 := TAU * (i + 1) / seg
		var b0 := xf * Vector3(sin(a0) * r_bot, -hy, cos(a0) * r_bot)
		var b1 := xf * Vector3(sin(a1) * r_bot, -hy, cos(a1) * r_bot)
		var t0 := xf * Vector3(sin(a0) * r_top, hy, cos(a0) * r_top)
		var t1 := xf * Vector3(sin(a1) * r_top, hy, cos(a1) * r_top)
		if r_top > 0.0:
			quad(b0, b1, t1, t0, col)
			tri(xf * Vector3(0, hy, 0), t0, t1, col)
		else:
			tri(b0, b1, t0, col)
		tri(xf * Vector3(0, -hy, 0), b1, b0, col)


const _ICO_T := 1.618034
const _ICO_V := [
	Vector3(-1, _ICO_T, 0), Vector3(1, _ICO_T, 0), Vector3(-1, -_ICO_T, 0), Vector3(1, -_ICO_T, 0),
	Vector3(0, -1, _ICO_T), Vector3(0, 1, _ICO_T), Vector3(0, -1, -_ICO_T), Vector3(0, 1, -_ICO_T),
	Vector3(_ICO_T, 0, -1), Vector3(_ICO_T, 0, 1), Vector3(-_ICO_T, 0, -1), Vector3(-_ICO_T, 0, 1),
]
const _ICO_F := [
	[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
	[1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
	[3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
	[4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
]


func ico(xf: Transform3D, radius: float, col: Color, detail: int = 0) -> void:
	for f in _ICO_F:
		var a: Vector3 = _ICO_V[f[0]].normalized()
		var b: Vector3 = _ICO_V[f[1]].normalized()
		var c: Vector3 = _ICO_V[f[2]].normalized()
		if detail == 0:
			tri(xf * (a * radius), xf * (b * radius), xf * (c * radius), col)
		else:
			var ab := ((a + b) * 0.5).normalized()
			var bc := ((b + c) * 0.5).normalized()
			var ca := ((c + a) * 0.5).normalized()
			for t in [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]:
				tri(xf * (t[0] * radius), xf * (t[1] * radius), xf * (t[2] * radius), col)


## Triangular prism roof: ridge along z.
func roof(xf: Transform3D, w: float, h: float, d: float, col: Color) -> void:
	var hw := w * 0.5
	var hd := d * 0.5
	var l0 := xf * Vector3(-hw, 0, -hd)
	var r0 := xf * Vector3(hw, 0, -hd)
	var t0 := xf * Vector3(0, h, -hd)
	var l1 := xf * Vector3(-hw, 0, hd)
	var r1 := xf * Vector3(hw, 0, hd)
	var t1 := xf * Vector3(0, h, hd)
	tri(l1, r1, t1, col)
	tri(r0, l0, t0, col)
	quad(r1, r0, t0, t1, col)
	quad(l0, l1, t1, t0, col)


static func at(x: float, y: float, z: float, ry: float = 0.0, s: Vector3 = Vector3.ONE) -> Transform3D:
	return Transform3D(Basis(Vector3.UP, ry).scaled(s), Vector3(x, y, z))


func commit() -> ArrayMesh:
	var mesh := ArrayMesh.new()
	if verts.is_empty():
		return mesh
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = verts
	arr[Mesh.ARRAY_NORMAL] = normals
	arr[Mesh.ARRAY_COLOR] = colors
	if with_uv:
		arr[Mesh.ARRAY_TEX_UV] = uvs
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	return mesh


static func vc_material(double_sided: bool = false) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.vertex_color_use_as_albedo = true
	m.vertex_color_is_srgb = true
	m.roughness = 1.0
	m.metallic_specular = 0.0
	m.specular_mode = BaseMaterial3D.SPECULAR_DISABLED
	m.shading_mode = BaseMaterial3D.SHADING_MODE_PER_VERTEX
	if double_sided:
		m.cull_mode = BaseMaterial3D.CULL_DISABLED
	return m
