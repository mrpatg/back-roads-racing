## Track menu + routing between menu and race. Tracks come from res://tracks
## (copied from the repo's /tracks by sync_tracks.sh, same files as the web build).
extends Node

const Geo := preload("res://scripts/geo.gd")
const Game := preload("res://scripts/game.gd")

var tracks: Array[Dictionary] = []
var menu: CanvasLayer
var game: Node


func _ready() -> void:
	get_tree().root.size_changed.connect(_fit_ui)
	_fit_ui()
	_load_tracks()
	var auto := ""
	if OS.has_feature("web"):
		var h = JavaScriptBridge.eval("location.hash", true)
		if h is String and h.begins_with("#/race/"):
			auto = h.substr(7).split("?")[0]
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--track="):
			auto = a.substr(8)
	var found := tracks.filter(func(t): return t.id == auto)
	if not found.is_empty():
		start_race(found[0])
	else:
		show_menu()


## Keep UI a sensible size in both phone orientations.
func _fit_ui() -> void:
	var s := get_tree().root.size
	get_tree().root.content_scale_size = Vector2i(560, 900) if s.x < s.y else Vector2i(960, 600)


func _load_tracks() -> void:
	for f in DirAccess.get_files_at("res://tracks"):
		if not f.ends_with(".json"):
			continue
		var txt := FileAccess.get_file_as_string("res://tracks/" + f)
		var d = JSON.parse_string(txt)
		if d is Dictionary and d.get("format") == "back-roads-track":
			tracks.append(d)
	tracks.sort_custom(func(a, b): return a.name < b.name)


func _length_km(t: Dictionary) -> float:
	var c: Array = t.centerline
	var d := 0.0
	var k := Geo.projection(c[0][0])
	for i in range(1, c.size()):
		d += Vector2((c[i][1] - c[i - 1][1]) * k.x, (c[i][0] - c[i - 1][0]) * k.y).length()
	if t.mode == "circuit":
		d += Vector2((c[0][1] - c[-1][1]) * k.x, (c[0][0] - c[-1][0]) * k.y).length()
	return d / 1000.0


func _best_of(t: Dictionary) -> float:
	var cfg := ConfigFile.new()
	if cfg.load("user://best_times.cfg") != OK:
		return -1.0
	return cfg.get_value("best", "%s_%d" % [t.id, hash(JSON.stringify(t.centerline))], -1.0)


func show_menu() -> void:
	if game:
		game.queue_free()
		game = null
	if OS.has_feature("web"):
		JavaScriptBridge.eval("history.replaceState(null, '', '#/')")
	menu = CanvasLayer.new()
	add_child(menu)
	var bg := ColorRect.new()
	bg.color = Color("#1d2b1f")
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	menu.add_child(bg)
	var scroll := ScrollContainer.new()
	scroll.set_anchors_preset(Control.PRESET_FULL_RECT)
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	menu.add_child(scroll)
	var center := CenterContainer.new()
	center.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	center.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.add_child(center)
	var vb := VBoxContainer.new()
	vb.custom_minimum_size = Vector2(560, 0)
	vb.add_theme_constant_override("separation", 14)
	center.add_child(vb)
	_lbl(vb, "", 20)
	_lbl(vb, "Back Roads Racing", 52, Color("#ffd75e"))
	_lbl(vb, "Real roads. Tiny karts. Beat your friends' times.", 20, Color(1, 1, 1, 0.8))
	_lbl(vb, "Godot 4 engine build · compare with the Three.js version at the site root", 15, Color(0.6, 0.85, 1.0, 0.9))
	_lbl(vb, "Tracks", 28)
	for t in tracks:
		var climb := 0.0
		var lo := INF
		var hi := -INF
		for p in t.centerline:
			lo = minf(lo, p[2])
			hi = maxf(hi, p[2])
		climb = hi - lo
		var mode := "Circuit · %d laps" % int(t.get("laps", 3)) if t.mode == "circuit" else "Sprint"
		var b := Button.new()
		b.text = "%s\n%s · %.1f km · %d m relief\nBest %s" % [t.name, mode, _length_km(t), roundi(climb), Geo.format_time(_best_of(t))]
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.custom_minimum_size = Vector2(0, 110)
		b.add_theme_font_size_override("font_size", 22)
		var sb := StyleBoxFlat.new()
		sb.bg_color = Color(1, 1, 1, 0.08)
		sb.set_corner_radius_all(14)
		sb.content_margin_left = 22
		sb.content_margin_right = 22
		b.add_theme_stylebox_override("normal", sb)
		var hs: StyleBoxFlat = sb.duplicate()
		hs.bg_color = Color(1, 1, 1, 0.16)
		b.add_theme_stylebox_override("hover", hs)
		b.add_theme_stylebox_override("pressed", hs)
		b.add_theme_stylebox_override("focus", StyleBoxEmpty.new())
		b.pressed.connect(start_race.bind(t))
		vb.add_child(b)
	_lbl(vb, "Keys: arrows or WASD drive · Space drift · R reset · Esc pause\nPhone: the kart drives itself. Steer with the arrow pads, hold DRIFT through a corner and let go for a boost.", 15, Color(1, 1, 1, 0.65))
	_lbl(vb, "Map data © OpenStreetMap contributors · Elevation: AWS Terrain Tiles", 15, Color(1, 1, 1, 0.65))


func _lbl(parent: Control, text: String, size: int, color := Color.WHITE) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", color)
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	parent.add_child(l)
	return l


func start_race(t: Dictionary) -> void:
	if menu:
		menu.queue_free()
		menu = null
	if OS.has_feature("web"):
		JavaScriptBridge.eval("history.replaceState(null, '', '#/race/%s' + (location.hash.indexOf('debug') >= 0 ? '?debug' : ''))" % t.id)
	game = Game.new()
	game.setup(t)
	game.exit_requested.connect(show_menu)
	add_child(game)
