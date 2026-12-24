// Stocking stitch knitted from real yarn. The map is a repeating piece of a
// photo-real knitted fabric, coloured stitch by stitch in linear light. Rows
// meet in a V, as the yarn does, so colour changes follow the loops.
"use strict";
const Knit = (() => {
  const COLS = 6, // stitches across the map
    ROWS = 10,
    ASPECT = 0.656, // row height in stitch widths
    DROP = 0.6, // how far the V dips below the row edge, in rows
    SHINE = 0.3; // wool is matt: most of the white highlight is left out
  let sheet = null,
    loading = null;

  function load() {
    loading ||= Assets.image("materials/knit")
      .then((image) => (sheet = image))
      .catch((error) => {
        loading = null;
        throw error;
      });
    return loading;
  }

  // The map redrawn at w by h, halving on the way down so fibres do not alias.
  function read(w, h) {
    let from = sheet,
      width = sheet.width,
      height = sheet.height;
    for (;;) {
      const next = Effects.canvas(
          width > w * 2 ? Math.ceil(width / 2) : w,
          height > h * 2 ? Math.ceil(height / 2) : h,
        ),
        x = next.getContext("2d", { willReadFrequently: true });
      x.imageSmoothingQuality = "high";
      x.drawImage(from, 0, 0, next.width, next.height);
      if (from !== sheet) Effects.release(from);
      from = next;
      width = next.width;
      height = next.height;
      if (width === w && height === h) {
        const data = x.getImageData(0, 0, w, h).data;
        Effects.release(next);
        return data;
      }
    }
  }

  function draw(ctx, grid, cw) {
    if (!sheet) return;
    const { W, H, idx, pal } = grid,
      { width, height } = ctx.canvas,
      ch = cw * ASPECT,
      // One stitch of the map, in whole pixels.
      sw = Math.max(4, Math.round(cw)),
      sh = Math.max(3, Math.round(ch)),
      tw = sw * COLS,
      th = sh * ROWS,
      map = read(tw, th),
      colours = pal.map((c) => c.map(Effects.linear)),
      image = ctx.createImageData(width, height),
      out = image.data;
    for (let x = 0; x < width; x++) {
      const at = (x + 0.5) / cw,
        col = Math.min(W - 1, at | 0),
        fx = at - (at | 0),
        chevron = 1 - 2 * Math.abs(fx - 0.5),
        // Each column takes its own stretch of yarn, so no pattern repeats.
        // Columns join in the groove, where the change cannot be seen.
        sx =
          Math.floor(Effects.hash(col, 0, 3) * COLS) * sw +
          Math.min(sw - 1, (fx * sw) | 0),
        shift = Math.floor(Effects.hash(col, 1, 3) * ROWS) * sh;
      for (let y = 0; y < height; y++) {
        const down = (y + 0.5) / ch,
          row = Math.max(0, Math.min(H - 1, Math.floor(down - DROP * chevron))),
          k = idx[row * W + col];
        if (k < 0) continue;
        const sy = (((down * sh) | 0) + shift) % th,
          m = (sy * tw + sx) * 4,
          light = (map[m + 1] / 255) * SHINE,
          // Stitches take the dye a little differently.
          shade =
            (map[m] / 255) *
            (0.95 + Effects.hash(col, row, 4) * 0.1) *
            (1 - light),
          colour = colours[k],
          i = (y * width + x) * 4;
        out[i] = Effects.srgb(colour[0] * shade + light);
        out[i + 1] = Effects.srgb(colour[1] * shade + light);
        out[i + 2] = Effects.srgb(colour[2] * shade + light);
        out[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  return { load, draw, aspect: ASPECT };
})();

Effects.add({
  id: "knit",
  name: "Knitting",
  sample: "fox",
  across: "Stitches across",
  cells: [24, 56, 100],
  wallCells: 40,
  colors: 20,
  tone: false,
  aspect: Knit.aspect,
  width: 3600,
  ready: () => Knit.load(),
  draw: Knit.draw,
});
