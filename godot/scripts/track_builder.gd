## Track meshes: road ribbon, terrain skirts, barriers, start/finish, props.
## Port of src/track/builder.ts + decor.ts (decoration priority: overrides >
## OSM context > seeded rules, so every player sees the same scenery).
extends RefCounted

const Geo := preload("res://scripts/geo.gd")
const TrackPath := preload("res://scripts/track_path.gd")
const MeshKit := preload("res://scripts/mesh_kit.gd")
const Tex := preload("res://scripts/textures.gd")
const Props := preload("res://scripts/props.gd")

const CHUNK := 120
const TERRAIN_COLS := [1.5, 4.0, 10.0, 22.0, 40.0, 65.0, 95.0]
const SURFACES := ["asphalt", "gravel", "dirt"]
const AREA_COLORS := {
	"woods": "#3e6a2e", "farmland": "#a9a955", "meadow": "#7ea548", "water": "#4a7896",
	"residential": "#77a24a", "industrial": "#8d8a7e", "rock": "#8a8578", "other": "#6a9140", "none": "#5e8a38",
}
const PRIORITY := ["water", "residential", "industrial", "farmland", "meadow", "rock", "woods", "other"]

var root := Node3D.new()
var path: TrackPath
var start_sample := 0
var finish_sample := 0
var checkpoint_samples: Array[int] = []
var bounds := AABB()
var areas: Array = [] # {kind, ring: PackedVector2Array, min: Vector2, max: Vector2}
var buildings: Array = [] # {ring, height, c: Vector2}
var _vc := MeshKit.vc_material()
var _vc2 := MeshKit.vc_material(true)


func _init(track: Dictionary) -> void:
	path = TrackPath.new(track)
	root.name = "Track"
	_index_context(track)
	_build_road_and_ground()
	_build_barriers()
	_build_lines(track)
	_build_context_meshes()
	_build_decor()
	_build_far_ground()


func _add(mesh: Mesh, mat: Material = null) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.mesh = mesh
	if mat:
		mi.material_override = mat
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	root.add_child(mi)
	return mi


# ---------------------------------------------------------------- context
func _index_context(track: Dictionary) -> void:
	if not track.has("context"):
		return
	var ctx: Dictionary = track.context
	for ar in ctx.get("areas", []):
		var ring := _ring(ar.ring)
		var mn := Vector2(INF, INF)
		var mx := Vector2(-INF, -INF)
		for v in ring:
			mn = mn.min(v)
			mx = mx.max(v)
		areas.append({"kind": ar.kind, "ring": ring, "min": mn, "max": mx})
	areas.sort_custom(func(a, b): return PRIORITY.find(a.kind) < PRIORITY.find(b.kind))
	for b in ctx.get("buildings", []):
		var ring := _ring(b.ring)
		var c := Vector2.ZERO
		for v in ring:
			c += v
		buildings.append({"ring": ring, "height": float(b.get("height", 6.0)), "c": c / ring.size()})


func _ring(src: Array) -> PackedVector2Array:
	var out := PackedVector2Array()
	for ll in src:
		out.append(path.to_xz(ll[0], ll[1]))
	return out


func area_at(x: float, z: float) -> String:
	for a in areas:
		if x < a.min.x or x > a.max.x or z < a.min.y or z > a.max.y:
			continue
		if Geo.point_in_ring(x, z, a.ring):
			return a.kind
	return ""


func inside_building(x: float, z: float) -> bool:
	for b in buildings:
		if absf(b.c.x - x) > 40 or absf(b.c.y - z) > 40:
			continue
		if Geo.point_in_ring(x, z, b.ring):
			return true
	return false


