## One race on one track: scene, fixed-step loop, chase camera, HUD, touch.
## Port of src/game/game.ts + input.ts.
extends Node3D

signal exit_requested

const Geo := preload("res://scripts/geo.gd")
const Builder := preload("res://scripts/track_builder.gd")
const Kart := preload("res://scripts/kart.gd")
const Race := preload("res://scripts/race.gd")
const Props := preload("res://scripts/props.gd")
const MeshKit := preload("res://scripts/mesh_kit.gd")

const STEP := 1.0 / 120.0
const KART_COLOR := Color("#e8432e")

var track: Dictionary
var built: Builder
var kart: Kart
var race: Race
var acc := 0.0
var paused := false
var cam: Camera3D
var cam_pos := Vector3.ZERO
var cam_look := Vector3.ZERO
var kart_root: Node3D
var kart_body: MeshInstance3D
var wheels: Array[MeshInstance3D] = []
var shadow: MeshInstance3D
var steer_smooth := 0.0
var reset_queued := false
var auto_gas := false
var touches := {} # index -> position
var touch_state := {"left": false, "right": false, "brake": false, "drift": false}
var touch_buttons := {} # name -> Panel
var touch_root: Control
var fps_acc := Vector2.ZERO # x = time, y = frames
var render_scale := 1.0
var debug := false

# HUD
var hud: CanvasLayer
var l_time: Label
var l_lap: Label
var l_best: Label
var l_speed: Label
var l_msg: Label
var l_toast: Label
var l_debug: Label
var toast_until := 0.0
var overlay: Control
var minimap: Control


func setup(t: Dictionary) -> void:
	track = t


func _ready() -> void:
	var env := WorldEnvironment.new()
	var e := Environment.new()
	var sky := Color("#9cc7e6")
	e.background_mode = Environment.BG_COLOR
	e.background_color = sky
	e.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	e.ambient_light_color = Color("#c8d6c0")
	e.ambient_light_energy = 0.75
	e.fog_enabled = true
	e.fog_mode = Environment.FOG_MODE_DEPTH
	e.fog_light_color = sky
	e.fog_depth_begin = 120.0
	e.fog_depth_end = 520.0
	e.fog_density = 1.0
	e.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	env.environment = e
	add_child(env)
	var sun := DirectionalLight3D.new()
	sun.light_color = Color("#fff3dd")
	sun.light_energy = 1.15
	sun.shadow_enabled = false
	add_child(sun)
	sun.look_at_from_position(Vector3(0.5, 1, 0.3), Vector3.ZERO, Vector3.UP)

	built = Builder.new(track)
	add_child(built.root)
	kart = Kart.new(built.path)
	_build_kart_view()

	cam = Camera3D.new()
	cam.near = 0.3
	cam.far = 900.0
	cam.fov = 66.0
	add_child(cam)
	cam.current = true

	auto_gas = DisplayServer.is_touchscreen_available()
	if OS.has_feature("web"):
		var q = JavaScriptBridge.eval("location.search + location.hash", true)
		debug = q is String and q.contains("debug")
	var dpr := DisplayServer.screen_get_scale()
	render_scale = clampf(1.75 / maxf(1.0, dpr), 0.5, 1.0)
	get_viewport().scaling_3d_scale = render_scale

	_build_hud()
	restart()


func _build_kart_view() -> void:
	kart_root = Node3D.new()
	add_child(kart_root)
	var mat := MeshKit.vc_material()
	kart_body = MeshInstance3D.new()
	kart_body.mesh = Props.kart_body(KART_COLOR)
	kart_body.material_override = mat
	kart_root.add_child(kart_body)
	var wm := Props.wheel()
	for p in [Vector2(-0.75, 0.75), Vector2(0.75, 0.75), Vector2(-0.75, -0.75), Vector2(0.75, -0.75)]:
		var w := MeshInstance3D.new()
		w.mesh = wm
		w.material_override = mat
		w.position = Vector3(p.x, 0.32, p.y)
		kart_root.add_child(w)
		wheels.append(w)
	shadow = MeshInstance3D.new()
	var disc := CylinderMesh.new()
	disc.top_radius = 1.3
	disc.bottom_radius = 1.3
	disc.height = 0.01
	disc.radial_segments = 16
	disc.rings = 1
	shadow.mesh = disc
	var sm := StandardMaterial3D.new()
	sm.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	sm.albedo_color = Color(0, 0, 0, 0.3)
	sm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	sm.no_depth_test = false
	shadow.material_override = sm
	shadow.scale = Vector3(0.9, 1, 1.3)
	kart_root.add_child(shadow)


