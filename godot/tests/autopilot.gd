## Headless check: build every track and let an autopilot drive it to the finish.
## Run: godot --headless -s res://tests/autopilot.gd
extends SceneTree

const Builder := preload("res://scripts/track_builder.gd")
const Kart := preload("res://scripts/kart.gd")
const Race := preload("res://scripts/race.gd")
const Geo := preload("res://scripts/geo.gd")


func _init() -> void:
	var failed := 0
	for f in DirAccess.get_files_at("res://tracks"):
		if not f.ends_with(".json"):
			continue
		var t: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://tracks/" + f))
		var t0 := Time.get_ticks_msec()
		var b := Builder.new(t)
		var build_ms := Time.get_ticks_msec() - t0
		var nodes := b.root.get_child_count()
		var P := b.path
		var kart := Kart.new(P)
		var spawn := P.wrapk(b.start_sample - 4) if P.closed else P.wrapk(b.start_sample + 2)
		kart.place_at(spawn)
		var race := Race.new(t, b, kart.idx)
		race.best = -1.0
		var dt := 1.0 / 120.0
		var sim := 0.0
		var steer := 0.0
		var drifts := 0
		var boosts := 0
		while race.phase != "finished" and sim < 900.0:
			var ahead := P.samples[P.wrapk(kart.idx + 7)]
			var to := ahead.p - kart.pos
			var diff := wrapf(atan2(to.x, to.z) - kart.heading, -PI, PI)
			var target := clampf(-diff * 2.5, -1.0, 1.0)
			steer += clampf(target - steer, -5.0 * dt, 5.0 * dt)
			var curv := 0.0
			for j in range(4, 30, 3):
				curv = maxf(curv, absf(P.samples[P.wrapk(kart.idx + j)].curv))
			var vmax := sqrt(9.0 / maxf(curv, 1e-4))
			var drift := curv > 1.0 / 35.0 and kart.speed > 12.0
			var inp := {"steer": steer, "throttle": 1.0 if kart.speed < vmax else 0.0, "brake": 1.0 if kart.speed > vmax + 4.0 else 0.0, "drift": drift and absf(steer) > 0.3}
			var was := kart.drifting
			kart.step(dt, inp, race.phase == "countdown")
			if kart.drifting and not was: drifts += 1
			if kart.boost > 0 and not kart.drifting and was: boosts += 1
			var sm := kart.loc.sample
			var align := kart.forward().x * sm.t.x + kart.forward().z * sm.t.z
			race.update(dt, kart.idx, align * signf(kart.speed) if absf(kart.speed) > 3 else 1.0)
			sim += dt
		var ok := race.phase == "finished"
		if not ok: failed += 1
		print("%s %s: %d samples, %.0f m, built in %d ms (%d nodes), time %s, drifts %d, boosts %d" % [
			"PASS" if ok else "FAIL", t.id, P.samples.size(), P.length, build_ms, nodes,
			Geo.format_time(race.time), drifts, boosts])
		b.root.free()
	quit(1 if failed else 0)