# ---------------------------------------------------------------- road + ground
func _build_road_and_ground() -> void:
	var S := path.samples
	var M := S.size()
	var last_idx := M if path.closed else M - 1
	var road_mats := []
	for s in SURFACES:
		var m := StandardMaterial3D.new()
		m.albedo_texture = Tex.road(s)
		m.roughness = 1.0
		m.specular_mode = BaseMaterial3D.SPECULAR_DISABLED
		m.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS_ANISOTROPIC
		road_mats.append(m)
	var ground_mat := MeshKit.vc_material()
	var steep_col := Color("#7d7564")

	var a := 0
	while a < last_idx:
		var b := mini(a + CHUNK, last_idx)
		# Road ribbon, one surface per material.
		var mesh := ArrayMesh.new()
		for si in SURFACES.size():
			var pos := PackedVector3Array()
			var uv := PackedVector2Array()
			var nrm := PackedVector3Array()
			for k in range(a, b):
				var s0 := S[k % M]
				if s0.surface != SURFACES[si]:
					continue
				var s1 := S[(k + 1) % M]
				var v0 := s0.s / 10.0
				var v1 := (path.length if k + 1 >= M else s1.s) / 10.0
				var l0 := s0.p - s0.r * s0.half + Vector3(0, 0.02, 0)
				var r0 := s0.p + s0.r * s0.half + Vector3(0, 0.02, 0)
				var l1 := s1.p - s1.r * s1.half + Vector3(0, 0.02, 0)
				var r1 := s1.p + s1.r * s1.half + Vector3(0, 0.02, 0)
				# Godot front faces are clockwise.
				pos.append_array([l0, l1, r0, r0, l1, r1])
				uv.append_array([Vector2(0, v0), Vector2(0, v1), Vector2(1, v0), Vector2(1, v0), Vector2(0, v1), Vector2(1, v1)])
				for i in 6:
					nrm.append(Vector3.UP)
			if pos.is_empty():
				continue
			var arr := []
			arr.resize(Mesh.ARRAY_MAX)
			arr[Mesh.ARRAY_VERTEX] = pos
			arr[Mesh.ARRAY_NORMAL] = nrm
			arr[Mesh.ARRAY_TEX_UV] = uv
			mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
			mesh.surface_set_material(mesh.get_surface_count() - 1, road_mats[si])
		if mesh.get_surface_count() > 0:
			_add(mesh)

		# Shoulders + terrain skirt.
		var kit := MeshKit.new()
		var prev: Array = []
		for k in range(a, b + 1):
			var kk := k % M
			var sm := S[kk]
			var cur := []
			for side: int in [-1, 1]:
				var inner := (sm.curv > 0 and side > 0) or (sm.curv < 0 and side < 0)
				var max_off := 0.92 / absf(sm.curv) if inner and absf(sm.curv) > 1e-4 else INF
				var edge := sm.half + TrackPath.SHOULDER
				var offs := [sm.half, edge]
				for o in TERRAIN_COLS:
					offs.append(maxf(edge + 1.0, minf(edge + o, max_off)))
				var col_pts := []
				for ci in offs.size():
					var o: float = offs[ci]
					var y: float
					if sm.tunnel:
						y = sm.p.y + (-0.03 if ci < 2 else 4.0 + o * 0.2)
					elif ci == 0:
						y = sm.p.y - 0.01
					elif ci == 1:
						y = sm.p.y - 0.08
					else:
						y = path.terrain_y(kk, side, o)
					var x := sm.p.x + sm.r.x * side * o
					var z := sm.p.z + sm.r.z * side * o
					var c: Color
					if ci < 2:
						c = Color(_shoulder_color(sm.surface))
					else:
						var area := area_at(x, z)
						c = Color(AREA_COLORS[area if area != "" else "none"])
						var steep := absf(y - sm.p.y) / maxf(1.0, o - edge)
						if area != "water" and steep > 0.6:
							c = c.lerp(steep_col, 0.6)
						if area == "farmland" and int(floor(sm.s / 18.0)) % 2 == 1:
							c = c.darkened(0.07)
						var n := Geo.noise1(path.seed + 77, x * 0.05 + z * 0.031) * 0.04
						c = c.lightened(n) if n > 0 else c.darkened(-n)
					col_pts.append([Vector3(x, y, z), c])
				cur.append(col_pts)
			if not prev.is_empty():
				for si in 2:
					var A: Array = prev[si]
					var B: Array = cur[si]
					for c in A.size() - 1:
						var i0: Vector3 = A[c][0]
						var i1: Vector3 = A[c + 1][0]
						var j0: Vector3 = B[c][0]
						var j1: Vector3 = B[c + 1][0]
						var col: Color = A[c + 1][1]
						_tri_up(kit, i0, j0, i1, col)
						_tri_up(kit, i1, j0, j1, col)
			prev = cur
		_add(kit.commit(), ground_mat)
		a = b


