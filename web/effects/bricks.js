// Studded plates, using the lit brick material from bricks.js.
"use strict";
Effects.add({
  id: "bricks",
  name: "Bricks",
  sample: "macaw",
  across: "Studs across",
  cells: [16, 48, 320],
  log: true,
  colors: 16,
  ready: () => Bricks.load(),
  draw: (ctx, grid, cw) => Bricks.paint(ctx.canvas, grid),
  // Written one line at a time, so it can pass the canvas size limit.
  png: (grid) =>
    Bricks.png(grid, {
      size: Math.max(24, Math.min(64, Math.round(3072 / grid.W))),
    }),
});
