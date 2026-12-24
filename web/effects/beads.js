// Fuse beads standing shoulder to shoulder. Each bead is a photo-real tile split
// into shade, highlight and coverage, then coloured in linear light, the same
// way the bricks are, with a second set of maps for near-black plastic. No two
// neighbours sit quite alike: size, place and height all vary, and the light
// always comes from the upper left.
"use strict";
const Beads = (() => {
  const TOUCH = 1.025; // usual bead width in cells: neighbours just press together
  let sheets = null,
    loading = null;

  function load() {
    loading ||= Promise.all(
      ["materials/bead", "materials/bead-dark"].map(Assets.image),
    )
      .then((images) => (sheets = images))
      .catch((error) => {
        loading = null;
        throw error;
      });
    return loading;
  }

  // A map strip, redrawn with tiles of the wanted size.
  function shrink(image, size) {
    const from = image.height,
      count = Math.round(image.width / from),
      c = Effects.canvas(size * count, size),
      x = c.getContext("2d", { willReadFrequently: true }),
      out = [];
    x.imageSmoothingQuality = "high";
    for (let v = 0; v < count; v++) {
      x.drawImage(image, v * from, 0, from, from, v * size, 0, size, size);
      out.push(x.getImageData(v * size, 0, size, size).data);
    }
    Effects.release(c);
    return out;
  }

  const luminance = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;

  // A bead colour in linear light, and how far it counts as near-black. Black
  // plastic is never truly black, so dark colours are raised a little. Bright
  // colours are left exactly as they are.
  function plastic(colour) {
    const raw = colour.map(Effects.linear),
      y = luminance(raw),
      lift = Math.max(0, 1 - y / 0.1),
      target = raw.map((v) => v * (1 + 0.45 * lift) + 0.008 * lift);
    return { target, dark: Math.max(0, Math.min(1, (0.085 - y) / 0.075)) };
  }

  function bead({ target, dark }, map, night, size) {
    const out = new ImageData(size, size),
      d = out.data;
    for (let i = 0; i < d.length; i += 4) {
      const a = map[i + 2];
      if (a < 6) continue;
      const shade = Math.min(1, map[i] / a),
        light = Math.min(1, map[i + 1] / a) * (1 - dark),
        gloss = Math.min(1, night[i + 1] / a) * dark;
      for (let k = 0; k < 3; k++)
        d[i + k] = Effects.srgb(
          target[k] * shade * (1 - light) + light + gloss,
        );
      d[i + 3] = a;
    }
    const c = Effects.canvas(size, size);
    c.getContext("2d").putImageData(out, 0, 0);
    return c;
  }

  // A soft round shadow, for the board under each bead.
  function shadow(size) {
    const c = Effects.canvas(size, size),
      x = c.getContext("2d"),
      mid = size / 2,
      fall = x.createRadialGradient(mid, mid, size * 0.3, mid, mid, mid);
    fall.addColorStop(0, "rgba(0,0,0,0.6)");
    fall.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = fall;
    x.fillRect(0, 0, size, size);
    return c;
  }

  function draw(ctx, grid, cw) {
    if (!sheets) return;
    const { W, H, idx, pal } = grid,
      size = Math.max(6, Math.ceil(cw * 1.08)),
      shapes = shrink(sheets[0], size),
      nights = shrink(sheets[1], size),
      plastics = pal.map(plastic),
      tiles = plastics.map((p) =>
        shapes.map((map, v) => bead(p, map, nights[v], size)),
      ),
      // The gaps are in shadow and pick up the colour of the beads around them.
      gap = plastics.map(({ target }) =>
        target.map((v) => Effects.srgb(v * 0.17 + 0.0025)),
      ),
      soft = shadow(size);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const at = (v) => Math.round(v * cw);
    // One pixel per bead, stretched: the shadow colours run into each other.
    const under = Effects.canvas(W, H),
      u = under.getContext("2d"),
      cells = u.createImageData(W, H);
    for (let i = 0; i < W * H; i++)
      if (idx[i] >= 0) cells.data.set([...gap[idx[i]], 255], i * 4);
    u.putImageData(cells, 0, 0);
    ctx.drawImage(under, 0, 0, at(W), at(H));
    Effects.release(under);

    const each = (paint) => {
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const k = idx[y * W + x];
          if (k < 0) continue;
          const roll = (salt) => Effects.hash(x, y, salt),
            // Taller beads cast further and are a touch nearer the eye.
            rise = roll(1),
            wide = cw * (TOUCH - 0.045 + 0.06 * rise + 0.02 * roll(2)),
            tall = wide * (0.98 + 0.04 * roll(3)),
            cx = (x + 0.5 + (roll(4) - 0.5) * 0.08) * cw,
            cy = (y + 0.5 + (roll(5) - 0.5) * 0.08) * cw;
          paint(
            k,
            Math.floor(roll(0) * shapes.length),
            rise,
            cx,
            cy,
            wide,
            tall,
          );
        }
    };
    each((k, v, rise, cx, cy, wide, tall) => {
      const cast = cw * (0.05 + 0.09 * rise);
      ctx.drawImage(
        soft,
        cx - wide / 2 + cast,
        cy - tall / 2 + cast,
        wide,
        tall,
      );
    });
    each((k, v, rise, cx, cy, wide, tall) =>
      ctx.drawImage(tiles[k][v], cx - wide / 2, cy - tall / 2, wide, tall),
    );
    tiles.flat().concat(soft).forEach(Effects.release);
  }

  return { load, draw };
})();

Effects.add({
  id: "beads",
  name: "Fuse beads",
  sample: "clownfish",
  across: "Beads across",
  cells: [24, 48, 80],
  wallCells: 42,
  colors: 24,
  // Lifting a dark photo turns bright red beads salmon.
  tone: false,
  width: 3840,
  ready: () => Beads.load(),
  draw: Beads.draw,
});
