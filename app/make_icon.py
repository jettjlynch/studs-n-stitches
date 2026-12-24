"""Draws the app icon, two brick studs and two cross-stitches, as an .icns file.

Needs Pillow and macOS iconutil.

    python app/make_icon.py AppIcon.icns
"""

import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

SIZE = 1024
MARGIN = 100
RADIUS = 185
TILE = (SIZE - 2 * MARGIN) // 2

RED = (201, 42, 34)
BLUE = (31, 99, 178)
YELLOW = (245, 184, 32)
GREEN = (38, 132, 84)
CLOTH = (236, 229, 214)


def shade(colour, amount):
    """Darken (amount below 0) or lighten (above 0) a colour."""
    target = 255 if amount > 0 else 0
    return tuple(round(c + (target - c) * abs(amount)) for c in colour)


def soft_shadow(size, draw_shape, offset, blur, strength):
    """A blurred shadow of whatever draw_shape paints into a mask."""
    mask = Image.new("L", (size, size))
    draw_shape(ImageDraw.Draw(mask))
    mask = ImageChops.offset(mask, *offset).filter(ImageFilter.GaussianBlur(blur))
    shadow = Image.new("RGBA", (size, size))
    shadow.putalpha(mask.point(lambda v: round(v * strength)))
    return shadow


def stud(colour):
    """A square plate with one round stud, lit from the top left."""
    tile = Image.new("RGBA", (TILE, TILE), colour)
    draw = ImageDraw.Draw(tile)
    draw.line((0, 6, TILE, 6), fill=shade(colour, 0.3), width=12)
    draw.line((6, 0, 6, TILE), fill=shade(colour, 0.18), width=12)
    draw.line((0, TILE - 7, TILE, TILE - 7), fill=shade(colour, -0.4), width=14)
    draw.line((TILE - 7, 0, TILE - 7, TILE), fill=shade(colour, -0.3), width=14)

    edge = TILE * 0.19
    circle = (edge, edge, TILE - edge, TILE - edge)
    tile.alpha_composite(
        soft_shadow(TILE, lambda d: d.ellipse(circle, fill=255), (20, 24), 14, 0.55)
    )
    draw = ImageDraw.Draw(tile)
    draw.ellipse(circle, fill=shade(colour, -0.22))
    draw.ellipse([c - 7 for c in circle], fill=shade(colour, 0.42))
    inner = (edge + 4, edge + 4, TILE - edge - 8, TILE - edge - 8)
    draw.ellipse(inner, fill=shade(colour, 0.1))
    return tile


def stitch(colour):
    """One fat cross-stitch on cloth."""
    tile = Image.new("RGBA", (TILE, TILE), CLOTH)
    draw = ImageDraw.Draw(tile)
    for line in range(0, TILE, 22):
        draw.line((line, 0, line, TILE), fill=shade(CLOTH, -0.09), width=5)
        draw.line((0, line, TILE, line), fill=shade(CLOTH, -0.13), width=5)

    near, far, width = TILE * 0.2, TILE * 0.8, round(TILE * 0.23)
    for ends in (((near, near), (far, far)), ((near, far), (far, near))):

        def thread(d, fill=255, thick=width, shift=0):
            points = [(x - shift, y - shift) for x, y in ends]
            d.line(points, fill=fill, width=thick)
            for x, y in points:
                r = thick / 2
                d.ellipse((x - r, y - r, x + r, y + r), fill=fill)

        tile.alpha_composite(soft_shadow(TILE, thread, (10, 14), 10, 0.5))
        draw = ImageDraw.Draw(tile)
        thread(draw, shade(colour, -0.28))
        thread(draw, colour, round(width * 0.8), 4)
        thread(draw, shade(colour, 0.32), round(width * 0.2), 14)
    return tile


def icon():
    """The four tiles, cut to a rounded square with a shadow beneath."""
    face = Image.new("RGBA", (SIZE, SIZE))
    tiles = (stud(RED), stitch(BLUE), stitch(GREEN), stud(YELLOW))
    for place, tile in enumerate(tiles):
        face.paste(tile, (MARGIN + place % 2 * TILE, MARGIN + place // 2 * TILE))

    box = (MARGIN, MARGIN, SIZE - MARGIN - 1, SIZE - MARGIN - 1)
    outline = Image.new("L", (SIZE, SIZE))
    ImageDraw.Draw(outline).rounded_rectangle(box, RADIUS, fill=255)
    face.putalpha(outline)

    result = soft_shadow(
        SIZE, lambda d: d.rounded_rectangle(box, RADIUS, fill=255), (0, 12), 14, 0.4
    )
    result.alpha_composite(face)
    return result


def write_icns(image, path):
    with tempfile.TemporaryDirectory() as folder:
        iconset = Path(folder) / "AppIcon.iconset"
        iconset.mkdir()
        for size in (16, 32, 128, 256, 512):
            for scale, suffix in ((1, ""), (2, "@2x")):
                pixels = size * scale
                image.resize((pixels, pixels), Image.LANCZOS).save(
                    iconset / f"icon_{size}x{size}{suffix}.png"
                )
        subprocess.check_call(["iconutil", "-c", "icns", iconset, "-o", path])


if __name__ == "__main__":
    write_icns(icon(), sys.argv[1])
