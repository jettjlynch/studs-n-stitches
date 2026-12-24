// A mosaic laid the way a mosaicist lays one: rows of hand-cut pieces that run
// beside the shapes in the picture, closed by a border of stone and gold.
// Every piece is lit pixel by pixel, using surface maps rendered from modelled
// stone, glass and gold leaf.
"use strict";
const Mosaic = (() => {
  const S = 3, // grid cells across one piece
    FINE = 2; // working samples per grid cell
  let surfaces = null,
    loading = null;

  function load() {
    loading ||= Assets.image("materials/surfaces")
      .then((img) => {
        const c = Effects.canvas(img.width, img.height),
          x = c.getContext("2d", { willReadFrequently: true });
        x.drawImage(img, 0, 0);
        const size = img.height;
        surfaces = Object.fromEntries(
          ["stone", "glass", "gold"].map((name, i) => [
            name,
            x.getImageData(i * size, 0, size, size).data,
          ]),
        );
        surfaces.size = size;
        Effects.release(c);
      })
      .catch((error) => {
        loading = null;
        throw error;
      });
    return loading;
  }

  /* ---- where the pieces go ---- */

  function labOf(pal) {
    const t = new Float64Array(3);
    return pal.map((c) => {
      rgb2lab(c[0] / 255, c[1] / 255, c[2] / 255, t, 0);
      return Array.from(t);
    });
  }

  // True where the picture changes sharply, ignoring specks.
  function outlines(grid, lab) {
    const { W, H, idx } = grid,
      edge = new Uint8Array(W * H),
      smooth = new Float32Array(W * H * 3);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const u = x + dx,
              v = y + dy;
            if (u < 0 || v < 0 || u >= W || v >= H) continue;
            const k = idx[v * W + u];
            if (k < 0) continue;
            for (let c = 0; c < 3; c++)
              smooth[(y * W + x) * 3 + c] += lab[k][c];
            n++;
          }
        if (n) for (let c = 0; c < 3; c++) smooth[(y * W + x) * 3 + c] /= n;
      }
    const apart = (a, b) =>
      Math.hypot(
        smooth[a * 3] - smooth[b * 3],
        smooth[a * 3 + 1] - smooth[b * 3 + 1],
        smooth[a * 3 + 2] - smooth[b * 3 + 2],
      );
    for (let y = 0; y < H - 1; y++)
      for (let x = 0; x < W - 1; x++) {
        const i = y * W + x;
        if (Math.max(apart(i, i + 1), apart(i, i + W)) > 0.075) edge[i] = 1;
      }
    const seen = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      if (!edge[i] || seen[i]) continue;
      const run = [i];
      seen[i] = 1;
      for (let at = 0; at < run.length; at++) {
        const x = run[at] % W,
          y = (run[at] / W) | 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const u = x + dx,
              v = y + dy;
            if (u < 0 || v < 0 || u >= W || v >= H) continue;
            const j = v * W + u;
            if (edge[j] && !seen[j]) {
              seen[j] = 1;
              run.push(j);
            }
          }
      }
      if (run.length < S * 5) for (const j of run) edge[j] = 0;
    }
    return edge;
  }

  // Distance to the nearest set sample, two sweeps.
  function distances(set, w, h) {
    const d = new Float32Array(w * h).fill(1e6);
    for (let i = 0; i < w * h; i++) if (set[i]) d[i] = 0;
    for (const dir of [1, -1])
      for (let n = 0; n < w * h; n++) {
        const i = dir > 0 ? n : w * h - 1 - n,
          x = i % w,
          y = (i / w) | 0,
          back = x - dir,
          up = y - dir;
        if (back >= 0 && back < w) d[i] = Math.min(d[i], d[i - dir] + 1);
        if (up >= 0 && up < h) {
          d[i] = Math.min(d[i], d[up * w + x] + 1);
          if (back >= 0 && back < w)
            d[i] = Math.min(d[i], d[up * w + back] + 1.414);
          const fore = x + dir;
          if (fore >= 0 && fore < w)
            d[i] = Math.min(d[i], d[up * w + fore] + 1.414);
        }
      }
    return d;
  }

  function lay(grid) {
    const { W, H, idx, pal } = grid,
      lab = labOf(pal),
      w = W * FINE,
      h = H * FINE,
      s = S * FINE, // one piece, in working samples
      border = Math.min(w, h) > s * 14 ? 2 * s : s;
    const edge = outlines(grid, lab),
      set = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const inside = Math.min(x, y, w - 1 - x, h - 1 - y) - border;
        set[y * w + x] =
          edge[((y / FINE) | 0) * W + ((x / FINE) | 0)] ||
          (inside >= -1 && inside < 1)
            ? 1
            : 0;
      }
    const d = distances(set, w, h);
    const at = (x, y) =>
      d[
        Math.max(0, Math.min(h - 1, y | 0)) * w +
          Math.max(0, Math.min(w - 1, x | 0))
      ];
    const downhill = (x, y) => {
      const gx = at(x + 3, y) - at(x - 3, y),
        gy = at(x, y + 3) - at(x, y - 3),
        len = Math.hypot(gx, gy);
      return len < 0.5 ? null : [gx / len, gy / len];
    };

    const seeds = [],
      cols = Math.ceil(w / s) + 1,
      buckets = new Map();
    const around = (x, y, reach, visit) => {
      const bx = (x / s) | 0,
        by = (y / s) | 0;
      for (let v = by - reach; v <= by + reach; v++)
        for (let u = bx - reach; u <= bx + reach; u++)
          for (const seed of buckets.get(v * cols + u) || []) visit(seed);
    };
    const nearest = (x, y) => {
      let best = 1e9;
      around(
        x,
        y,
        1,
        (p) => (best = Math.min(best, Math.hypot(p.x - x, p.y - y))),
      );
      return best;
    };
    const put = (x, y, angle, row = 0) => {
      const seed = { x, y, angle, row };
      seeds.push(seed);
      const key = ((y / s) | 0) * cols + ((x / s) | 0);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(seed);
    };

    // The border: whole rows all the way round.
    for (let ring = 0; ring * s < border; ring++) {
      const o = (ring + 0.5) * s,
        across = Math.round((w - 2 * o) / s),
        down = Math.round((h - 2 * o) / s);
      const row = border / s === 2 && ring === 1 ? 2 : 1;
      for (let i = 0; i <= across; i++) {
        const x = o + ((w - 2 * o) * i) / across;
        put(x, o, 0, row);
        put(x, h - o, 0, row);
      }
      for (let i = 1; i < down; i++) {
        const y = o + ((h - 2 * o) * i) / down;
        put(o, y, Math.PI / 2, row);
        put(w - o, y, Math.PI / 2, row);
      }
    }

    const inside = (x, y) =>
      x > border && y > border && x < w - border && y < h - border;
    // Rows beside each outline, nearest first.
    const bands = 5,
      starts = Array.from({ length: bands }, () => []);
    for (let y = 1; y < h; y++)
      for (let x = 1; x < w; x++) {
        if (!inside(x, y)) continue;
        const band = Math.round(d[y * w + x] / s - 0.5);
        if (band < bands && Math.abs(d[y * w + x] - (band + 0.5) * s) < 0.8)
          starts[band].push([x, y]);
      }
    starts.forEach((list, band) => {
      const target = (band + 0.5) * s;
      for (const [sx, sy] of list) {
        if (nearest(sx, sy) < s * 0.86) continue;
        const g = downhill(sx, sy);
        if (!g) continue;
        put(sx, sy, Math.atan2(g[0], -g[1]));
        for (const way of [1, -1]) {
          let x = sx,
            y = sy,
            [gx, gy] = g;
          for (let n = 0; n < 400; n++) {
            x += -gy * way * s;
            y += gx * way * s;
            const slope = downhill(x, y);
            if (!slope) break;
            [gx, gy] = slope;
            const off = at(x, y) - target;
            x -= gx * off;
            y -= gy * off;
            if (!inside(x, y) || Math.abs(at(x, y) - target) > 1.6) break;
            if (nearest(x, y) < s * 0.8) break;
            put(x, y, Math.atan2(gx, -gy));
          }
        }
      }
    });
    // Open ground is laid in gently waving courses.
    for (let j = 0; (j + 0.5) * s < h - 2 * border; j++) {
      const shift = Effects.hash(j, 7) * s;
      for (let x = border + shift; x < w - border; x += s * 1.04) {
        const y =
          border + (j + 0.5) * s + Math.sin(x / (s * 5) + j * 0.35) * s * 0.45;
        if (!inside(x, y) || at(x, y) < bands * s - s * 0.3) continue;
        if (nearest(x, y) < s * 0.8) continue;
        put(x, y, Math.atan(Math.cos(x / (s * 5) + j * 0.35) * 0.09));
      }
    }
    // Fill what the rows left open with smaller cuts.
    // (Four square pieces meet 0.71 of a piece from each centre, so the limit
    // stays above that or every corner would get a chip.)
    for (const limit of [0.84, 0.75])
      for (let y = 1; y < h; y++)
        for (let x = 1; x < w; x++)
          if (nearest(x, y) > s * limit) {
            const g = downhill(x, y),
              ring = Math.floor(Math.min(x, y, w - 1 - x, h - 1 - y) / s);
            // A gap in the border is closed with the border's own material.
            const row =
              ring * s < border ? (border / s === 2 && ring ? 2 : 1) : 0;
            put(x, y, row || !g ? 0 : Math.atan2(g[0], -g[1]), row);
          }

    return seeds.map((p, n) => piece(p, n)).filter(Boolean);

    // Cut one piece: a rough square, trimmed to leave grout beside neighbours.
    function piece(p, n) {
      const r = (salt) => Effects.hash(n, 17, salt),
        c = Math.cos(p.angle),
        sn = Math.sin(p.angle),
        half = s * 0.72;
      let poly = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([u, v], i) => {
        const a = u * half * (0.9 + 0.2 * r(i)),
          b = v * half * (0.9 + 0.2 * r(i + 4));
        return [p.x + a * c - b * sn, p.y + a * sn + b * c];
      });
      const gap = s * 0.038;
      const trim = (nx, ny, limit) => {
        const out = [];
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i],
            b = poly[(i + 1) % poly.length],
            da = a[0] * nx + a[1] * ny - limit,
            db = b[0] * nx + b[1] * ny - limit;
          if (da <= 0) out.push(a);
          if (da < 0 !== db < 0 && da !== db) {
            const t = da / (da - db);
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
          }
        }
        poly = out;
      };
      around(p.x, p.y, 2, (q) => {
        if (q === p) return;
        const dx = q.x - p.x,
          dy = q.y - p.y,
          len = Math.hypot(dx, dy);
        if (!len || len > s * 2) return;
        let nx = dx / len,
          ny = dy / len;
        // Neighbours lying the same way are parted along their own axes, which
        // keeps the pieces squarish. Both sides choose the same line.
        const quarter = Math.PI / 2;
        let turn = (q.angle - p.angle) % quarter;
        if (turn > quarter / 2) turn -= quarter;
        if (turn < -quarter / 2) turn += quarter;
        if (Math.abs(turn) < 0.4) {
          const mean = p.angle + turn / 2,
            steps = Math.round((Math.atan2(dy, dx) - mean) / quarter);
          nx = Math.cos(mean + steps * quarter);
          ny = Math.sin(mean + steps * quarter);
        }
        const middle = ((p.x + q.x) / 2) * nx + ((p.y + q.y) / 2) * ny;
        trim(nx, ny, middle - gap);
      });
      trim(-1, 0, 0);
      trim(1, 0, w);
      trim(0, -1, 0);
      trim(0, 1, h);
      if (poly.length < 3) return null;
      let area = 0;
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length];
        area += a[0] * b[1] - b[0] * a[1];
      });
      if (Math.abs(area) / 2 < s * s * 0.1) return null;
      // Nipper cuts are never quite straight.
      const rough = [];
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length],
          t = 0.3 + 0.4 * r(20 + i),
          x = a[0] + (b[0] - a[0]) * t,
          y = a[1] + (b[1] - a[1]) * t,
          pull = (r(40 + i) * s * 0.07) / (Math.hypot(p.x - x, p.y - y) || 1);
        rough.push(a, [x + (p.x - x) * pull, y + (p.y - y) * pull]);
      });

      // The colour most of the piece sits on.
      const votes = new Map();
      for (const [u, v] of [
        [0, 0],
        [0, 0],
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const gx = Math.max(
            0,
            Math.min(W - 1, ((p.x + u * s * 0.22) / FINE) | 0),
          ),
          gy = Math.max(0, Math.min(H - 1, ((p.y + v * s * 0.22) / FINE) | 0)),
          k = idx[gy * W + gx];
        votes.set(k, (votes.get(k) || 0) + 1);
      }
      const k = [...votes].sort((a, b) => b[1] - a[1])[0][0];
      if (k < 0) return null;
      const [L, A, B] = lab[k],
        chroma = Math.hypot(A, B);
      let colour = pal[k].map(Effects.linear),
        kind = chroma < 0.06 ? "stone" : "glass";
      if (r(60) > 0.78) kind = kind === "stone" ? "glass" : "stone";
      if (p.row === 1) {
        kind = "stone";
        colour = [42, 38, 36].map(Effects.linear);
      }
      const warm = L > 0.66 && B > 0.11 && A > -0.02 && A < 0.1;
      if (p.row === 2 || (!p.row && warm && r(61) > 0.45)) kind = "gold";
      return {
        points: rough.map(([x, y]) => [x / FINE, y / FINE]),
        kind,
        colour,
        value: 0.86 + 0.28 * r(62),
        tilt: [(r(63) - 0.5) * 0.2, (r(64) - 0.5) * 0.2],
        u: r(65),
        v: r(66),
        cos: c,
        sin: sn,
      };
    }
  }

  /* ---- lighting them ---- */

  const laid = new WeakMap();
  const L = [-0.47, -0.6, 0.65],
    Hn = (() => {
      const v = [L[0], L[1], L[2] + 1],
        n = Math.hypot(...v);
      return v.map((x) => x / n);
    })();
  const GOLD = [0.78, 0.5, 0.12];

  function draw(ctx, grid, cw) {
    if (!surfaces) return;
    let pieces = laid.get(grid);
    if (!pieces) laid.set(grid, (pieces = lay(grid)));
    const { width, height } = ctx.canvas,
      image = ctx.createImageData(width, height),
      data = image.data,
      { size } = surfaces,
      unit = S * cw; // one piece, in canvas pixels
    const fine = Math.max(1, unit / 70);

    // Grout: lime mortar with a gritty face.
    const grit = surfaces.stone,
      mortar = [150, 138, 118].map(Effects.linear);
    for (let y = 0; y < height; y++) {
      const row = (((y / fine) | 0) % size) * size;
      for (let x = 0; x < width; x++) {
        const t = (row + (((x / fine) | 0) % size)) * 4,
          light =
            0.55 +
            0.55 * (grit[t + 2] / 255) +
            (grit[t] - 128) * -0.0022 +
            (grit[t + 1] - 128) * 0.0028,
          i = (y * width + x) * 4;
        data[i] = Effects.srgb(mortar[0] * light);
        data[i + 1] = Effects.srgb(mortar[1] * light);
        data[i + 2] = Effects.srgb(mortar[2] * light);
        data[i + 3] = 255;
      }
    }

    const shapes = pieces.map((p) => {
      const pts = p.points.map(([x, y]) => [x * cw, y * cw]),
        xs = pts.map((q) => q[0]),
        ys = pts.map((q) => q[1]),
        edges = pts.map((a, i) => {
          const b = pts[(i + 1) % pts.length],
            dx = b[0] - a[0],
            dy = b[1] - a[1],
            len2 = dx * dx + dy * dy || 1,
            len = Math.sqrt(len2);
          return [a[0], a[1], dx, dy, 1 / len2, dy / len, -dx / len];
        });
      return {
        p,
        edges,
        x0: Math.max(0, Math.floor(Math.min(...xs))),
        x1: Math.min(width - 1, Math.ceil(Math.max(...xs))),
        y0: Math.max(0, Math.floor(Math.min(...ys))),
        y1: Math.min(height - 1, Math.ceil(Math.max(...ys))),
      };
    });

    // Signed distance to the outline, positive inside.
    let outX = 0,
      outY = 0;
    const depth = (edges, x, y) => {
      let inside = false,
        best = 1e12;
      for (let e = 0; e < edges.length; e++) {
        const q = edges[e],
          rx = x - q[0],
          ry = y - q[1];
        let t = (rx * q[2] + ry * q[3]) * q[4];
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = rx - q[2] * t,
          ey = ry - q[3] * t,
          d2 = ex * ex + ey * ey;
        if (d2 < best) {
          best = d2;
          outX = q[5];
          outY = q[6];
        }
        if (ry > 0 !== ry - q[3] > 0 && rx < (q[2] * ry) / q[3])
          inside = !inside;
      }
      return inside ? Math.sqrt(best) : -Math.sqrt(best);
    };

    // Each piece stands proud of the mortar and shades it.
    const sx = unit * 0.07,
      sy = unit * 0.1,
      shaded = new Uint8Array(width * height);
    for (const s of shapes)
      for (let y = s.y0; y < Math.min(height, s.y1 + sy + 1); y++)
        for (let x = s.x0; x < Math.min(width, s.x1 + sx + 1); x++) {
          const at = y * width + x;
          if (shaded[at] || depth(s.edges, x + 0.5 - sx, y + 0.5 - sy) < 0)
            continue;
          shaded[at] = 1;
          data[at * 4] *= 0.56;
          data[at * 4 + 1] *= 0.55;
          data[at * 4 + 2] *= 0.54;
        }

    const bevel = unit * 0.14,
      texel = 130 / unit;
    for (const { p, edges, x0, x1, y0, y1 } of shapes) {
      // Gold hides beneath a skin of glass, so it takes the smoother edge.
      const map = surfaces[p.kind],
        stone = p.kind === "stone",
        gold = p.kind === "gold",
        strength = stone ? 0.72 : gold ? 0.75 : 0.9,
        ou = p.u * size,
        ov = p.v * size,
        base = p.colour;
      // Colour within one piece is never perfectly even.
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          let d = depth(edges, x + 0.5, y + 0.5);
          if (d < -unit * 0.05) continue;
          const dx = (x - x0) * texel,
            dy = (y - y0) * texel;
          let tu = (ou + dx * p.cos + dy * p.sin) % size,
            tv = (ov - dx * p.sin + dy * p.cos) % size;
          if (tu < 0) tu += size;
          if (tv < 0) tv += size;
          const t = ((tv | 0) * size + (tu | 0)) * 4,
            tone = map[t + 2] / 255;
          // A chipped outline.
          d += (grit[t + 2] - 128) * unit * (stone ? 0.0005 : 0.00022);
          if (d <= -0.5) continue;
          let nx = (map[t] / 127.5 - 1) * strength + p.tilt[0],
            ny = -(map[t + 1] / 127.5 - 1) * strength + p.tilt[1];
          if (d < bevel) {
            const k = 1 - Math.max(0, d) / bevel;
            nx += outX * k * k * (stone ? 1.0 : 1.35);
            ny += outY * k * k * (stone ? 1.0 : 1.35);
          }
          const nl = 1 / Math.sqrt(nx * nx + ny * ny + 1);
          nx *= nl;
          ny *= nl;
          const lambert = Math.max(0, nx * L[0] + ny * L[1] + nl * L[2]),
            half = Math.max(0, nx * Hn[0] + ny * Hn[1] + nl * Hn[2]);
          let r, g, b;
          if (gold) {
            const h2 = half * half,
              h8 = h2 * h2 * h2 * h2,
              sheen = 0.2 + 0.5 * lambert + 1.25 * h8 * h2,
              glint = h8 * h8 * h8 * h8 * 0.7,
              patchy = 0.75 + 0.5 * tone;
            r = GOLD[0] * sheen * patchy * p.value + glint;
            g = GOLD[1] * sheen * patchy * p.value + glint * 0.86;
            b = GOLD[2] * sheen * patchy * p.value + glint * 0.45;
          } else {
            const diffuse =
              (0.3 + (0.7 * lambert) / L[2]) *
              p.value *
              (stone ? 0.72 + 0.56 * tone : 0.72 + 0.56 * tone);
            const h2 = half * half,
              h8 = h2 * h2 * h2 * h2,
              shine = stone
                ? h8 * h8 * 0.025
                : h8 * h8 * h8 * h8 * h8 * 0.55 + h8 * 0.045;
            r = base[0] * diffuse + shine;
            g = base[1] * diffuse + shine;
            b = base[2] * diffuse + shine;
          }
          const a = d >= 0.5 ? 1 : d + 0.5,
            i = (y * width + x) * 4;
          data[i] += (Effects.srgb(r) - data[i]) * a;
          data[i + 1] += (Effects.srgb(g) - data[i + 1]) * a;
          data[i + 2] += (Effects.srgb(b) - data[i + 2]) * a;
        }
    }
    // One lamp, high on the left, falling across the whole panel.
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const fall = 1.07 - 0.17 * ((x / width) * 0.45 + (y / height) * 0.55),
          i = (y * width + x) * 4;
        data[i] *= fall;
        data[i + 1] *= fall;
        data[i + 2] *= fall;
      }
    ctx.putImageData(image, 0, 0);
  }

  return { load, draw };
})();

Effects.add({
  id: "mosaic",
  name: "Mosaic",
  sample: "frog",
  across: "Pieces across",
  cells: [36, 68, 120],
  wallCells: 44,
  colors: 32,
  oversample: 3,
  width: 3600,
  ready: () => Mosaic.load(),
  draw: Mosaic.draw,
});
