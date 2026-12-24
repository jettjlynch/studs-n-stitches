// Full-coverage cross-stitch: fat cotton crosses that meet their neighbours on
// woven cloth. Each stitch and the cloth are photo-real tiles, coloured in
// linear light.
"use strict";
const CrossStitch = (() => {
  const SPAN = 1.07, // stitch width in cells: neighbours share holes and touch
    BLOCKS = 6, // cells across the cloth tile
    CLOTH = [232, 225, 208];
  let maps = null,
    loading = null;

  function load() {
    loading ||= Promise.all(
      ["materials/stitch", "materials/cloth"].map(Assets.image),
    )
      .then(([stitch, cloth]) => (maps = { stitch, cloth }))
      .catch((error) => {
        loading = null;
        throw error;
      });
    return loading;
  }

  function read(image, sx, sw, sh, w, h) {
    const c = Effects.canvas(w, h),
      x = c.getContext("2d", { willReadFrequently: true });
    x.imageSmoothingQuality = "high";
    x.drawImage(image, sx, 0, sw, sh, 0, 0, w, h);
    const data = x.getImageData(0, 0, w, h).data;
    Effects.release(c);
    return data;
  }

  function sprite(data, size) {
    const c = Effects.canvas(size, size);
    c.getContext("2d").putImageData(data, 0, 0);
    return c;
  }

  function stitch(map, colour, size) {
    const target = colour.map(Effects.linear),
      out = new ImageData(size, size),
      d = out.data;
    for (let i = 0; i < d.length; i += 4) {
      const a = map[i + 2];
      if (a < 8) continue;
      const shade = Math.min(1, map[i] / a),
        light = Math.min(1, map[i + 1] / a),
        // Cotton's sheen: mostly the thread's own colour, a little of the lamp.
        sheen = light * 0.14;
      for (let k = 0; k < 3; k++)
        d[i + k] = Effects.srgb(
          (target[k] * (1 + 0.45 * light) + 0.004) * shade * (1 - sheen) +
            sheen,
        );
      d[i + 3] = a;
    }
    return sprite(out, size);
  }

  function shadow(map, size) {
    const out = new ImageData(size, size),
      d = out.data;
    for (let i = 0; i < d.length; i += 4) d[i + 3] = map[i + 2] * 0.34;
    return sprite(out, size);
  }

  // The weave as light and shade only, to multiply over the cloth's colour.
  function weave(size) {
    const map = read(
        maps.cloth,
        0,
        maps.cloth.width,
        maps.cloth.height,
        size,
        size,
      ),
      out = new ImageData(size, size),
      d = out.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] =
        d[i + 1] =
        d[i + 2] =
          255 * Math.min(1, 0.3 + 0.7 * (map[i] / 205));
      d[i + 3] = 255;
    }
    return sprite(out, size);
  }

  // The cloth, coloured cell by cell. Under stitches it takes their colour, in
  // shade, as cloth seen through full coverage does.
  function backing(ctx, grid, cw) {
    const { W, H, idx, pal } = grid,
      tint = pal.map((c) =>
        c.map((v) => Effects.srgb(Effects.linear(v) * 0.4 + 0.002)),
      ),
      small = Effects.canvas(W, H),
      s = small.getContext("2d"),
      cells = s.createImageData(W, H);
    for (let i = 0; i < W * H; i++)
      cells.data.set([...(idx[i] < 0 ? CLOTH : tint[idx[i]]), 255], i * 4);
    s.putImageData(cells, 0, 0);
    ctx.drawImage(small, 0, 0, Math.round(W * cw), Math.round(H * cw));
    Effects.release(small);

    const cloth = weave(Math.max(6, Math.round(cw * BLOCKS))),
      step = cw * BLOCKS;
    ctx.globalCompositeOperation = "multiply";
    for (let y = 0; y * step < ctx.canvas.height; y++)
      for (let x = 0; x * step < ctx.canvas.width; x++)
        ctx.drawImage(
          cloth,
          Math.round(x * step),
          Math.round(y * step),
          Math.round((x + 1) * step) - Math.round(x * step),
          Math.round((y + 1) * step) - Math.round(y * step),
        );
    ctx.globalCompositeOperation = "source-over";
    Effects.release(cloth);
  }

  function draw(ctx, grid, cw) {
    if (!maps) return;
    const { W, H, idx, pal } = grid,
      size = Math.max(6, Math.ceil(cw * SPAN)),
      from = maps.stitch.height,
      variants = Math.round(maps.stitch.width / from),
      shapes = Array.from({ length: variants }, (_, v) =>
        read(maps.stitch, v * from, from, from, size, size),
      ),
      shades = shapes.map((map) => shadow(map, size)),
      tiles = pal.map((c) => shapes.map((map) => stitch(map, c, size)));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    backing(ctx, grid, cw);
    const drawn = cw * SPAN,
      margin = (drawn - cw) / 2,
      each = (paint) => {
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const k = idx[y * W + x];
            if (k >= 0)
              paint(
                k,
                Math.floor(Effects.hash(x, y) * variants),
                x * cw - margin + (Effects.hash(x, y, 1) - 0.5) * 0.03 * cw,
                y * cw - margin + (Effects.hash(x, y, 2) - 0.5) * 0.03 * cw,
              );
          }
      };
    each((k, v, x, y) =>
      ctx.drawImage(shades[v], x + cw * 0.04, y + cw * 0.06, drawn, drawn),
    );
    each((k, v, x, y) => ctx.drawImage(tiles[k][v], x, y, drawn, drawn));
    tiles.flat().concat(shades).forEach(Effects.release);
  }

  return { load, draw };
})();

Effects.add({
  id: "crossstitch",
  name: "Cross-stitch",
  sample: "sunflower",
  across: "Stitches across",
  cells: [24, 40, 96],
  wallCells: 30,
  colors: 24,
  // Thread shows the photo's own colours; lifting the photo turns reds pink.
  tone: false,
  width: 3600,
  ready: () => CrossStitch.load(),
  draw: CrossStitch.draw,
});
