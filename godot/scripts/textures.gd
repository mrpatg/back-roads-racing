## Procedural road / checker textures (port of src/track/textures.ts).
extends RefCounted

const Geo := preload("res://scripts/geo.gd")


static func _fill(img: Image, x: int, y: int, w: int, h: int, c: Color) -> void:
	img.fill_rect(Rect2i(x, y, w, h), c)


static func _blend(img: Image, x0: int, w: int, c: Color) -> void:
	for y in img.get_height():
		for x in range(x0, x0 + w):
			img.set_pixel(x, y, img.get_pixel(x, y).blend(c))


static func _speckle(img: Image, n: int, cols: Array, seed: int) -> void:
	var R := Geo.Rng.new(seed)
	var w := img.get_width()
	var h := img.get_height()
	for i in n:
		var c: Color = Color(cols[int(R.next() * cols.size())])
		var s := 1 + int(R.next() * 2.0)
		_fill(img, int(R.next() * w), int(R.next() * h), s, s, c)


## u across the road (0 = left edge), v along it (1 unit = 10 m).
static func road(surface: String) -> ImageTexture:
	var img := Image.create(128, 256, false, Image.FORMAT_RGBA8)
	if surface == "asphalt":
		img.fill(Color("#4a4c52"))
		_speckle(img, 1400, ["#55575d", "#3f4146", "#5d5f66"], 1)
		_fill(img, 4, 0, 4, 256, Color("#e9e6dc"))
		_fill(img, 120, 0, 4, 256, Color("#e9e6dc"))
		_fill(img, 61, 0, 3, 150, Color("#e8c33a"))
		_fill(img, 65, 0, 3, 150, Color("#e8c33a"))
	elif surface == "gravel":
		img.fill(Color("#9b8f7a"))
		_speckle(img, 2600, ["#b3a68e", "#857a66", "#a89c84", "#6f6656"], 2)
		_blend(img, 30, 14, Color(80 / 255.0, 70 / 255.0, 58 / 255.0, 0.25))
		_blend(img, 84, 14, Color(80 / 255.0, 70 / 255.0, 58 / 255.0, 0.25))
	else:
		img.fill(Color("#8a6a48"))
		_speckle(img, 1800, ["#7a5c3e", "#9a7854", "#6c5036"], 3)
		_blend(img, 28, 16, Color(60 / 255.0, 40 / 255.0, 25 / 255.0, 0.3))
		_blend(img, 84, 16, Color(60 / 255.0, 40 / 255.0, 25 / 255.0, 0.3))
	img.generate_mipmaps()
	return ImageTexture.create_from_image(img)


static func checker() -> ImageTexture:
	var img := Image.create(64, 16, false, Image.FORMAT_RGBA8)
	for y in 16:
		for x in 64:
			var on := ((x >> 3) + (y >> 3)) % 2 == 0
			img.set_pixel(x, y, Color.WHITE if on else Color("#1a1a1a"))
	img.generate_mipmaps()
	return ImageTexture.create_from_image(img)