func restart() -> void:
	var P := built.path
	var spawn := P.wrapk(built.start_sample - 4) if P.closed else P.wrapk(built.start_sample + 2)
	kart.place_at(spawn)
	race = Race.new(track, built, kart.idx)
	paused = false
	overlay.visible = false
	_snap_camera()
	_update_best()


func _respawn() -> void:
	kart.place_at(built.path.wrapk(race.last_checkpoint_sample + 1))
	_snap_camera()
	_toast("Reset to checkpoint")


func toggle_pause() -> void:
	if race.phase == "finished":
		return
	paused = not paused
	if paused:
		_show_panel("Paused", "", [
			["Resume", func(): toggle_pause()],
			["Reset to checkpoint", func(): toggle_pause(); _respawn()],
			["Restart race", func(): restart()],
			["Back to tracks", func(): exit_requested.emit()],
		], "Keys: arrows or WASD drive · Space drift · R reset · Esc pause")
	else:
		overlay.visible = false


# ---------------------------------------------------------------- input
func _input(event: InputEvent) -> void:
	if event is InputEventScreenTouch:
		auto_gas = true
		if event.pressed:
			touches[event.index] = event.position
		else:
			touches.erase(event.index)
		_update_touch()
	elif event is InputEventScreenDrag:
		touches[event.index] = event.position
		_update_touch()
	elif event is InputEventKey and event.pressed and not event.echo:
		match event.keycode:
			KEY_ESCAPE, KEY_P:
				toggle_pause()
			KEY_ENTER:
				if race.phase == "finished":
					restart()
			KEY_R:
				reset_queued = true


func _update_touch() -> void:
	for k in touch_state:
		touch_state[k] = false
	for p in touches.values():
		for k in touch_buttons:
			var b: Control = touch_buttons[k]
			if b.get_global_rect().has_point(p):
				touch_state[k] = true
	for k in touch_buttons:
		var b: Panel = touch_buttons[k]
		b.add_theme_stylebox_override("panel", b.get_meta("on") if touch_state[k] else b.get_meta("off"))


func _read_input(dt: float) -> Dictionary:
	var kl := Input.is_key_pressed(KEY_LEFT) or Input.is_key_pressed(KEY_A)
	var kr := Input.is_key_pressed(KEY_RIGHT) or Input.is_key_pressed(KEY_D)
	var left: bool = kl or touch_state.left
	var right: bool = kr or touch_state.right
	var target := (1.0 if right else 0.0) - (1.0 if left else 0.0)
	var rate := 8.0 if target == 0.0 else 5.0
	steer_smooth += clampf(target - steer_smooth, -rate * dt, rate * dt)
	var brake: bool = Input.is_key_pressed(KEY_DOWN) or Input.is_key_pressed(KEY_S) or touch_state.brake
	var gas: bool = Input.is_key_pressed(KEY_UP) or Input.is_key_pressed(KEY_W) or (auto_gas and not brake)
	var reset := reset_queued
	reset_queued = false
	return {
		"steer": steer_smooth,
		"throttle": 1.0 if gas else 0.0,
		"brake": 1.0 if brake else 0.0,
		"drift": Input.is_key_pressed(KEY_SPACE) or Input.is_key_pressed(KEY_SHIFT) or touch_state.drift,
		"reset": reset,
	}


# ---------------------------------------------------------------- loop
func _process(delta: float) -> void:
	var dt := minf(delta, 0.1)
	_adapt_quality(dt)
	if not paused:
		acc += dt
		while acc >= STEP:
			_tick(STEP)
			acc -= STEP
	_update_view(dt)
	_update_hud()