func _tri_up(kit: MeshKit, a: Vector3, b: Vector3, c: Vector3, col: Color) -> void:
	if (b - a).cross(c - a).y >= 0:
		kit.tri(a, b, c, col)
	else:
		kit.tri(a, c, b, col)


static func _shoulder_color(s: String) -> String:
	return "#7a8f4a" if s == "asphalt" else ("#9a8f78" if s == "gravel" else "#8a7356")


# ---------------------------------------------------------------- barriers
func _build_barriers() -> void:
	var S := path.samples
	var M := S.size()
	var last_idx := M if path.closed else M - 1
	var kit := MeshKit.new()
	var rail := Color("#b8bec4")
	var wood := Color("#8a6440")
	var red := Color("#d0352b")
	var white := Color("#f0f0f0")
	var steel_posts: Array[Transform3D] = []
	var wood_posts: Array[Transform3D] = []
	for side: int in [-1, 1]:
		for k in last_idx:
			var sa := S[k % M]
			var sb := S[(k + 1) % M]
			var style := sa.barrier_l if side < 0 else sa.barrier_r
			var style_b := sb.barrier_l if side < 0 else sb.barrier_r
			var wa := path.wall_offset(sa)
			var wb := path.wall_offset(sb)
			if style == "guardrail" and style_b == "guardrail":
				kit.quad(_edge(sa, side, wa, 0.45), _edge(sb, side, wb, 0.45), _edge(sb, side, wb, 0.85), _edge(sa, side, wa, 0.85), rail)
			elif style == "fence" and style_b == "fence":
				for h: float in [0.45, 0.85]:
					kit.quad(_edge(sa, side, wa, h), _edge(sb, side, wb, h), _edge(sb, side, wb, h + 0.1), _edge(sa, side, wa, h + 0.1), wood)
			elif style == "curb" and style_b == "curb":
				var col := red if (k / 2) % 2 == 1 else white
				kit.quad(_edge(sa, side, wa - 0.6, 0.0), _edge(sb, side, wb - 0.6, 0.0), _edge(sb, side, wb, 0.3), _edge(sa, side, wa, 0.3), col)
			if k % 2 == 0 and (style == "guardrail" or style == "fence"):
				var xf := Transform3D(Basis(Vector3.UP, atan2(sa.t.x, sa.t.z)), _edge(sa, side, wa + 0.05, 0.0))
				if style == "guardrail":
					steel_posts.append(xf)
				else:
					wood_posts.append(xf)
	# Bridge decks + tunnel tubes
	var tunnel_col := Color("#4b4a48")
	var deck_col := Color("#8d8d88")
	for k in last_idx:
		var sa := S[k % M]
		var sb := S[(k + 1) % M]
		if sa.bridge and sb.bridge:
			for side: int in [-1, 1]:
				var wa := path.wall_offset(sa)
				var wb := path.wall_offset(sb)
				kit.quad(_edge(sa, side, wa, -1.2), _edge(sb, side, wb, -1.2), _edge(sb, side, wb, 0.0), _edge(sa, side, wa, 0.0), deck_col)
		if sa.tunnel and sb.tunnel:
			var ra := path.wall_offset(sa) + 0.3
			var rb := path.wall_offset(sb) + 0.3
			for j in 8:
				var a0 := j / 8.0 * PI
				var a1 := (j + 1) / 8.0 * PI
				kit.quad(_ring_pt(sa, ra, a0), _ring_pt(sb, rb, a0), _ring_pt(sb, rb, a1), _ring_pt(sa, ra, a1), tunnel_col)
	_add(kit.commit(), _vc2)

	var steel := MeshKit.new()
	steel.box(MeshKit.at(0, 0.47, 0), Vector3(0.12, 0.95, 0.12), Color("#7f868c"))
	_multimesh(steel.commit(), steel_posts)
	var woodk := MeshKit.new()
	woodk.box(MeshKit.at(0, 0.57, 0), Vector3(0.18, 1.15, 0.12), Color("#6e4e30"))
	_multimesh(woodk.commit(), wood_posts)

	# Bridge pillars
	var pillars: Array[Transform3D] = []
	for k in range(0, M, 10):
		var sm := S[k]
		if not sm.bridge:
			continue
		for side: int in [-1, 1]:
			var off := sm.half * 0.6 * side
			pillars.append(Transform3D(Basis(Vector3.UP, atan2(sm.t.x, sm.t.z)), sm.p + sm.r * off + Vector3(0, -11, 0)))
	if not pillars.is_empty():
		var pk := MeshKit.new()
		pk.box(Transform3D.IDENTITY, Vector3(1.6, 20, 1.6), Color("#9a9892"))
		_multimesh(pk.commit(), pillars)


