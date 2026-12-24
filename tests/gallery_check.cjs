// Gallery wall, single-frame controls, photo loading (picker, drop, paste and
// EXIF rotation), worker fallbacks and cross-browser engine rendering checks.
// Usage: node tests/gallery_check.cjs <chromium|webkit> [screenshots-dir]
"use strict";

const path = require("path");
const {
  FIXTURES,
  IDS,
  ready,
  idle,
  open,
  openEffect,
  shut,
  setRange,
  setCells,
  overflow,
  fingerprint,
  takeDownload,
  decodePng,
  makeReferenceImage,
  runNodeEngine,
  makeTurnedJpeg,
  loadShapePhoto,
  runSuite,
} = require("./browser.cjs");

const kindOf = (url) => (url.startsWith("file:") ? "file" : "http");

// The front page shows only the gallery: effect names below the frames and
// icon action buttons that do not cover any name at the bottom of the page.
async function front(page, tag, ok) {
  const state = await page.evaluate(() => {
    const words = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement;
      const value = walker.currentNode.textContent.trim();
      const skip = el.closest("script, dialog, #note, .visually-hidden");
      if (value && !skip && el.checkVisibility()) words.push(value);
    }
    scrollTo(0, document.documentElement.scrollHeight);
    const boxes = [...document.querySelectorAll("#actions button")]
      .filter((b) => !b.hidden)
      .map((b) => b.getBoundingClientRect());
    const covered = [...document.querySelectorAll(".label")].some((label) => {
      const a = label.getBoundingClientRect();
      return boxes.some(
        (b) =>
          a.left < b.right &&
          a.right > b.left &&
          a.top < b.bottom &&
          a.bottom > b.top,
      );
    });
    const add = document.querySelector("#add").getBoundingClientRect();
    scrollTo(0, 0);
    return {
      words: words.join("|"),
      names: [...document.querySelectorAll(".label")]
        .map((e) => e.textContent)
        .join("|"),
      title: document.title,
      heading: document.querySelector("h1.visually-hidden")?.textContent,
      description: document.querySelector('meta[name="description"]').content,
      size: Math.min(add.width, add.height),
      inside: add.right <= innerWidth && add.bottom <= innerHeight,
      covered,
    };
  });
  ok(state.words === state.names, `${tag} only the names show: ${state.words}`);
  ok(state.title === "Studs n Stitches", `${tag} tab title`);
  ok(state.heading === "Studs n Stitches", `${tag} hidden heading`);
  ok(state.description.includes("Studs n Stitches"), `${tag} description`);
  ok(state.size >= 56 && state.inside, `${tag} add button ${state.size}`);
  ok(!state.covered, `${tag} action buttons clear the labels`);
  ok(
    (await page.getAttribute("#add", "aria-label")) === "Add your photo",
    `${tag} add button name`,
  );
  ok(await page.isHidden("#samples"), `${tag} no samples button yet`);
}

async function effects({ browser, engine, url, width, tmpDir, shot, ok }) {
  const tag = `${engine} ${kindOf(url)} ${width}`;
  console.log(tag);
  const { page, context, errors } = await open(browser, url, width);
  try {
    for (const id of IDS) {
      const p = await fingerprint(page, `.piece[data-effect="${id}"] canvas`);
      ok(p.colours > 20, `${tag} ${id} wall draws (${p.colours})`);
    }
    const font = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].map((f) => f.status).join();
    });
    ok(font === "loaded", `${tag} font ${font}`);
    ok((await overflow(page)) <= 0, `${tag} wall sideways`);
    await front(page, tag, ok);
    await shot(page, `${tag.replace(/ /g, "-")}.png`);

    for (const id of IDS) {
      await openEffect(page, id);
      const before = await fingerprint(page, "#big");
      ok(before.colours > 20, `${tag} ${id} opens`);
      ok((await overflow(page)) <= 0, `${tag} ${id} viewer sideways`);
      const controlsInside = await page.evaluate(() => {
        const shelf = document.querySelector("#shelf").getBoundingClientRect();
        return [...document.querySelectorAll("#shelf input, #shelf select")]
          .filter((el) => el.checkVisibility())
          .every((el) => {
            const r = el.getBoundingClientRect();
            return r.left >= shelf.left - 1 && r.right <= shelf.right + 1;
          });
      });
      ok(controlsInside, `${tag} ${id} shelf controls fit`);
      await setRange(page, "#colors", "6");
      await idle(page);
      const after = await fingerprint(page, "#big");
      ok(after.hash !== before.hash, `${tag} ${id} control changes it`);

      // Pixels saves at 8x by default; the other effects save at print size.
      const cells =
        id === "pixels" ? await page.$eval("#sizeValue", (e) => +e.value) : 0;
      const saved = await takeDownload(page, tmpDir, "#save");
      const size = await decodePng(page, saved.data);
      ok(
        cells ? size.w === cells * 8 : size.w > 1000 && size.h > 600,
        `${tag} ${id} saved PNG ${size.w}x${size.h}`,
      );
      ok(saved.name === `studs-n-stitches-${id}.png`, `${tag} ${id} file name`);
      await shut(page);
    }
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