func _tick(dt: float) -> void:
	var inp := _read_input(dt)
	if inp.reset and race.phase == "racing":
		_respawn()
	kart.step(dt, inp, race.phase == "countdown")
	var sm := kart.loc.sample
	var fwd := kart.forward()
	var align := fwd.x * sm.t.x + fwd.z * sm.t.z
	var a := align * signf(kart.speed) if absf(kart.speed) > 3.0 else 1.0
	for ev in race.update(dt, kart.idx, a):
		match ev.type:
			"checkpoint":
				_toast("Checkpoint " + Geo.format_time(ev.time))
			"lap":
				_toast("Lap " + Geo.format_time(ev.lap_time) + (" · best lap!" if ev.new_best else ""))
				_update_best()
			"finish":
				_show_finish(ev.time, ev.new_best)
	if race.phase == "finished":
		kart.speed *= 1.0 - dt * 1.5


func _adapt_quality(dt: float) -> void:
	fps_acc += Vector2(dt, 1)
	if fps_acc.x < 2.0:
		return
	var fps := fps_acc.y / fps_acc.x
	fps_acc = Vector2.ZERO
	if fps < 45.0 and render_scale > 0.5:
		render_scale = maxf(0.5, render_scale - 0.15)
		get_viewport().scaling_3d_scale = render_scale


func _is_portrait() -> bool:
	var s := get_viewport().get_visible_rect().size
	return s.x < s.y


func _snap_camera() -> void:
	var f := kart.forward()
	cam_pos = kart.pos - f * 7.0 + Vector3(0, 3, 0)
	cam_look = kart.pos + f * 5.0


func _update_view(dt: float) -> void:
	var k := kart
	kart_root.position = k.pos
	kart_root.rotation = Vector3(0, k.heading, 0)
	kart_body.rotation = Vector3(-k.pitch, k.body_yaw, 0)
	for w in wheels:
		w.rotation.x += k.speed * dt * 3.0
	shadow.position.y = k.loc.y - k.pos.y + 0.04

	var f := k.forward()
	var sp := absf(k.speed)
	var portrait := _is_portrait()
	var dist := (7.8 if portrait else 6.2) + sp * 0.06
	var want := k.pos - f * dist
	want.y = maxf(k.pos.y, k.loc.y) + (3.6 if portrait else 2.6) + sp * 0.02
	cam_pos = cam_pos.lerp(want, 1.0 - exp(-dt * 7.0))
	var cl := built.path.locate(cam_pos.x, cam_pos.z, k.idx, 20)
	cam_pos.y = maxf(cam_pos.y, cl.y + 1.2)
	var look := k.pos + f * (9.0 if portrait else 6.0)
	look.y = k.pos.y + (0.6 if portrait else 1.2)
	cam_look = cam_look.lerp(look, 1.0 - exp(-dt * 10.0))
	var shake := k.wall_hit * 0.3 if k.wall_hit > 0 else 0.0
	cam.position = cam_pos + Vector3((randf() - 0.5) * shake, (randf() - 0.5) * shake, 0)
	if cam.position.distance_squared_to(cam_look) > 0.01:
		cam.look_at(cam_look, Vector3.UP)
	var base_fov := 80.0 if portrait else 66.0
	var fov := base_fov + minf(14.0, sp * 0.25) + (6.0 if k.boost > 0 else 0.0)
	cam.fov += (fov - cam.fov) * minf(1.0, dt * 4.0)


# ---------------------------------------------------------------- HUD
func _label(parent: Control, size: int, color := Color.WHITE) -> Label:
	var l := Label.new()
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", color)
	l.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.6))
	l.add_theme_constant_override("shadow_offset_x", 2)
	l.add_theme_constant_override("shadow_offset_y", 2)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(l)
	return l


func _panel_style(alpha := 0.45, radius := 14) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.06, 0.09, 0.07, alpha)
	sb.set_corner_radius_all(radius)
	sb.content_margin_left = 16
	sb.content_margin_right = 16
	sb.content_margin_top = 10
	sb.content_margin_bottom = 10
	return sb


