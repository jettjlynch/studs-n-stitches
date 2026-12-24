// Loads photos and turns them into colour grids in a worker, so the page stays
// responsive. A "photo" is { id, canvas, width, height }.
"use strict";
const Photos = (() => {
  const SIZE = 900, // longest side the engine samples
    TALLEST = 4; // height over width; more would make huge canvases
  const DEFAULTS = {
    palette: "auto",
    clean: true,
    dither: false,
    edges: 0.6,
    vivid: 1,
    contrast: 1,
    sat: 1,
    gamma: 1,
    levels: false,
    square: false,
    bg: false,
  };
  const jobs = new Map(),
    sent = new Map(), // source key -> tone settings
    store = new Map(); // sources held on the page when there is no worker
  let worker = null,
    nextId = 0,
    nextPhoto = 0;

  // Answers one message with the engine's globals. Runs in the worker, or on
  // the page if the worker cannot start.
  function serve(store, message) {
    if (message.forget) {
      for (const key of [...store.keys()])
        if (key.startsWith(message.forget)) store.delete(key);
      return;
    }
    if (message.src)
      store.set(message.key, {
        src: message.src,
        cache: { key: "", grid: null },
      });
    const held = store.get(message.key);
    src = held.src;
    cache = held.cache;
    let grid = pixelate(message.o);
    if (grid && message.cut) {
      // Clear the background connected to the border, as the engine does.
      const g = gridFor(message.o.cells, message.o.square),
        { lab, alpha } = cellColours(g, message.o.edges, message.o.clean),
        out = floodBg(lab, alpha, g.W, g.H, 0.09),
        idx = new Int16Array(grid.idx);
      for (let i = 0; i < idx.length; i++) if (out[i]) idx[i] = -1;
      grid = { ...grid, idx };
    }
    held.cache = cache;
    return grid;
  }

  function answer({ id, grid, error }) {
    const job = jobs.get(id);
    jobs.delete(id);
    if (grid) job?.resolve(grid);
    else job?.reject(Error(error || "That photo has nothing to draw."));
  }
  function post(message) {
    if (worker) return worker.postMessage(message);
    setTimeout(() => {
      try {
        const grid = serve(store, message);
        if (!message.forget) answer({ id: message.id, grid });
      } catch (error) {
        answer({ id: message.id, error: String(error) });
      }
    });
  }
  // Carry on without the worker, redoing whatever it had not answered.
  function abandonWorker() {
    if (!worker) return;
    worker.terminate();
    worker = null;
    sent.clear();
    const waiting = [...jobs.values()];
    jobs.clear();
    waiting.forEach((job) => job.run());
  }

  try {
    const address = URL.createObjectURL(
      new Blob(
        [
          ENGINE_WORKER_SOURCE +
            `
${serve}
const store = new Map();
onmessage = ({ data }) => {
  try {
    const grid = serve(store, data);
    if (!data.forget) postMessage({ id: data.id, grid });
  } catch (error) {
    postMessage({ id: data.id, error: String(error) });
  }
};`,
        ],
        { type: "text/javascript" },
      ),
    );
    worker = new Worker(address);
    worker.onmessage = ({ data }) => answer(data);
    worker.onerror = abandonWorker;
  } catch (error) {
    console.warn("Drawing without a worker.", error);
  }

  // Lift dark or flat photos.
  function autoTone(planes) {
    const n = planes.w * planes.h,
      step = Math.max(1, Math.floor(n / 20000)),
      light = [];
    for (let i = 0; i < n; i += step)
      if (planes.al[i] > 0.5) light.push(planes.pl[i] / planes.al[i]);
    if (light.length < 10) return {};
    light.sort((a, b) => a - b);
    const at = (f) => light[Math.floor(f * (light.length - 1))],
      mid = at(0.5);
    const tone = { levels: at(0.99) - at(0.01) < 0.88 || mid < 0.5 };
    if (mid < 0.5)
      tone.gamma = Math.min(1, Math.max(0.7, 0.7 + (mid - 0.3) * 1.5));
    return tone;
  }

  // Cells that are not square sample a copy of the photo stretched to suit.
  function prepare(photo, aspect) {
    const k = Math.min(1, SIZE / Math.max(photo.width, photo.height / aspect));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(photo.width * k));
    c.height = Math.max(1, Math.round((photo.height * k) / aspect));
    const x = c.getContext("2d", { willReadFrequently: true });
    x.imageSmoothingQuality = "high";
    x.drawImage(photo.canvas, 0, 0, c.width, c.height);
    setSource(c); // engine.js fills its src with OKLab planes
    const planes = src;
    src = srcCanvas = null;
    c.width = c.height = 0;
    return planes;
  }

  // The grid for one photo, at { cells, colors, palette } and a cell shape.
  // tone false keeps the photo's own colours: no lift for dark photos.
  // cut leaves the background transparent.
  function grid(
    photo,
    { cells, colors, palette },
    aspect = 1,
    tone = true,
    cut = false,
  ) {
    return new Promise((resolve, reject) => {
      const run = () => {
        const key = `${photo.id}|${aspect}`,
          message = { id: ++nextId, key, cut };
        if (!sent.has(key)) {
          message.src = prepare(photo, aspect);
          sent.set(key, autoTone(message.src));
        }
        message.o = {
          ...DEFAULTS,
          ...(tone ? sent.get(key) : {}),
          cells,
          colors,
          palette,
        };
        jobs.set(message.id, { resolve, reject, run });
        post(message);
      };
      run();
    });
  }

  function forget(photo) {
    for (const key of [...sent.keys()])
      if (key.startsWith(photo.id + "|")) sent.delete(key);
    post({ forget: photo.id + "|" });
  }

  function make(drawable) {
    let canvas = loadCanvasFrom(
      drawable,
      drawable.naturalWidth || drawable.width,
      drawable.naturalHeight || drawable.height,
    );
    const height = Math.min(canvas.height, canvas.width * TALLEST),
      trimmed = height < canvas.height;
    if (trimmed) {
      const middle = document.createElement("canvas");
      middle.width = canvas.width;
      middle.height = height;
      middle
        .getContext("2d")
        .drawImage(canvas, 0, Math.round((height - canvas.height) / 2));
      canvas = middle;
    }
    return {
      id: "p" + ++nextPhoto,
      canvas,
      width: canvas.width,
      height: canvas.height,
      trimmed,
    };
  }

  const sample = async (name) => make(await Assets.image(`samples/${name}`));

  // A file the visitor chose, turned the way its EXIF orientation says.
  async function fromFile(file) {
    if (!file.type.startsWith("image/"))
      throw Error("That is not an image I can open.");
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      const photo = make(bitmap);
      bitmap.close();
      return photo;
    } catch {
      // Some formats only open through an image element.
    }
    const image = new Image(),
      address = URL.createObjectURL(file);
    try {
      image.src = address;
      await image.decode();
      return make(image);
    } catch {
      throw Error("Could not read that photo. Try a JPG or PNG.");
    } finally {
      URL.revokeObjectURL(address);
    }
  }

  return { sample, fromFile, grid, forget };
})();
