// The interface every effect shares, and the small helpers they draw with.
//
// An effect is registered with Effects.add({
//   id, name, note      what the wall shows
//   sample              name of its sample photo in assets/samples
//   across              label for the size slider
//   cells: [min, start, max]
//   log                 logarithmic size slider, for a wide range
//   colors              starting number of colours
//   aspect              cell height divided by cell width (default 1)
//   oversample          grid cells asked from the engine per size step (default 1)
//   ready()             optional, resolves once draw() may be called
//   draw(ctx, grid, cw, photo, settings)
//                       paint the grid; cw is the cell width in canvas pixels
// })
//
// grid is what the engine returns: { W, H, idx, pal }. idx -1 is transparent.
// All geometry scales with cw and all randomness comes from hash(), so the
// preview on screen and the saved file are the same picture.
"use strict";
const Effects = (() => {
  const list = [];

  // A repeatable number from 0 to 1 for a cell.
  function hash(x, y, salt = 0) {
    let h = (x * 374761393 + y * 668265263 + salt * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  // Darken (amount below 0) or lighten (above 0) a colour.
  function tone(c, amount, alpha = 1) {
    const to = amount > 0 ? 255 : 0,
      k = Math.min(1, Math.abs(amount));
    const [r, g, b] = c.map((v) => Math.round(v + (to - v) * k));
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function canvas(width, height) {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    return c;
  }
  // Safari holds canvas memory until the canvas is resized.
  function release(c) {
    c.width = c.height = 0;
  }

  // sRGB bytes to linear light and back, by table.
  const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
      const v = i / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }),
    toByte = Uint8ClampedArray.from({ length: 4097 }, (_, i) => {
      const v = i / 4096;
      return (
        255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
      );
    });
  const linear = (v) => toLinear[v],
    srgb = (v) => toByte[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096 + 0.5) | 0];

  // Draw every cell from a few pre-painted tiles per colour.
  // paint(ctx, colour, width, height, variant) paints one tile.
  function stamp(ctx, grid, cw, ch, variants, paint) {
    const w = Math.max(6, Math.ceil(cw)),
      h = Math.max(6, Math.ceil(ch)),
      tiles = grid.pal.map((colour) =>
        Array.from({ length: variants }, (_, v) => {
          const c = canvas(w, h);
          paint(c.getContext("2d"), colour, w, h, v);
          return c;
        }),
      );
    for (let y = 0; y < grid.H; y++)
      for (let x = 0; x < grid.W; x++) {
        const k = grid.idx[y * grid.W + x];
        if (k < 0) continue;
        const left = Math.round(x * cw),
          top = Math.round(y * ch);
        ctx.drawImage(
          tiles[k][Math.floor(hash(x, y) * variants)],
          left,
          top,
          Math.round((x + 1) * cw) - left,
          Math.round((y + 1) * ch) - top,
        );
      }
    tiles.flat().forEach(release);
  }

  // Canvas size for a grid drawn with cells cw wide.
  function size(effect, grid, cw) {
    return [
      Math.round(grid.W * cw),
      Math.round(grid.H * cw * (effect.aspect || 1)),
    ];
  }

  // The saved PNG is about 2400 px wide, or effect.width, held under what phones
  // can allocate (16 million pixels).
  function printCell(effect, grid) {
    const ratio = (grid.H * (effect.aspect || 1)) / grid.W;
    const target = Math.min(
      effect.width || 2400,
      Math.floor(Math.sqrt(15.5e6 / ratio)),
    );
    return Math.max(1, Math.floor(target / grid.W));
  }
  const printSize = (effect, grid) =>
    size(effect, grid, printCell(effect, grid));

  // Bricks and Pixels have sizes of their own: see export.js.
  async function png(effect, grid, photo) {
    const cw = printCell(effect, grid);
    const c = canvas(...size(effect, grid, cw));
    effect.draw(c.getContext("2d"), grid, cw, photo);
    const blob = await new Promise((done) => c.toBlob(done, "image/png"));
    release(c);
    if (!blob) throw Error("The PNG could not be made. Try a smaller size.");
    return blob;
  }

  return {
    list,
    add: (effect) => list.push(effect),
    hash,
    tone,
    canvas,
    release,
    linear,
    srgb,
    stamp,
    size,
    printSize,
    png,
  };
})();
