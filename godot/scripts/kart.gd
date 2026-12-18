## Arcade kart physics. Straight port of src/game/kart.ts (metres, seconds).
extends RefCounted

const TrackPath := preload("res://scripts/track_path.gd")

const MAX_SPEED := 27.0
const ACCEL := 15.0
const BRAKE := 28.0
const REVERSE_MAX := 8.0
const DRAG := 0.25
const TURN_RATE := 2.1
const DRIFT_TURN_MIN := 0.7
const DRIFT_TURN_MAX := 2.6
const BOOST_SPEED := 7.0
const GRAVITY := 26.0

const SURFACE := {
	"asphalt": [1.0, 1.0, 0.0],
	"gravel": [0.9, 0.8, 0.15],
	"dirt": [0.88, 0.75, 0.2],
	"grass": [0.5, 0.7, 1.4],
} # max, grip, drag

var path: TrackPath
var pos := Vector3.ZERO
var heading := 0.0
var speed := 0.0
var vy := 0.0
var grounded := true
var slip := 0.0
var drifting := false
var drift_dir := 0.0
var drift_time := 0.0
var boost := 0.0
var idx := 0
var loc: TrackPath.Located
var wall_hit := 0.0
var off_road := false
var pitch := 0.0
var body_yaw := 0.0


func _init(p: TrackPath) -> void:
	path = p


func forward() -> Vector3:
	return Vector3(sin(heading), 0, cos(heading))


func place_at(sample_idx: int) -> void:
	var k := path.wrapk(sample_idx)
	var sm := path.samples[k]
	pos = sm.p
	heading = atan2(sm.t.x, sm.t.z)
	speed = 0.0
	slip = 0.0
	vy = 0.0
	boost = 0.0
	drifting = false
	grounded = true
	idx = k
	loc = path.locate(pos.x, pos.z, k)
	pos.y = loc.y


## inp: {steer, throttle, brake, drift}
func step(dt: float, inp: Dictionary, frozen: bool) -> void:
	var sm := loc.sample
	var surf: Array = SURFACE["grass" if off_road else sm.surface]
	var boosting := boost > 0.0
	var vmax: float = (MAX_SPEED + (BOOST_SPEED if boosting else 0.0)) * surf[0]
	var steer: float = inp.steer

	if frozen:
		speed = 0.0
	else:
		if inp.brake > 0:
			if speed > 0.5:
				speed -= BRAKE * dt
			else:
				speed = maxf(-REVERSE_MAX, speed - ACCEL * 0.6 * dt)
		elif inp.throttle > 0 or boosting:
			var a := ACCEL * 2.2 if boosting else ACCEL
			if speed < vmax:
				speed += a * pow(1.0 - maxf(0.0, speed) / vmax, 0.6) * dt + 0.5 * dt
			else:
				speed -= (speed - vmax) * 2.0 * dt
		else:
			speed -= signf(speed) * minf(absf(speed), 6.0 * dt)
		speed -= speed * (DRAG + surf[2]) * dt * 0.3
		if grounded:
			speed -= 9.8 * 0.55 * sm.grade * dt

	# Drift: hold drift while steering at speed; release for a mini-boost.
	var sp := absf(speed)
	if not drifting and inp.drift and absf(steer) > 0.3 and speed > 9.0 and grounded:
		drifting = true
		drift_dir = signf(steer)
		drift_time = 0.0
		vy = 3.2
		grounded = false
	if drifting and (not inp.drift or speed < 6.0):
		if drift_time > 0.9:
			boost = 1.3 if drift_time > 2.0 else 0.7
		drifting = false

	var turn: float
	var speed_factor := minf(1.0, sp / 7.0) * (1.0 - 0.3 * minf(1.0, sp / MAX_SPEED))
	if drifting:
		drift_time += dt
		var d := drift_dir
		var amt := (steer * d + 1.0) / 2.0
		turn = d * (DRIFT_TURN_MIN + (DRIFT_TURN_MAX - DRIFT_TURN_MIN) * amt) * surf[1]
		slip += (-d * sp * 0.22 - slip) * minf(1.0, dt * 4.0)
	else:
		turn = steer * TURN_RATE * speed_factor * (0.6 + 0.4 * surf[1])
		slip += (0.0 - slip) * minf(1.0, dt * 6.0)
	if speed < 0:
		turn = -turn
	if grounded or drifting:
		heading -= turn * dt
	var want_yaw := -drift_dir * 0.45 if drifting else -steer * 0.08
	body_yaw += (want_yaw - body_yaw) * minf(1.0, dt * 8.0)
	if boost > 0:
		boost -= dt

	var fx := sin(heading)
	var fz := cos(heading)
	pos.x += (fx * speed - fz * slip) * dt
	pos.z += (fz * speed + fx * slip) * dt

	# Track constraint
	loc = path.locate(pos.x, pos.z, idx)
	idx = loc.i
	var s := loc.sample
	var wall := path.wall_offset(s) - 0.85
	off_road = absf(loc.lateral) > s.half + 0.3
	wall_hit = maxf(0.0, wall_hit - dt)
	if absf(loc.lateral) > wall:
		var side := signf(loc.lateral)
		var push := absf(loc.lateral) - wall
		pos.x -= s.r.x * side * push
		pos.z -= s.r.z * side * push
		var into := (fx * s.r.x + fz * s.r.z) * side * (signf(speed) if speed != 0.0 else 1.0)
		if into > 0:
			var th := atan2(s.t.x, s.t.z) + (PI if speed < 0 else 0.0)
			var d := wrapf(th - heading, -PI, PI)
			heading += d * minf(1.0, 0.6 + into)
			speed *= 1.0 - minf(0.75, into * 0.9)
			if into > 0.25:
				wall_hit = 0.3
			slip *= 0.3
			if drifting and into > 0.4:
				drifting = false

	# Vertical: follow ground, fly off crests.
	var ground := loc.y
	if grounded:
		pos.y = ground
		vy = speed * s.grade
		var dir := 1 if speed >= 0 else -1
		var ahead := path.samples[path.wrapk(idx + dir * 3)]
		var kv := (s.grade - ahead.grade) * dir / 6.0
		if sp > 12.0 and sp * sp * kv > GRAVITY:
			grounded = false
	else:
		vy -= GRAVITY * dt
		pos.y += vy * dt
		if pos.y <= ground:
			pos.y = ground
			grounded = true
			vy = 0.0
	if pos.y < ground - 0.01:
		pos.y = ground
	var target_pitch := atan(s.grade) * (1.0 if speed >= 0 else -1.0)
	pitch += (target_pitch - pitch) * minf(1.0, dt * 6.0)