func _build_hud() -> void:
	hud = CanvasLayer.new()
	add_child(hud)
	var root := Control.new()
	root.set_anchors_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	hud.add_child(root)

	var box := PanelContainer.new()
	box.add_theme_stylebox_override("panel", _panel_style())
	box.position = Vector2(14, 14)
	box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(box)
	var vb := VBoxContainer.new()
	vb.add_theme_constant_override("separation", 0)
	vb.mouse_filter = Control.MOUSE_FILTER_IGNORE
	box.add_child(vb)
	_label(vb, 16, Color(1, 1, 1, 0.7)).text = "TIME"
	l_time = _label(vb, 40)
	l_lap = _label(vb, 18)
	l_best = _label(vb, 16, Color(1, 1, 1, 0.8))

	var right := VBoxContainer.new()
	right.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	right.anchor_left = 1
	right.offset_left = -194
	right.offset_right = -14
	right.offset_top = 14
	right.alignment = BoxContainer.ALIGNMENT_BEGIN
	right.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(right)
	var pause := Button.new()
	pause.text = "II"
	pause.custom_minimum_size = Vector2(64, 56)
	pause.size_flags_horizontal = Control.SIZE_SHRINK_END
	pause.add_theme_font_size_override("font_size", 24)
	pause.add_theme_stylebox_override("normal", _panel_style())
	pause.add_theme_stylebox_override("hover", _panel_style(0.6))
	pause.add_theme_stylebox_override("pressed", _panel_style(0.75))
	pause.focus_mode = Control.FOCUS_NONE
	pause.pressed.connect(toggle_pause)
	right.add_child(pause)
	minimap = Minimap.new()
	minimap.game = self
	minimap.custom_minimum_size = Vector2(180, 180)
	minimap.mouse_filter = Control.MOUSE_FILTER_IGNORE
	right.add_child(minimap)

	l_speed = _label(root, 30)
	l_speed.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	l_speed.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l_speed.anchor_left = 0.5
	l_speed.anchor_right = 0.5
	l_speed.offset_left = -120
	l_speed.offset_right = 120
	l_speed.offset_top = -64
	l_speed.offset_bottom = -20

	l_msg = _label(root, 120)
	l_msg.set_anchors_preset(Control.PRESET_FULL_RECT)
	l_msg.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l_msg.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	l_msg.add_theme_constant_override("outline_size", 12)
	l_msg.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.5))

	l_toast = _label(root, 26)
	l_toast.set_anchors_preset(Control.PRESET_CENTER_TOP)
	l_toast.anchor_left = 0.5
	l_toast.anchor_right = 0.5
	l_toast.anchor_top = 0.22
	l_toast.anchor_bottom = 0.22
	l_toast.offset_left = -300
	l_toast.offset_right = 300
	l_toast.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER

	var attrib := _label(root, 14, Color(1, 1, 1, 0.85))
	attrib.text = "© OpenStreetMap contributors"
	attrib.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
	attrib.anchor_top = 1
	attrib.anchor_bottom = 1
	attrib.offset_left = 10
	attrib.offset_top = -26
	attrib.offset_bottom = -6

	l_debug = _label(root, 16, Color(1, 1, 0.6))
	l_debug.position = Vector2(14, 200)
	l_debug.visible = debug

	# Touch controls: steer on the left, brake + drift on the right.
	touch_root = Control.new()
	touch_root.set_anchors_preset(Control.PRESET_FULL_RECT)
	touch_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	touch_root.visible = false
	root.add_child(touch_root)
	_touch_button("left", "<", Vector2(0, 1), Vector2(18, -50 - 112), Vector2(112, 112))
	_touch_button("right", ">", Vector2(0, 1), Vector2(18 + 112 + 18, -50 - 112), Vector2(112, 112))
	_touch_button("drift", "DRIFT", Vector2(1, 1), Vector2(-18 - 124, -50 - 124), Vector2(124, 124))
	_touch_button("brake", "BRAKE", Vector2(1, 1), Vector2(-18 - 124 - 18 - 92, -50 - 92), Vector2(92, 92))

	overlay = Control.new()
	overlay.set_anchors_preset(Control.PRESET_FULL_RECT)
	overlay.visible = false
	root.add_child(overlay)


