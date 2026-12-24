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
  // Vibrance runs from -100 to 100 on the slider.
  draw: (ctx, grid, cw, photo, { vibrance }) =>
    Bricks.paint(ctx.canvas, grid, vibrance / 100),
});