async function behaviour({ browser, engine, url, ok }) {
  const tag = `${engine} behaviour`;
  console.log(tag);
  const { page, context, errors } = await open(browser, url, 1280);
  try {
    // Logarithmic size slider: range 16..320, one cell per arrow key, 64 colours.
    for (const id of ["pixels", "bricks"]) {
      await openEffect(page, id);
      const value = () => page.$eval("#sizeValue", (e) => +e.value);
      const start = await value();
      await page.focus("#size");
      await page.keyboard.press("ArrowRight");
      await idle(page);
      ok((await value()) === start + 1, `${tag} ${id} right arrow +1`);
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      await idle(page);
      ok((await value()) === start - 1, `${tag} ${id} left arrow -1`);
      await page.keyboard.press("Home");
      await idle(page);
      ok((await value()) === 16, `${tag} ${id} min 16 (${await value()})`);
      await page.keyboard.press("End");
      await idle(page);
      ok((await value()) === 320, `${tag} ${id} max 320`);
      await setRange(page, "#size", "500");
      await idle(page);
      ok((await value()) === 72, `${tag} ${id} midpoint is 72`);
      await setRange(page, "#colors", "64");
      await idle(page);
      ok(
        (await page.$eval("#colorsValue", (e) => +e.value)) === 64,
        `${tag} ${id} 64 colours`,
      );
      await shut(page);
    }

    // Show photo toggle and holding Space both reveal the original photo.
    await openEffect(page, "mosaic");
    const effectHash = (await fingerprint(page, "#big")).hash;
    const pressed = () => page.getAttribute("#compare", "aria-pressed");
    await page.click("#compare");
    ok((await pressed()) === "true", `${tag} compare button shows photo`);
    const photoHash = (await fingerprint(page, "#big")).hash;
    ok(photoHash !== effectHash, `${tag} photo differs from effect`);
    await page.click("#compare");
    ok((await pressed()) === "false", `${tag} compare button restores effect`);
    await page.focus("#title");
    await page.keyboard.down("Space");
    ok((await pressed()) === "true", `${tag} space down shows photo`);
    ok(
      (await fingerprint(page, "#big")).hash === photoHash,
      `${tag} space draws original photo`,
    );
    await page.keyboard.up("Space");
    ok((await pressed()) === "false", `${tag} space up restores`);
    await page.keyboard.down("Space");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    ok((await pressed()) === "false", `${tag} window blur releases space`);
    await page.keyboard.up("Space");

    // Arrow keys and horizontal swipes step between frames unless zoomed.
    const title = () => page.textContent("#title");
    await page.keyboard.press("ArrowRight");
    await idle(page);
    ok((await title()) === "Fuse beads", `${tag} right arrow moves on`);
    await page.keyboard.press("ArrowLeft");
    await idle(page);
    ok((await title()) === "Mosaic", `${tag} left arrow moves back`);
    await page.keyboard.press("ArrowRight");
    await idle(page);

    const box = await page.locator("#stage").boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2 + 100, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 100, y, { steps: 4 });
    await page.mouse.up();
    await idle(page);
    ok((await title()) === "Cross-stitch", `${tag} swipe moves on`);

    if (engine === "chromium") {
      const session = await context.newCDPSession(page);
      await session.send("Emulation.setPageScaleFactor", {
        pageScaleFactor: 2,
      });
      await page.waitForTimeout(300);
      ok(
        (await page.evaluate(() => visualViewport.scale)) > 1.5,
        `${tag} page really zoomed`,
      );
    } else {
      await page.evaluate(() => {
        Object.defineProperty(visualViewport, "scale", {
          value: 2,
          configurable: true,
        });
        visualViewport.dispatchEvent(new Event("resize"));
      });
    }
    const stageTouch = await page.$eval(
      "#stage",
      (e) => getComputedStyle(e).touchAction,
    );
    ok(stageTouch === "auto", `${tag} zoomed stage pans`);
    // Dispatched directly because page zoom shifts screen hit coordinates.
    await page.$eval("#stage", (e) => {
      const send = (type, x) =>
        e.dispatchEvent(
          new PointerEvent(type, {
            clientX: x,
            isPrimary: true,
            bubbles: true,
          }),
        );
      send("pointerdown", 400);
      send("pointerup", 100);
    });
    await idle(page);
    ok((await title()) === "Cross-stitch", `${tag} no swipe while zoomed`);
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

async function files({ browser, engine, url, tmpDir, ok }) {
  const tag = `${engine} files ${kindOf(url)}`;
  console.log(tag);
  const { page, context, errors } = await open(browser, url, 1280);
  try {
    await page.setInputFiles("#file", {
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("hello"),
    });
    await page.waitForSelector("#note.on");
    ok(
      (await page.textContent("#note")) === "That is not an image I can open.",
      `${tag} not an image`,
    );

    await page.setInputFiles("#file", {
      name: "broken.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("not a jpeg"),
    });
    await page.waitForFunction(() =>
      document.querySelector("#note").textContent.startsWith("Could not read"),
    );
    ok(true, `${tag} broken image`);
    errors.length = 0; // browsers may log failed image decoding to console

    // 600x400 JPEG with EXIF Orientation 6 displays as 400x600 (ratio 2/3).
    const turned = await makeTurnedJpeg(page);
    await page.setInputFiles("#file", {
      name: "turned.jpg",
      mimeType: "image/jpeg",
      buffer: turned,
    });
    await page.waitForSelector("#samples:not([hidden])");
    await ready(page);
    ok(
      (await page.getAttribute("#add", "aria-label")) === "Change photo",
      `${tag} add button becomes change`,
    );
    const sizes = await page.$$eval("#actions button", (all) =>
      all.map((b) => b.getBoundingClientRect().width),
    );
    ok(sizes[0] < sizes[1], `${tag} samples button is smaller`);
    const picked = await fingerprint(
      page,
      '.piece[data-effect="pixels"] canvas',
    );
    ok(
      Math.abs(picked.ratio - 2 / 3) < 0.03,
      `${tag} EXIF ratio ${picked.ratio}`,
    );

    await openEffect(page, "bricks");
    const saved = await takeDownload(page, tmpDir, "#save");
    ok(
      saved.name === "studs-n-stitches-bricks.png" && saved.data.length > 1000,
      `${tag} saves own photo`,
    );
    await shut(page);

    await page.click("#samples");
    await ready(page);
    ok(await page.isHidden("#samples"), `${tag} back to samples`);

    // Drag-and-drop loads the photo and matches the file picker.
    const dragHandled = await page.evaluate(() => {
      const over = new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(over);
      return over.defaultPrevented;
    });
    ok(dragHandled, `${tag} dragover prevented`);

    const turnedBase64 = turned.toString("base64");
    await page.evaluate((base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], "dropped.jpg", { type: "image/jpeg" }));
      window.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    }, turnedBase64);
    await page.waitForSelector("#samples:not([hidden])");
    await ready(page);
    const dropped = await fingerprint(
      page,
      '.piece[data-effect="pixels"] canvas',
    );
    ok(dropped.hash === picked.hash, `${tag} drop matches picker`);

    await page.click("#samples");
    await ready(page);
    ok(await page.isHidden("#samples"), `${tag} reset before paste`);

    // Pasting an image file loads it onto the wall identically.
    await page.evaluate((base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], "pasted.jpg", { type: "image/jpeg" }));
      let event;
      try {
        event = new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
        });
      } catch {}
      if (!event?.clipboardData?.files?.length) {
        event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: dt });
      }
      window.dispatchEvent(event);
    }, turnedBase64);
    await page.waitForSelector("#samples:not([hidden])");
    await ready(page);
    const pasted = await fingerprint(
      page,
      '.piece[data-effect="pixels"] canvas',
    );
    ok(pasted.hash === picked.hash, `${tag} paste matches picker`);

    // Replacing the visitor's photo keeps chosen controls intact.
    await openEffect(page, "pixels");
    await setRange(page, "#colors", "10");
    await idle(page);
    await page.selectOption("#palette", "mint");
    await idle(page);
    await shut(page);
    await page.setInputFiles("#file", path.join(FIXTURES, "sunset.png"));
    await page.waitForFunction(() => pieces[1].photo?.width === 256);
    await ready(page);
    await openEffect(page, "pixels");
    ok(
      (await page.$eval("#colorsValue", (e) => +e.value)) === 10 &&
        (await page.$eval("#palette", (e) => e.value)) === "mint",
      `${tag} replacing photo keeps settings`,
    );
    await shut(page);

    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