func _edge(sm: TrackPath.Sample, side: int, off: float, h: float) -> Vector3:
	return Vector3(sm.p.x + sm.r.x * side * off, sm.p.y + h, sm.p.z + sm.r.z * side * off)


func _ring_pt(sm: TrackPath.Sample, r: float, ang: float) -> Vector3:
	return Vector3(sm.p.x + sm.r.x * cos(ang) * r, sm.p.y + sin(ang) * r * 0.75, sm.p.z + sm.r.z * cos(ang) * r)


func _multimesh(mesh: Mesh, xfs: Array, cols: Array = []) -> void:
	if xfs.is_empty():
		return
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = not cols.is_empty()
	mm.mesh = mesh
	mm.instance_count = xfs.size()
	for i in xfs.size():
		mm.set_instance_transform(i, xfs[i])
		if mm.use_colors:
			mm.set_instance_color(i, cols[i])
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	mmi.material_override = _vc
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	root.add_child(mmi)


# ---------------------------------------------------------------- start / finish / checkpoints
func _build_lines(track: Dictionary) -> void:
	var S := path.samples
	start_sample = path.sample_for_center_index(float(track.start))
	var last_ci := float(track.get("finish", track.centerline.size() - 1))
	finish_sample = start_sample if path.closed else path.sample_for_center_index(last_ci)
	for c in track.checkpoints:
		checkpoint_samples.append(path.sample_for_center_index(float(c)))
	var checker := Tex.checker()
	if path.closed:
		_add_line(start_sample, "BACK ROADS RACING", Color("#d6332a"), checker)
	else:
		_add_line(start_sample, "START", Color("#2d7a3e"), checker)
		_add_line(finish_sample, "FINISH", Color("#d6332a"), checker)
	var flag := MeshKit.new()
	flag.box(MeshKit.at(0, 1.2, 0), Vector3(0.15, 2.4, 0.15), Color("#f0f0f0"))
	flag.box(MeshKit.at(0, 2.05, 0.45), Vector3(0.05, 0.6, 0.9), Color("#ff8a1f"))
	var xfs: Array[Transform3D] = []
	for k in checkpoint_samples:
		var sm := S[k]
		for side: int in [-1, 1]:
			var off := (path.wall_offset(sm) + 0.4) * side
			xfs.append(Transform3D(Basis(Vector3.UP, atan2(-sm.t.x, -sm.t.z)), sm.p + sm.r * off))
	_multimesh(flag.commit(), xfs)
	for sm in S:
		bounds = bounds.expand(sm.p) if bounds.size != Vector3.ZERO else AABB(sm.p, Vector3(0.001, 0.001, 0.001))


