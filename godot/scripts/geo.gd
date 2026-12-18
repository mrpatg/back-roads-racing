## Geo + deterministic random helpers, ported from src/track/geo.ts so every
## player (and both engines) get the same hills and scenery for a seed.
extends RefCounted

const EARTH_R := 6371008.8
const DEG := PI / 180.0
const M32 := 0xFFFFFFFF


static func u32(x: int) -> int:
	return x & M32


## Math.imul on unsigned 32-bit values, without 64-bit overflow.
static func imul(a: int, b: int) -> int:
	a &= M32
	b &= M32
	var lo := (a & 0xFFFF) * b
	var hi := ((a >> 16) * b) & 0xFFFF
	return (lo + (hi << 16)) & M32


## Local tangent-plane projection. Returns [kx, ky].
static func projection(lat0: float) -> Vector2:
	return Vector2(EARTH_R * DEG * cos(lat0 * DEG), EARTH_R * DEG)


## Smooth 1D value noise in [-1, 1], deterministic per seed (same as noise1 in geo.ts).
static func noise1(seed: int, x: float) -> float:
	var i := int(floor(x))
	var f := x - i
	var u := f * f * (3.0 - 2.0 * f)
	return _h(seed, i) * (1.0 - u) + _h(seed, i + 1) * u


static func _h(seed: int, k: int) -> float:
	var v := imul(k + seed * 374761393, 668265263)
	v = imul(v ^ (v >> 13), 1274126177)
	return float((v ^ (v >> 16)) & M32) / 4294967296.0 * 2.0 - 1.0


## Seeded PRNG (mulberry32).
class Rng:
	var a: int

	func _init(seed: int) -> void:
		a = seed & 0xFFFFFFFF

	func next() -> float:
		a = (a + 0x6d2b79f5) & 0xFFFFFFFF
		var t := a
		t = _imul(t ^ (t >> 15), t | 1)
		t = t ^ ((t + _imul(t ^ (t >> 7), t | 61)) & 0xFFFFFFFF)
		return float((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

	static func _imul(x: int, y: int) -> int:
		x &= 0xFFFFFFFF
		y &= 0xFFFFFFFF
		var lo := (x & 0xFFFF) * y
		var hi := ((x >> 16) * y) & 0xFFFF
		return (lo + (hi << 16)) & 0xFFFFFFFF


## Ray-casting point in polygon on a flat XZ ring (PackedVector2Array).
static func point_in_ring(x: float, z: float, ring: PackedVector2Array) -> bool:
	var inside := false
	var n := ring.size()
	var j := n - 1
	for i in n:
		var a := ring[i]
		var b := ring[j]
		if (a.y > z) != (b.y > z) and x < (b.x - a.x) * (z - a.y) / (b.y - a.y) + a.x:
			inside = not inside
		j = i
	return inside


static func hash_string(s: String) -> int:
	var h := 2166136261
	for i in s.length():
		h ^= s.unicode_at(i)
		h = imul(h, 16777619)
	return h & M32


static func format_time(t: float) -> String:
	if t < 0.0:
		return "--:--.---"
	var m := int(floor(t / 60.0))
	var s := t - m * 60.0
	var ss := "%.3f" % s
	if s < 10.0:
		ss = "0" + ss
	return "%d:%s" % [m, ss]