// Photos that once broke the wall: nothing in them, or far taller than wide.
async function oddPhotos({ browser, engine, url, width, ok }) {
  const tag = `${engine} odd photos ${width}`;
  console.log(tag);
  const { page, context, errors } = await open(browser, url, width);
  const blank = async (w, h) =>
    Buffer.from(
      await page.evaluate(
        ([w, h]) => {
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          return c.toDataURL("image/png").split(",")[1];
        },
        [w, h],
      ),
      "base64",
    );
  try {
    const before = await fingerprint(
      page,
      '.piece[data-effect="pixels"] canvas',
    );
    await page.setInputFiles("#file", {
      name: "empty.png",
      mimeType: "image/png",
      buffer: await blank(64, 64),
    });
    await page.waitForSelector("#note.on");
    ok(
      (await page.textContent("#note")) === "That photo has nothing to draw.",
      `${tag} empty photo explained`,
    );
    const after = await fingerprint(
      page,
      '.piece[data-effect="pixels"] canvas',
    );
    ok(
      after.hash === before.hash &&
        (await page.$$(".piece.waiting")).length === 0 &&
        (await page.isHidden("#samples")),
      `${tag} empty photo leaves the wall alone`,
    );
    errors.length = 0; // the refusal may be logged

    await loadShapePhoto(page, 390, 3900);
    ok(
      (await page.textContent("#note")).includes("very tall"),
      `${tag} trimming explained`,
    );
    ok(
      await page.evaluate(() =>
        pieces.every((p) => p.photo.height === p.photo.width * 4),
      ),
      `${tag} tall photo keeps its middle`,
    );
    for (const id of IDS) {
      await openEffect(page, id);
      const over = await page.evaluate(() => {
        const picture = document.querySelector("#big").getBoundingClientRect(),
          stage = document.querySelector("#stage").getBoundingClientRect();
        return picture.top < stage.top || picture.bottom > stage.bottom;
      });
      ok(!over, `${tag} ${id} tall photo fits the stage`);
      await shut(page);
    }
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

async function fallback({ browser, engine, url, kind, ok }) {
  const tag = `${engine} worker ${kind} ${kindOf(url)}`;
  console.log(tag);
  const init =
    kind === "throws"
      ? "window.Worker = function () { throw new Error('blocked'); };"
      : `window.Worker = function () {
           const w = { postMessage() {}, terminate() {} };
           setTimeout(() => w.onerror(new Event('error')), 1500);
           return w;
         };`;
  const { page, context, errors } = await open(browser, url, 390, init);
  try {
    for (const id of IDS)
      ok(
        (await fingerprint(page, `.piece[data-effect="${id}"] canvas`))
          .colours > 20,
        `${tag} ${id} draws`,
      );
    await openEffect(page, "pixels");
    const before = await fingerprint(page, "#big");
    await setRange(page, "#colors", "4");
    await idle(page);
    ok(
      (await fingerprint(page, "#big")).hash !== before.hash,
      `${tag} redraws`,
    );
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

// Compare browser rendering against the shared engine reference so Chromium and
// WebKit agree on output, and check rapid control sweeps keep every pixel cell
// crisp and the frame steady.
async function rendering({ browser, engine, fileUrl, httpUrl, ok }) {
  const tag = `${engine} rendering`;
  console.log(tag);
  const reference = makeReferenceImage();
  const cases = [
    { cells: 32, colors: 8, palette: "sunset" },
    { cells: 48, colors: 12, palette: "mint" },
    { cells: 64, colors: 16, palette: "pico8" },
    { cells: 24, colors: 4, palette: "mono" },
  ];
  const digestsByKind = {};

  for (const url of [fileUrl, httpUrl]) {
    const kind = kindOf(url);
    const { page, context, errors } = await open(browser, url, 1280);
    try {
      await page.setInputFiles("#file", {
        name: "reference.png",
        mimeType: "image/png",
        buffer: reference.png,
      });
      await page.waitForSelector("#samples:not([hidden])");
      await ready(page);
      await openEffect(page, "pixels");

      const digests = [];
      for (const item of cases) {
        const expected = runNodeEngine(reference, item);
        await setCells(page, item.cells);
        await setRange(page, "#colors", String(item.colors));
        await idle(page);
        await page.selectOption("#palette", item.palette);
        await idle(page);
        const actual = await page.evaluate(() => {
          const g = pieces.find((p) => p.effect.id === "pixels").grid;
          return { W: g.W, H: g.H, idx: Array.from(g.idx), pal: g.pal };
        });
        ok(
          actual.W === expected.W && actual.H === expected.H,
          `${tag} ${kind} ${item.palette} grid ${actual.W}x${actual.H}`,
        );
        let diff = 0;
        for (let i = 0; i < expected.idx.length; i++) {
          const a = actual.pal[actual.idx[i]] || [-1, -1, -1];
          const b = expected.pal[expected.idx[i]] || [-1, -1, -1];
          if (
            Math.abs(a[0] - b[0]) > 1 ||
            Math.abs(a[1] - b[1]) > 1 ||
            Math.abs(a[2] - b[2]) > 1
          )
            diff++;
        }
        const limit = Math.max(1, Math.floor(0.004 * expected.idx.length));
        ok(
          diff <= limit,
          `${tag} ${kind} ${item.palette} matches engine (${diff}/${expected.idx.length})`,
        );
        digests.push(
          actual.idx.map((k) => (actual.pal[k] || []).join(",")).join(";"),
        );
      }
      digestsByKind[kind] = digests.join("|");

      if (kind === "file") {
        // Rapidly sweep sliders and all 12 palettes without waiting between
        // queued events, then verify frame stability and solid cell pixels.
        const sweep = await page.evaluate(async () => {
          const waitIdle = async () => {
            await new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            );
            const start = performance.now();
            while (
              document.querySelector("#viewer").classList.contains("busy")
            ) {
              if (performance.now() - start > 20000)
                throw Error("render did not settle");
              await new Promise((r) => setTimeout(r, 15));
            }
            await new Promise((r) => requestAnimationFrame(r));
          };
          const stage = document.querySelector("#stage");
          const big = document.querySelector("#big");
          const frameBox = big.parentElement.getBoundingClientRect();
          const stageBox = stage.getBoundingClientRect();
          const baseCss = [big.clientWidth, big.clientHeight];
          const size = document.querySelector("#size");
          const colors = document.querySelector("#colors");
          const palette = document.querySelector("#palette");
          const bad = [];
          let steps = 0;

          function checkCanvas(label) {
            const s = stage.getBoundingClientRect();
            const f = big.parentElement.getBoundingClientRect();
            if (
              Math.abs(s.x - stageBox.x) > 0.5 ||
              Math.abs(s.y - stageBox.y) > 0.5 ||
              Math.abs(s.width - stageBox.width) > 0.5 ||
              Math.abs(s.height - stageBox.height) > 0.5 ||
              Math.abs(f.width - frameBox.width) > 0.5 ||
              Math.abs(f.height - frameBox.height) > 0.5 ||
              big.clientWidth !== baseCss[0] ||
              big.clientHeight !== baseCss[1]
            ) {
              bad.push(`${label}: frame moved or resized`);
              return;
            }
            const grid = pieces.find((p) => p.effect.id === "pixels").grid;
            const cw = big.width / grid.W;
            const data = big
              .getContext("2d")
              .getImageData(0, 0, big.width, big.height).data;
            for (let gy = 0; gy < grid.H; gy++) {
              const y0 = Math.round(gy * cw);
              const y1 = Math.round((gy + 1) * cw);
              for (let gx = 0; gx < grid.W; gx++) {
                const x0 = Math.round(gx * cw);
                const x1 = Math.round((gx + 1) * cw);
                if (x1 <= x0 || y1 <= y0) continue;
                const k = grid.idx[gy * grid.W + gx];
                const want = k < 0 ? [0, 0, 0, 0] : [...grid.pal[k], 255];
                const base = (y0 * big.width + x0) * 4;
                if (
                  Math.abs(data[base] - want[0]) > 1 ||
                  Math.abs(data[base + 1] - want[1]) > 1 ||
                  Math.abs(data[base + 2] - want[2]) > 1 ||
                  data[base + 3] !== want[3]
                ) {
                  bad.push(`${label}: cell ${gx},${gy} colour mismatch`);
                  return;
                }
                for (let py = y0; py < y1; py++)
                  for (let px = x0; px < x1; px++) {
                    const o = (py * big.width + px) * 4;
                    if (
                      data[o] !== data[base] ||
                      data[o + 1] !== data[base + 1] ||
                      data[o + 2] !== data[base + 2] ||
                      data[o + 3] !== data[base + 3]
                    ) {
                      bad.push(
                        `${label}: cell ${gx},${gy} bled at ${px},${py}`,
                      );
                      return;
                    }
                  }
              }
            }
          }

          const fire = (el, v, type = "input") => {
            el.value = v;
            el.dispatchEvent(new Event(type, { bubbles: true }));
          };
          for (let round = 0; round < 12; round++) {
            for (let k = 1; k <= 4; k++)
              fire(size, (round * 137 + k * 211) % 1001);
            if (round % 3 === 0) fire(colors, 2 + ((round * 11) % 63));
            await waitIdle();
            checkCanvas("sweep " + round);
            steps++;
          }
          const paletteLooks = new Set();
          const fixedCells = document.querySelector("#sizeValue").value;
          const fixedColors = document.querySelector("#colorsValue").value;
          const options = [...palette.options].map((o) => o.value);
          for (const name of options) {
            fire(palette, name, "change");
            await waitIdle();
            checkCanvas("palette " + name);
            paletteLooks.add(big.toDataURL());
            steps++;
          }
          const keptControls =
            document.querySelector("#sizeValue").value === fixedCells &&
            document.querySelector("#colorsValue").value === fixedColors;
          for (const endpoint of [0, 1000, 500, 1000, 0]) {
            fire(size, endpoint);
            await waitIdle();
            checkCanvas("end " + endpoint);
            steps++;
          }
          return {
            steps,
            bad,
            optionCount: options.length,
            uniquePalettes: paletteLooks.size,
            keptControls,
          };
        });
        ok(
          sweep.optionCount === 12 && sweep.uniquePalettes === 12,
          `${tag} all 12 palettes render distinctly (${sweep.uniquePalettes})`,
        );
        ok(sweep.keptControls, `${tag} palette changes keep size and colours`);
        ok(
          !sweep.bad.length,
          `${tag} rapid sweep solid cells: ${sweep.bad.join(" | ")}`,
        );
      }

      ok(!errors.length, `${tag} ${kind} errors: ${errors.join(" | ")}`);
    } finally {
      await context.close();
    }
  }
  ok(
    digestsByKind.file === digestsByKind.http,
    `${tag} file and http produce identical grids`,
  );
}

runSuite(
  "gallery_check.cjs",
  ({ browser, engine, fileUrl, httpUrl, urls, tmpDir, shot, ok }) => {
    const steps = [];
    for (const url of urls) {
      const kind = kindOf(url);
      for (const width of [390, 1280, 1920]) {
        steps.push([
          `${kind} ${width}`,
          () => effects({ browser, engine, url, width, tmpDir, shot, ok }),
        ]);
      }
      steps.push([
        `files ${kind}`,
        () => files({ browser, engine, url, tmpDir, ok }),
      ]);
      for (const workerKind of ["throws", "errors"]) {
        steps.push([
          `worker ${workerKind} ${kind}`,
          () => fallback({ browser, engine, url, kind: workerKind, ok }),
        ]);
      }
    }
    steps.push([
      "behaviour",
      () => behaviour({ browser, engine, url: fileUrl, ok }),
    ]);
    for (const width of [390, 1280]) {
      steps.push([
        `odd photos ${width}`,
        () => oddPhotos({ browser, engine, url: fileUrl, width, ok }),
      ]);
    }
    steps.push([
      "rendering",
      () => rendering({ browser, engine, fileUrl, httpUrl, ok }),
    ]);
    return steps;
  },
);
