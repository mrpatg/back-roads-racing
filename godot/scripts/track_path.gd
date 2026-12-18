## Track centerline -> evenly spaced samples, plus "where am I on the track"
## queries. Port of src/track/path.ts (same units: x = east, y = up, z = south).
extends RefCounted

const Geo := preload("res://scripts/geo.gd")

const SAMPLE_STEP := 2.0
const SHOULDER := 2.5
const CELL := 24.0

const MAJOR := ["motorway", "trunk", "primary", "secondary", "motorway_link", "trunk_link", "primary_link", "secondary_link"]
const MINOR_FENCE := ["track", "service", "path"]
const CURB := ["residential", "living_street"]


class Sample:
	var p: Vector3
	var t: Vector3 ## horizontal unit tangent
	var r: Vector3 ## horizontal unit vector to the driver's right
	var s: float
	var ci: float
	var half: float
	var surface: String
	var road_class: String
	var bridge: bool
	var tunnel: bool
	var curv: float
	var grade: float
	var barrier_l: String
	var barrier_r: String


class Located:
	var i: int
	var f: float
	var lateral: float
	var y: float
	var sample: Sample


var track: Dictionary
var samples: Array[Sample] = []
var closed: bool
var length: float
var seed: int
var kx: float
var ky: float
var lat0: float
var lon0: float
var _grid := {}


func _init(t: Dictionary) -> void:
	track = t
	closed = t.mode == "circuit"
	seed = int(t.decor.seed)
	var cl: Array = t.centerline
	lat0 = cl[0][0]
	lon0 = cl[0][1]
	var k := Geo.projection(lat0)
	kx = k.x
	ky = k.y
	var pts: Array[Vector3] = []
	for c in cl:
		pts.append(Vector3((c[1] - lon0) * kx, c[2], -(c[0] - lat0) * ky))
	var N := pts.size()

	# Dense centripetal Catmull-Rom polyline, then resample by arc length.
	var segs := N if closed else N - 1
	var SUB := 10
	var poly: Array[Vector3] = []
	var pci: PackedFloat64Array = []
	for i in segs:
		var p1 := pts[i]
		var p2 := pts[(i + 1) % N]
		var p0: Vector3
		var p3: Vector3
		if closed:
			p0 = pts[(i - 1 + N) % N]
			p3 = pts[(i + 2) % N]
		else:
			p0 = pts[i - 1] if i > 0 else pts[0] * 2.0 - pts[1]
			p3 = pts[i + 2] if i + 2 < N else pts[N - 1] * 2.0 - pts[N - 2]
		var dt0 := pow(p0.distance_squared_to(p1), 0.25)
		var dt1 := pow(p1.distance_squared_to(p2), 0.25)
		var dt2 := pow(p2.distance_squared_to(p3), 0.25)
		if dt1 < 1e-4: dt1 = 1.0
		if dt0 < 1e-4: dt0 = dt1
		if dt2 < 1e-4: dt2 = dt1
		var t1 := ((p1 - p0) / dt0 - (p2 - p0) / (dt0 + dt1) + (p2 - p1) / dt1) * dt1
		var t2 := ((p2 - p1) / dt1 - (p3 - p1) / (dt1 + dt2) + (p3 - p2) / dt2) * dt1
		var c0 := p1
		var c1 := t1
		var c2 := -3.0 * p1 + 3.0 * p2 - 2.0 * t1 - t2
		var c3 := 2.0 * p1 - 2.0 * p2 + t1 + t2
		for j in SUB:
			var u := float(j) / SUB
			poly.append(c0 + c1 * u + c2 * u * u + c3 * u * u * u)
			pci.append(i + u)
	if closed:
		poly.append(pts[0])
		pci.append(N)
	else:
		poly.append(pts[N - 1])
		pci.append(N - 1)
	var cum: PackedFloat64Array = [0.0]
	for i in range(1, poly.size()):
		cum.append(cum[i - 1] + poly[i].distance_to(poly[i - 1]))
	var total := cum[cum.size() - 1]
	var count := maxi(8, roundi(total / SAMPLE_STEP))
	var nsamp := count if closed else count + 1

	var seg_table := _segment_table(t.segments, N)
	var structs: Array = t.structures
	var j := 0
	for kk in nsamp:
		var target := total * kk / count
		while j < poly.size() - 2 and cum[j + 1] < target:
			j += 1
		var span := cum[j + 1] - cum[j]
		var f := 0.0 if span <= 0.0 else clampf((target - cum[j]) / span, 0.0, 1.0)
		var sm := Sample.new()
		sm.p = poly[j].lerp(poly[j + 1], f)
		sm.ci = lerpf(pci[j], pci[j + 1], f)
		var near := roundi(sm.ci) % N
		var seg: Dictionary = seg_table[near]
		sm.half = float(seg.width) / 2.0
		sm.surface = seg.surface
		sm.road_class = seg.get("roadClass", "unclassified")
		for st in structs:
			if near >= st.from and near <= st.to:
				sm.bridge = st.type == "bridge"
				sm.tunnel = st.type == "tunnel"
				break
		samples.append(sm)

	var M := samples.size()
	var s := 0.0
	for kk in M:
		var a := samples[wrapk(kk - 1)].p
		var b := samples[wrapk(kk + 1)].p
		var sm := samples[kk]
		var from := a if (closed or kk > 0) else sm.p
		var to := b if (closed or kk < M - 1) else sm.p
		sm.t = Vector3(to.x - from.x, 0, to.z - from.z).normalized()
		sm.r = Vector3(-sm.t.z, 0, sm.t.x)
		var horiz := Vector2(to.x - from.x, to.z - from.z).length()
		if horiz == 0.0: horiz = 1.0
		sm.grade = (to.y - from.y) / horiz
		if kk > 0:
			s += samples[kk - 1].p.distance_to(sm.p)
		sm.s = s
	length = s + samples[M - 1].p.distance_to(samples[0].p) if closed else s
	var raw: PackedFloat64Array = []
	raw.resize(M)
	for kk in M:
		var a := samples[wrapk(kk - 2)]
		var b := samples[wrapk(kk + 2)]
		var dh := wrapf(atan2(b.t.x, b.t.z) - atan2(a.t.x, a.t.z), -PI, PI)
		raw[kk] = -dh / (4.0 * SAMPLE_STEP)
	for kk in M:
		var acc := 0.0
		for d in range(-4, 5):
			acc += raw[wrapk(kk + d)]
		samples[kk].curv = acc / 9.0

	_assign_barriers()
	for kk in M:
		var key := _cell_key(samples[kk].p.x, samples[kk].p.z)
		if not _grid.has(key):
			_grid[key] = PackedInt32Array()
		var arr: PackedInt32Array = _grid[key]
		arr.append(kk)
		_grid[key] = arr


