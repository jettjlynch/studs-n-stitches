// Four-colour print: cyan, magenta, yellow and black dot screens, each at its
// own angle. Every output pixel is tested against the screen, as a press's
// imagesetter does it, so an outline stays sharp inside a dot and the print
// holds up when it is opened large.
"use strict";
const Halftone = (() => {
  // How much of a screen cell is inked before a given point is reached.
  const N = 128,
    threshold = (() => {
      const spot = new Float32Array(N * N),
        order = new Int32Array(N * N);
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const u = Math.abs(((x + 0.5) / N) * 2 - 1),
            v = Math.abs(((y + 0.5) / N) * 2 - 1);
          // Round dots that grow until they close over the paper.
          spot[y * N + x] = u * u + v * v;
          order[y * N + x] = y * N + x;
        }
      order.sort((a, b) => spot[a] - spot[b]);
      const out = new Float32Array(N * N);
      order.forEach((at, rank) => (out[at] = (rank + 0.5) / (N * N)));
      return out;
    })();

  const screens = [
    { angle: 0, light: [1, 0.76, 0.004] }, // yellow
    { angle: 15, light: [0.004, 0.4, 0.8] }, // cyan
    { angle: 75, light: [0.83, 0.002, 0.22] }, // magenta
    { angle: 45, light: [0.012, 0.01, 0.012] }, // black
  ];
  const PAPER = [0.93, 0.89, 0.79];

  // The colours to print, as sRGB bytes. The photo itself when the palette is
  // left alone, so nothing is stepped; otherwise the reduced colours.
  function source(grid, photo) {
    const { W, H, idx, pal } = grid;
    if (photo) {
      const c = photo.canvas,
        x = c.getContext("2d", { willReadFrequently: true });
      return {
        w: c.width,
        h: c.height,
        d: x.getImageData(0, 0, c.width, c.height).data,
      };
    }
    const d = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const c = idx[i] < 0 ? [255, 255, 255] : pal[idx[i]];
      d.set(c, i * 4);
      d[i * 4 + 3] = idx[i] < 0 ? 0 : 255;
    }
    return { w: W, h: H, d };
  }

  function draw(ctx, grid, cw, photo) {
    const { width, height } = ctx.canvas,
      image = ctx.createImageData(width, height),
      out = image.data,
      src = source(grid, photo),
      pitch = cw * 2; // one dot, in canvas pixels

    // Four ink amounts for every source pixel.
    const count = src.w * src.h,
      inks = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const a = src.d[i * 4 + 3] / 255;
      // A little extra bite, since paper and screen both flatten a picture.
      const press = (v) => {
        const t = 1 - a + (a * v) / 255;
        return Math.max(0, Math.min(1, t + (t - 0.5) * t * (1 - t) * 1.5));
      };
      const r = press(src.d[i * 4]),
        g = press(src.d[i * 4 + 1]),
        b = press(src.d[i * 4 + 2]),
        k = 1 - Math.max(r, g, b),
        rest = Math.max(1e-4, 1 - k),
        black = k ** 1.5 * 0.95; // little black in the colours, so they stay bright
      // Dot gain: ink spreads into paper, which keeps the colours full.
      const gain = (v) =>
        Math.min(1, Math.max(0, v / rest) ** 0.85 * 1.12 * (1 - black * 0.15));
      inks[i * 4] = gain(1 - b - k);
      inks[i * 4 + 1] = gain(1 - r - k);
      inks[i * 4 + 2] = gain(1 - g - k);
      inks[i * 4 + 3] = black;
    }

    const turns = screens.map(({ angle }) => {
      const a = (angle * Math.PI) / 180;
      return [Math.cos(a) / pitch, Math.sin(a) / pitch];
    });
    // Small dots are sampled several times in each pixel. The samples are
    // averaged as the bytes a screen or a resize averages, so the picture
    // keeps one tone at every size.
    const n = pitch < 6 ? 4 : pitch < 14 ? 3 : 2,
      grain = Math.max(1, width / 1400);
    const value = [0, 0, 0, 0];
    for (let y = 0; y < height; y++) {
      const fy = Math.max(
          0,
          Math.min(src.h - 1, ((y + 0.5) / height) * src.h - 0.5),
        ),
        y0 = fy | 0,
        y1 = Math.min(src.h - 1, y0 + 1),
        ty = fy - y0;
      for (let x = 0; x < width; x++) {
        const fx = Math.max(
            0,
            Math.min(src.w - 1, ((x + 0.5) / width) * src.w - 0.5),
          ),
          x0 = fx | 0,
          x1 = Math.min(src.w - 1, x0 + 1),
          tx = fx - x0,
          a = (y0 * src.w + x0) * 4,
          b = (y0 * src.w + x1) * 4,
          c = (y1 * src.w + x0) * 4,
          d = (y1 * src.w + x1) * 4;
        for (let k = 0; k < 4; k++) {
          const top = inks[a + k] + (inks[b + k] - inks[a + k]) * tx,
            low = inks[c + k] + (inks[d + k] - inks[c + k]) * tx;
          value[k] = top + (low - top) * ty;
        }
        // Paper tooth: fibres under the ink.
        const tooth =
          Effects.hash((x / grain) | 0, (y / grain) | 0, 5) -
          0.5 +
          (Effects.hash((x / grain / 4) | 0, (y / grain / 4) | 0, 6) - 0.5) *
            0.6;
        const paper = [
          PAPER[0] * (1 + tooth * 0.07),
          PAPER[1] * (1 + tooth * 0.075),
          PAPER[2] * (1 + tooth * 0.085),
        ];
        // Ink sits unevenly on the fibres.
        const lay = Math.min(1, 0.96 + tooth * 0.07);
        let red = 0,
          green = 0,
          blue = 0;
        for (let sy = 0; sy < n; sy++)
          for (let sx = 0; sx < n; sx++) {
            const px = x + (sx + 0.5) / n - 0.5,
              py = y + (sy + 0.5) / n - 0.5;
            let [r, g, bl] = paper;
            for (let k = 0; k < 4; k++) {
              if (value[k] < 0.006) continue;
              const [cos, sin] = turns[k];
              let u = px * cos + py * sin + 0.5,
                v = py * cos - px * sin + 0.5;
              u -= Math.floor(u);
              v -= Math.floor(v);
              if (value[k] <= threshold[((v * N) | 0) * N + ((u * N) | 0)])
                continue;
              const ink = screens[k].light;
              r *= 1 - lay + lay * ink[0];
              g *= 1 - lay + lay * ink[1];
              bl *= 1 - lay + lay * ink[2];
            }
            red += Effects.srgb(r);
            green += Effects.srgb(g);
            blue += Effects.srgb(bl);
          }
        const i = (y * width + x) * 4;
        out[i] = red / (n * n);
        out[i + 1] = green / (n * n);
        out[i + 2] = blue / (n * n);
        out[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  return { draw };
})();

Effects.add({
  id: "halftone",
  name: "Print dots",
  sample: "kingfisher",
  across: "Dots across",
  cells: [40, 90, 200],
  colors: 48,
  oversample: 2,
  fromPhoto: true,
  width: 4800,
  draw: Halftone.draw,
});