func _add_line(k: int, label: String, color: Color, checker: Texture2D) -> void:
	var sm := path.samples[k]
	var w := path.wall_offset(sm)
	var yaw := atan2(sm.t.x, sm.t.z)
	var node := Node3D.new()
	node.position = sm.p
	node.rotation.y = yaw
	root.add_child(node)
	var strip := MeshInstance3D.new()
	var pm := PlaneMesh.new()
	pm.size = Vector2(sm.half * 2.0, 2.0)
	strip.mesh = pm
	var sm_mat := StandardMaterial3D.new()
	sm_mat.albedo_texture = checker
	sm_mat.uv1_scale = Vector3(maxf(1.0, roundf(sm.half / 4.0)), 1, 1)
	sm_mat.roughness = 1.0
	strip.material_override = sm_mat
	strip.position.y = 0.04
	node.add_child(strip)
	var kit := MeshKit.new()
	for side: int in [-1, 1]:
		kit.box(MeshKit.at(side * (w + 0.4), 3, 0), Vector3(0.5, 6, 0.5), Color("#e7e7e7"))
	kit.box(MeshKit.at(0, 5.6, 0), Vector3(2.0 * w + 1.3, 1.6, 0.12), color)
	var arch := MeshInstance3D.new()
	arch.mesh = kit.commit()
	arch.material_override = _vc
	node.add_child(arch)
	for dir: int in [1, -1]:
		var lab := Label3D.new()
		lab.text = label
		lab.font_size = 96
		lab.pixel_size = 0.01
		lab.outline_size = 0
		lab.modulate = Color.WHITE
		lab.shaded = false
		lab.double_sided = false
		lab.position = Vector3(0, 5.6, 0.07 * dir)
		lab.rotation.y = 0.0 if dir > 0 else PI
		lab.width = (2.0 * w + 1.0) / lab.pixel_size
		var fit := minf(1.0, (2.0 * w) / (label.length() * 0.62))
		lab.scale = Vector3(fit, fit, fit)
		node.add_child(lab)


# ---------------------------------------------------------------- water + buildings
func _build_context_meshes() -> void:
	var S := path.samples
	var water := MeshKit.new()
	for a in areas:
		if a.kind != "water":
			continue
		var ring: PackedVector2Array = a.ring
		var idx := Geometry2D.triangulate_polygon(ring)
		var cxz: Vector2 = (a.min + a.max) * 0.5
		var near := path.distance_to_road(cxz.x, cxz.y)
		var y := (S[int(near.y)].p.y if near.y >= 0 else 0.0) - 2.5
		for i in range(0, idx.size(), 3):
			var p := [ring[idx[i]], ring[idx[i + 1]], ring[idx[i + 2]]]
			var v := [Vector3(p[0].x, y, p[0].y), Vector3(p[1].x, y, p[1].y), Vector3(p[2].x, y, p[2].y)]
			_tri_up(water, v[0], v[1], v[2], Color("#4f86a8"))
	if not water.verts.is_empty():
		var wm := MeshKit.vc_material()
		wm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		wm.albedo_color = Color(1, 1, 1, 0.85)
		_add(water.commit(), wm)
	var bk := MeshKit.new()
	var wall_cols := ["#e6e0cf", "#d9d2c2", "#c9b99a", "#b9c4c9", "#e2d4b5", "#a85a45"]
	for b in buildings:
		var c: Vector2 = b.c
		if path.distance_to_road(c.x, c.y).x > 150:
			continue
		var ring: PackedVector2Array = b.ring
		var base := path.ground_at(c.x, c.y) - 0.6
		var top := base + float(b.height)
		var col := Color(wall_cols[absi(int(floor(c.x * 7 + c.y * 13))) % wall_cols.size()])
		var ccw := _signed_area(ring) > 0
		var n := ring.size()
		for i in n:
			var p0 := ring[i]
			var p1 := ring[(i + 1) % n]
			if ccw:
				var t := p0; p0 = p1; p1 = t
			bk.quad(Vector3(p0.x, base, p0.y), Vector3(p1.x, base, p1.y), Vector3(p1.x, top, p1.y), Vector3(p0.x, top, p0.y), col)
		var idx := Geometry2D.triangulate_polygon(ring)
		for i in range(0, idx.size(), 3):
			_tri_up(bk, Vector3(ring[idx[i]].x, top, ring[idx[i]].y), Vector3(ring[idx[i + 1]].x, top, ring[idx[i + 1]].y), Vector3(ring[idx[i + 2]].x, top, ring[idx[i + 2]].y), col.darkened(0.15))
	if not bk.verts.is_empty():
		_add(bk.commit(), _vc2)