func _touch_button(key: String, text: String, anchor: Vector2, off: Vector2, size: Vector2) -> void:
	var p := Panel.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0, 0, 0, 0.28)
	sb.border_color = Color(1, 1, 1, 0.7)
	sb.set_border_width_all(3)
	sb.anti_aliasing = true
	sb.set_corner_radius_all(int(size.y / 2))
	p.add_theme_stylebox_override("panel", sb)
	var on: StyleBoxFlat = sb.duplicate()
	on.bg_color = Color(0.91, 0.26, 0.18, 0.65)
	on.border_color = Color.WHITE
	p.set_meta("off", sb)
	p.set_meta("on", on)
	p.anchor_left = anchor.x
	p.anchor_right = anchor.x
	p.anchor_top = anchor.y
	p.anchor_bottom = anchor.y
	p.offset_left = off.x
	p.offset_top = off.y
	p.offset_right = off.x + size.x
	p.offset_bottom = off.y + size.y
	p.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if text == "<" or text == ">":
		var d := 1.0 if text == ">" else -1.0
		var tri := Polygon2D.new()
		var c := size / 2
		tri.polygon = PackedVector2Array([c + Vector2(26 * d, 0), c + Vector2(-16 * d, -28), c + Vector2(-16 * d, 28)])
		tri.color = Color(1, 1, 1, 0.95)
		p.add_child(tri)
	else:
		var l := _label(p, 20 if size.x < 100 else 24)
		l.text = text
		l.set_anchors_preset(Control.PRESET_FULL_RECT)
		l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		l.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	touch_root.add_child(p)
	touch_buttons[key] = p


func _update_hud() -> void:
	var r := race
	l_time.text = Geo.format_time(0.0 if r.phase == "countdown" else r.time)
	if built.path.closed:
		l_lap.text = "Lap %d/%d" % [mini(r.lap, r.laps), r.laps]
	else:
		l_lap.text = "%d%% · sprint" % roundi(kart.loc.sample.s / built.path.length * 100.0)
	l_speed.text = "%d km/h" % roundi(absf(kart.speed) * 3.6)
	if r.phase == "countdown":
		l_msg.text = str(ceili(r.countdown)) if r.countdown > 0 else ""
		l_msg.add_theme_color_override("font_color", Color.WHITE)
	elif r.phase == "racing" and r.time < 0.8:
		l_msg.text = "GO!"
		l_msg.add_theme_color_override("font_color", Color("#7be07b"))
	elif r.wrong_way > 1.2:
		l_msg.text = "WRONG WAY"
		l_msg.add_theme_color_override("font_color", Color("#ff6a4a"))
	else:
		l_msg.text = ""
	if toast_until > 0 and Time.get_ticks_msec() / 1000.0 > toast_until:
		l_toast.text = ""
		toast_until = 0
	if touch_root.visible != auto_gas:
		touch_root.visible = auto_gas
		l_speed.offset_top = -240 if auto_gas else -64
		l_speed.offset_bottom = -196 if auto_gas else -20
	minimap.queue_redraw()
	if debug and Engine.get_process_frames() % 30 == 0:
		var draws := RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME)
		var prims := RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_PRIMITIVES_IN_FRAME)
		l_debug.text = "%d fps · %d draws · %dk tris · 3D scale %.2f" % [Engine.get_frames_per_second(), draws, prims / 1000, render_scale]


func _update_best() -> void:
	var r := race
	if built.path.closed:
		l_best.text = "Best %s · lap %s" % [Geo.format_time(r.best), Geo.format_time(r.best_lap)]
	else:
		l_best.text = "Best " + Geo.format_time(r.best)


func _toast(text: String) -> void:
	l_toast.text = text
	toast_until = Time.get_ticks_msec() / 1000.0 + 1.8


func _show_finish(time: float, new_best: bool) -> void:
	var r := race
	var sub := "Best " + Geo.format_time(r.best)
	if built.path.closed:
		for i in r.lap_times.size():
			sub += "\nLap %d  %s" % [i + 1, Geo.format_time(r.lap_times[i])]
	_show_panel("New best!" if new_best else "Finished", Geo.format_time(time) + "\n" + sub, [
		["Race again", func(): restart()],
		["Back to tracks", func(): exit_requested.emit()],
	], "")
	_update_best()