func to_xz(lat: float, lon: float) -> Vector2:
	return Vector2((lon - lon0) * kx, -(lat - lat0) * ky)


func wrapk(k: int) -> int:
	var M := samples.size()
	if closed:
		return ((k % M) + M) % M
	return clampi(k, 0, M - 1)


func sample_for_center_index(ci: float) -> int:
	var best := 0
	var bd := INF
	for k in samples.size():
		var d := absf(samples[k].ci - ci)
		if d < bd:
			bd = d
			best = k
	return best


func wall_offset(sm: Sample) -> float:
	return sm.half + SHOULDER


func _assign_barriers() -> void:
	var S := samples
	var M := S.size()
	var tight := PackedInt32Array()
	tight.resize(M)
	for k in M:
		tight[k] = int(signf(S[k].curv)) if absf(S[k].curv) > 1.0 / 70.0 else 0
	for k in M:
		var sm := S[k]
		var style := "fence"
		if sm.bridge: style = "guardrail"
		elif sm.tunnel: style = "none"
		elif sm.road_class in MAJOR: style = "guardrail"
		elif sm.road_class in CURB: style = "curb"
		sm.barrier_l = style
		sm.barrier_r = style
		if style == "fence" and not (sm.road_class in MINOR_FENCE):
			for d in range(-12, 13):
				var tt := tight[wrapk(k + d)]
				if tt > 0: sm.barrier_l = "guardrail"
				if tt < 0: sm.barrier_r = "guardrail"
	for o in track.decor.overrides:
		if o.type != "barrier":
			continue
		for sm in S:
			if sm.ci < o.from - 0.5 or sm.ci > o.to + 0.5:
				continue
			var side: String = o.get("side", "both")
			if side != "right": sm.barrier_l = o.style
			if side != "left": sm.barrier_r = o.style