static func _signed_area(r: PackedVector2Array) -> float:
	var a := 0.0
	for i in r.size():
		var p := r[i]
		var q := r[(i + 1) % r.size()]
		a += p.x * q.y - q.x * p.y
	return a * 0.5


# ---------------------------------------------------------------- decoration
func _side_matches(side, s: int) -> bool:
	return side == null or side == "both" or ((side == "left") == (s < 0))


func _build_decor() -> void:
	var S := path.samples
	var R := Geo.Rng.new(path.seed)
	var overrides: Array = path.track.decor.overrides
	var out := {} # kind -> Array of [x, y, z, rot, scale]
	var cleared := func(ci: float, side: int) -> bool:
		for o in overrides:
			if o.type == "clear" and ci >= o.from - 0.5 and ci <= o.to + 0.5 and _side_matches(o.get("side"), side):
				return true
		return false
	var density := func(ci: float, side: int) -> float:
		var m := 1.0
		for o in overrides:
			if o.type == "density" and ci >= o.from - 0.5 and ci <= o.to + 0.5 and _side_matches(o.get("side"), side):
				m *= float(o.trees)
		return m
	var push := func(kind: String, x: float, z: float, rot: float, sc: float) -> void:
		if not out.has(kind):
			out[kind] = []
		out[kind].append([x, path.ground_at(x, z), z, rot, sc])

	for k in range(0, S.size(), 3):
		var sm := S[k]
		if sm.tunnel:
			continue
		for side: int in [-1, 1]:
			if cleared.call(sm.ci, side):
				continue
			var dm: float = density.call(sm.ci, side)
			for c in 3:
				var off := sm.half + TrackPath.SHOULDER + 2.5 + pow(R.next(), 0.8) * 75.0
				var jit := (R.next() - 0.5) * 6.0
				var x := sm.p.x + sm.r.x * side * off + sm.t.x * jit
				var z := sm.p.z + sm.r.z * side * off + sm.t.z * jit
				var roll := R.next()
				var pick := R.next()
				var rot := R.next() * TAU
				var sc := 0.75 + R.next() * 0.6
				if path.distance_to_road(x, z).x < TrackPath.SHOULDER + 2.5:
					continue
				if inside_building(x, z):
					continue
				var area := area_at(x, z)
				var kind := ""
				var p := 0.0
				match area:
					"water":
						pass
					"woods":
						p = 0.92
						kind = "pine" if pick < 0.55 else "tree"
					"farmland":
						if roll < 0.035:
							kind = "hay"
						else:
							p = 0.04
							kind = "tree"
					"meadow":
						p = 0.1
						kind = "bush" if pick < 0.5 else "tree"
					"residential":
						p = 0.22
						kind = "bush" if pick < 0.4 else "tree"
					"industrial":
						p = 0.05
						kind = "bush"
					"rock":
						p = 0.4
						kind = "rock"
					_:
						var steep := absf(path.terrain_y(k, side, off + 6) - path.terrain_y(k, side, off)) / 6.0
						if steep > 0.45 and pick < 0.35:
							kind = "rock"
							p = 0.6
						else:
							p = 0.38 + minf(0.35, (off - sm.half) / 120.0)
							kind = "pine" if pick < 0.5 else ("tree" if pick < 0.9 else "bush")
				if kind == "":
					continue
				if kind != "hay":
					if roll >= p * dm:
						continue
				elif dm == 0.0:
					continue
				push.call(kind, x, z, rot, sc * 1.3 if kind == "rock" else sc)

	var mailbox_ok := func(cls: String) -> bool:
		return cls in ["residential", "unclassified", "tertiary", "secondary", "road", "living_street"]
	if not buildings.is_empty():
		for b in buildings:
			var c: Vector2 = b.c
			var dr := path.distance_to_road(c.x, c.y)
			if dr.y < 0 or dr.x > 40:
				continue
			var sm := S[int(dr.y)]
			if not mailbox_ok.call(sm.road_class) or R.next() > 0.6:
				continue
			var lat := (c.x - sm.p.x) * sm.r.x + (c.y - sm.p.z) * sm.r.z
			var side := -1 if lat < 0 else 1
			if cleared.call(sm.ci, side):
				continue
			var off := path.wall_offset(sm) + 1.2
			push.call("mailbox", sm.p.x + sm.r.x * side * off, sm.p.z + sm.r.z * side * off, atan2(-sm.r.x * side, -sm.r.z * side), 1.0)
	else:
		for k in range(40, S.size() - 40, 60):
			if R.next() > 0.35:
				continue
			var sm := S[k]
			if sm.bridge or sm.tunnel or absf(sm.curv) > 1.0 / 60.0:
				continue
			var side := -1 if R.next() < 0.5 else 1
			if cleared.call(sm.ci, side):
				continue
			var area := area_at(sm.p.x, sm.p.z)
			if area == "water" or area == "woods":
				continue
			var off := path.wall_offset(sm) + 12.0 + R.next() * 8.0
			var x := sm.p.x + sm.r.x * side * off
			var z := sm.p.z + sm.r.z * side * off
			if path.distance_to_road(x, z).x < 9:
				continue
			var face := atan2(-sm.r.x * side, -sm.r.z * side)
			push.call("barn" if R.next() < 0.25 else "house", x, z, face, 0.9 + R.next() * 0.3)
			if mailbox_ok.call(sm.road_class):
				var mo := path.wall_offset(sm) + 1.2
				push.call("mailbox", sm.p.x + sm.r.x * side * mo, sm.p.z + sm.r.z * side * mo, face, 1.0)

	var last_sign := -999
	for k in S.size():
		var sm := S[k]
		if absf(sm.curv) < 1.0 / 40.0 or k - last_sign < 8 or sm.bridge or sm.tunnel:
			continue
		var side := -1 if sm.curv > 0 else 1
		if cleared.call(sm.ci, side):
			continue
		last_sign = k
		var off := path.wall_offset(sm) + 1.4
		var rot := atan2(-sm.t.x, -sm.t.z) if sm.curv > 0 else atan2(sm.t.x, sm.t.z)
		push.call("sign", sm.p.x + sm.r.x * side * off, sm.p.z + sm.r.z * side * off, rot, 1.0)

	for o in overrides:
		if o.type != "place":
			continue
		var xz := path.to_xz(o.at[0], o.at[1])
		push.call(o.kind, xz.x, xz.y, deg_to_rad(float(o.get("rotation", 0.0))), float(o.get("scale", 1.0)))

	for kind in out:
		var list: Array = out[kind]
		var xfs: Array[Transform3D] = []
		var cols: Array[Color] = []
		for p in list:
			var s: float = p[4]
			xfs.append(Transform3D(Basis(Vector3.UP, p[3]).scaled(Vector3(s, s, s)), Vector3(p[0], p[1] - 0.1, p[2])))
			var h := absf(fmod(sin(p[0] * 12.9898 + p[2] * 78.233) * 43758.5453, 1.0))
			if kind == "house":
				cols.append(Color.from_hsv(h, 0.2, 0.95))
			else:
				var t := 0.85 + h * 0.3
				cols.append(Color(t, t, t))
		_multimesh(Props.mesh(kind), xfs, cols)


func _build_far_ground() -> void:
	var size := bounds.size
	var center := bounds.get_center()
	var pm := PlaneMesh.new()
	pm.size = Vector2(size.x + 3000, size.z + 3000)
	var mi := MeshInstance3D.new()
	mi.mesh = pm
	var m := StandardMaterial3D.new()
	m.albedo_color = Color("#4d7530")
	m.roughness = 1.0
	m.specular_mode = BaseMaterial3D.SPECULAR_DISABLED
	mi.material_override = m
	mi.position = Vector3(center.x, bounds.position.y - 25, center.z)
	root.add_child(mi)
