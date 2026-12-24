// Plain square pixels, hard edged.
"use strict";
Effects.add({
  id: "pixels",
  name: "Pixels",
  sample: "balloons",
  across: "Pixels across",
  cells: [16, 112, 320],
  log: true,
  colors: 24,
  draw(ctx, grid, cw) {
    for (let y = 0; y < grid.H; y++)
      for (let x = 0; x < grid.W; x++) {
        const k = grid.idx[y * grid.W + x];
        if (k < 0) continue;
        const left = Math.round(x * cw),
          top = Math.round(y * cw);
        ctx.fillStyle = `rgb(${grid.pal[k].join(",")})`;
        ctx.fillRect(
          left,
          top,
          Math.round((x + 1) * cw) - left,
          Math.round((y + 1) * cw) - top,
        );
      }
  },
});