func _show_panel(title: String, body: String, buttons: Array, hint: String) -> void:
	for c in overlay.get_children():
		c.queue_free()
	var dim := ColorRect.new()
	dim.color = Color(0, 0, 0, 0.45)
	dim.set_anchors_preset(Control.PRESET_FULL_RECT)
	overlay.add_child(dim)
	var center := CenterContainer.new()
	center.set_anchors_preset(Control.PRESET_FULL_RECT)
	overlay.add_child(center)
	var pc := PanelContainer.new()
	var sb := _panel_style(0.92, 18)
	sb.bg_color = Color("#1d2b1f")
	sb.content_margin_left = 28
	sb.content_margin_right = 28
	sb.content_margin_top = 22
	sb.content_margin_bottom = 22
	pc.add_theme_stylebox_override("panel", sb)
	center.add_child(pc)
	var vb := VBoxContainer.new()
	vb.add_theme_constant_override("separation", 12)
	vb.custom_minimum_size = Vector2(360, 0)
	pc.add_child(vb)
	var t := _label(vb, 36)
	t.text = title
	t.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	if body != "":
		var b := _label(vb, 24)
		b.text = body
		b.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	var first := true
	for spec in buttons:
		var btn := Button.new()
		btn.text = spec[0]
		btn.custom_minimum_size = Vector2(0, 56)
		btn.add_theme_font_size_override("font_size", 22)
		var bs := StyleBoxFlat.new()
		bs.bg_color = Color("#e8432e") if first else Color(1, 1, 1, 0.12)
		bs.set_corner_radius_all(10)
		btn.add_theme_stylebox_override("normal", bs)
		var hs := bs.duplicate()
		hs.bg_color = bs.bg_color.lightened(0.15)
		btn.add_theme_stylebox_override("hover", hs)
		btn.add_theme_stylebox_override("pressed", hs)
		btn.add_theme_stylebox_override("focus", StyleBoxEmpty.new())
		btn.pressed.connect(spec[1])
		vb.add_child(btn)
		first = false
	if hint != "":
		var h := _label(vb, 15, Color(1, 1, 1, 0.7))
		h.text = hint
		h.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		h.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	overlay.visible = true


class Minimap extends Control:
	var game
	var _pts := PackedVector2Array()
	var _xf := Vector3.ZERO # scale, ox, oz

	func _ensure() -> void:
		if not _pts.is_empty():
			return
		var S: Array = game.built.path.samples
		var b: AABB = game.built.bounds
		var W := custom_minimum_size.x
		var pad := 12.0
		var span := maxf(b.size.x, b.size.z)
		if span <= 0.0: span = 1.0
		var s := (W - pad * 2.0) / span
		_xf = Vector3(s, pad + (W - pad * 2.0 - b.size.x * s) / 2.0 - b.position.x * s, pad + (W - pad * 2.0 - b.size.z * s) / 2.0 - b.position.z * s)
		for sm in S:
			_pts.append(Vector2(sm.p.x * s + _xf.y, sm.p.z * s + _xf.z))
		if game.built.path.closed:
			_pts.append(_pts[0])

	func _draw() -> void:
		if game == null or game.kart == null:
			return
		_ensure()
		draw_rect(Rect2(Vector2.ZERO, custom_minimum_size), Color(0.06, 0.09, 0.07, 0.35))
		draw_polyline(_pts, Color(0, 0, 0, 0.55), 8.0, true)
		draw_polyline(_pts, Color("#f4f1e8"), 4.0, true)
		var S: Array = game.built.path.samples
		var st: Vector2 = _pts[game.built.start_sample]
		draw_rect(Rect2(st - Vector2(4, 4), Vector2(8, 8)), Color("#2d7a3e"))
		if not game.built.path.closed:
			var fi: Vector2 = _pts[game.built.finish_sample]
			draw_rect(Rect2(fi - Vector2(4, 4), Vector2(8, 8)), Color("#d6332a"))
		var p: Vector3 = game.kart.pos
		var c := Vector2(p.x * _xf.x + _xf.y, p.z * _xf.x + _xf.z)
		var h: float = game.kart.heading
		var tri := PackedVector2Array([Vector2(0, 9), Vector2(6, -5), Vector2(-6, -5)])
		var xf := Transform2D(-h, c)
		var pts := xf * tri
		draw_colored_polygon(pts, Color("#e8432e"))
		pts.append(pts[0])
		draw_polyline(pts, Color.WHITE, 2.0, true)
