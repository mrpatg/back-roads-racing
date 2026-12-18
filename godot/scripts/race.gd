## Race timing: checkpoints, laps, best times. Port of src/game/race.ts.
extends RefCounted

const BEST_FILE := "user://best_times.cfg"

var phase := "countdown" # countdown | racing | finished
var countdown := 3.0
var time := 0.0
var lap := 1
var laps := 1
var lap_start := 0.0
var lap_times: Array[float] = []
var progress := 0
var targets: Array[int] = []
var next_target := 0
var last_checkpoint_sample := 0
var prev_idx := 0
var wrong_way := 0.0
var best := -1.0
var best_lap := -1.0
var M := 0
var closed := false
var start_sample := 0
var key := ""


func _init(track: Dictionary, builder, spawn_idx: int) -> void:
	M = builder.path.samples.size()
	closed = builder.path.closed
	start_sample = builder.start_sample
	laps = int(track.get("laps", 3)) if closed else 1
	var fin_rel := _rel(builder.finish_sample)
	var cps: Array[int] = []
	for c in builder.checkpoint_samples:
		var r := _rel(c)
		if r > 0 and (closed or r < fin_rel):
			cps.append(r)
	cps.sort()
	for l in laps:
		for c in cps:
			targets.append(c + l * M)
		targets.append((l + 1) * M if closed else fin_rel)
	prev_idx = spawn_idx
	var p0 := _rel(spawn_idx)
	if closed and p0 > M / 2:
		p0 -= M
	progress = p0
	last_checkpoint_sample = start_sample
	key = "%s_%d" % [track.id, hash(JSON.stringify(track.centerline))]
	var cfg := ConfigFile.new()
	if cfg.load(BEST_FILE) == OK:
		best = cfg.get_value("best", key, -1.0)
		best_lap = cfg.get_value("lap", key, -1.0)


func _rel(k: int) -> int:
	return (k - start_sample + M) % M if closed else k - start_sample


func _save() -> void:
	var cfg := ConfigFile.new()
	cfg.load(BEST_FILE)
	cfg.set_value("best", key, best)
	cfg.set_value("lap", key, best_lap)
	cfg.save(BEST_FILE)


## Returns a list of events: {type: checkpoint|lap|finish, time, lap_time, new_best}
func update(dt: float, idx: int, alignment: float) -> Array:
	var ev := []
	if phase == "countdown":
		countdown -= dt
		if countdown <= 0:
			phase = "racing"
			time = 0.0
		prev_idx = idx
		return ev
	if phase == "racing":
		time += dt
	var d := idx - prev_idx
	if closed:
		if d > M / 2: d -= M
		if d < -M / 2: d += M
	prev_idx = idx
	progress += d
	wrong_way = wrong_way + dt if (alignment < -0.3 and phase == "racing") else 0.0

	while phase == "racing" and next_target < targets.size() and progress >= targets[next_target]:
		var t := targets[next_target]
		next_target += 1
		last_checkpoint_sample = (start_sample + (t % M if closed else t)) % M
		var line_cross := (t % M == 0) if closed else next_target == targets.size()
		if not line_cross:
			ev.append({"type": "checkpoint", "time": time})
			continue
		var lap_time := time - lap_start
		lap_times.append(lap_time)
		lap_start = time
		var new_best_lap := false
		if closed and (best_lap < 0 or lap_time < best_lap):
			best_lap = lap_time
			new_best_lap = true
			_save()
		if next_target == targets.size():
			phase = "finished"
			var new_best := best < 0 or time < best
			if new_best:
				best = time
				_save()
			ev.append({"type": "finish", "time": time, "lap_time": lap_time, "new_best": new_best})
		else:
			lap += 1
			ev.append({"type": "lap", "time": time, "lap_time": lap_time, "new_best": new_best_lap})
	return ev