## Find where a world position sits on the track, searching near `hint`.
func locate(x: float, z: float, hint: int, window: int = 40) -> Located:
	var M := samples.size()
	var best := hint
	var bd := INF
	var lo := hint - window if closed else maxi(0, hint - window)
	var hi := hint + window if closed else mini(M - 1, hint + window)
	for k in range(lo, hi + 1):
		var w := wrapk(k)
		var p := samples[w].p
		var d := (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z)
		if d < bd:
			bd = d
			best = w
	return _refine(best, x, z)


func locate_global(x: float, z: float) -> Located:
	var best := 0
	var bd := INF
	for k in samples.size():
		var p := samples[k].p
		var d := (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z)
		if d < bd:
			bd = d
			best = k
	return _refine(best, x, z)


func _refine(k: int, x: float, z: float) -> Located:
	var S := samples
	var sm := S[k]
	var dx := x - sm.p.x
	var dz := z - sm.p.z
	var along := dx * sm.t.x + dz * sm.t.z
	var i := k
	var f := 0.0
	if along >= 0.0:
		var nxt := S[wrapk(k + 1)]
		var seg_len := Vector2(nxt.p.x - sm.p.x, nxt.p.z - sm.p.z).length()
		if seg_len == 0.0: seg_len = 1.0
		f = minf(1.0, along / seg_len)
		if not closed and k == S.size() - 1: f = 0.0
	else:
		i = wrapk(k - 1)
		var prv := S[i]
		var seg_len := Vector2(sm.p.x - prv.p.x, sm.p.z - prv.p.z).length()
		if seg_len == 0.0: seg_len = 1.0
		f = maxf(0.0, 1.0 + along / seg_len)
		if not closed and k == 0:
			i = 0
			f = 0.0
	var a := S[i]
	var b := S[wrapk(i + 1)]
	var L := Located.new()
	L.i = i
	L.f = f
	L.y = a.p.y + (b.p.y - a.p.y) * f
	L.lateral = dx * sm.r.x + dz * sm.r.z
	L.sample = sm
	return L


func _cell_key(x: float, z: float) -> int:
	return int(floor(x / CELL)) * 100003 + int(floor(z / CELL))


## Distance from (x,z) to the nearest road edge (negative = on the road). Returns Vector2(d, k).
func distance_to_road(x: float, z: float) -> Vector2:
	var cx := int(floor(x / CELL))
	var cz := int(floor(z / CELL))
	var best := INF
	var bk := -1
	for i in range(-2, 3):
		for j in range(-2, 3):
			var key := (cx + i) * 100003 + (cz + j)
			if not _grid.has(key):
				continue
			for k in _grid[key]:
				var sm := samples[k]
				var d := Vector2(sm.p.x - x, sm.p.z - z).length() - sm.half
				if d < best:
					best = d
					bk = k
	return Vector2(best, bk)


## Ground height beside the road: seeded slopes, same formula as path.ts.
func terrain_y(k: int, side: int, off: float) -> float:
	var sm := samples[k]
	var beyond := maxf(0.0, off - sm.half - SHOULDER)
	var sl := 0.32 * Geo.noise1(seed + (11 if side > 0 else 29), sm.s / 160.0) \
		+ 0.12 * Geo.noise1(seed + (7 if side > 0 else 3), sm.s / 45.0)
	var bias := 0.18 * side * Geo.noise1(seed + 101, sm.s / 400.0)
	var y := sm.p.y - 0.12 + (sl + bias) * beyond \
		+ 0.8 * Geo.noise1(seed + 5, sm.s / 13.0 + side * 31) * minf(1.0, beyond / 10.0)
	if sm.bridge:
		y = sm.p.y - 9.0 + 0.15 * beyond
	if beyond > 0.0 and beyond < 3.0:
		y -= 0.35 * sin(beyond / 3.0 * PI)
	return y


func ground_at(x: float, z: float) -> float:
	var r := distance_to_road(x, z)
	var k := int(r.y)
	if k < 0:
		return 0.0
	var sm := samples[k]
	var lat := (x - sm.p.x) * sm.r.x + (z - sm.p.z) * sm.r.z
	return terrain_y(k, -1 if lat < 0 else 1, absf(lat))


static func _segment_table(segments: Array, n: int) -> Array:
	var def := {"surface": "asphalt", "width": 10.0, "roadClass": "unclassified"}
	var table := []
	table.resize(n)
	table.fill(def)
	for s in segments:
		for k in range(maxi(0, int(s.from)), mini(n - 1, int(s.to)) + 1):
			table[k] = s
	return table
