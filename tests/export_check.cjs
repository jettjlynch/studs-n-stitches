// Export options, Pixels PNG scales/SVG/transparency, Bricks sizes/limits/
// vibrance/cancellation/material lighting, Copy and Share stand-ins, Mac app
// bridge and dialog keyboard focus.
// Usage: node tests/export_check.cjs <chromium|webkit> [screenshots-dir]
"use strict";

const {
  IDS,
  idle,
  open,
  openEffect,
  shut,
  openSheet,
  closeSheet,
  setRange,
  setCells,
  text,
  number,
  takeDownload,
  pngHeader,
  decodePng,
  parseSvg,
  makeTurnedJpeg,
  loadShapePhoto,
  runSuite,
} = require("./browser.cjs");

const kindOf = (url) => (url.startsWith("file:") ? "file" : "http");
const sizeLabel = (page) => text(page, "#pixelSize");

// Every effect: the Options sheet shows the exact dimensions that Save writes.
async function everyEffect({ browser, engine, url, width, tmpDir, shot, ok }) {
  const tag = `${engine} ${kindOf(url)} ${width}`;
  console.log(tag);
  const { page, context, errors } = await open(browser, url, width);
  try {
    for (const id of IDS) {
      await openEffect(page, id);
      await openSheet(page);
      const shown = await sizeLabel(page);
      ok(/^\d+ × \d+ px$/.test(shown), `${tag} ${id} shows a size (${shown})`);
      ok(await page.isVisible("#copy"), `${tag} ${id} has Copy`);
      ok(
        (await page.isVisible("#formats")) === (id === "pixels"),
        `${tag} ${id} file types`,
      );
      ok(
        (await page.isVisible("#brickSizes")) === (id === "bricks"),
        `${tag} ${id} brick sizes`,
      );
      ok(
        (await page.isVisible("#transparentRow")) ===
          (id === "bricks" || id === "pixels"),
        `${tag} ${id} transparency offered`,
      );
      const wide = await page.$eval(
        "#options",
        (e) => e.scrollWidth - e.clientWidth,
      );
      ok(wide <= 0, `${tag} ${id} sheet sideways`);
      if (id === "bricks" || id === "pixels")
        await shot(page, `${engine}-${kindOf(url)}-${width}-${id}.png`);
      const file = await takeDownload(page, tmpDir);
      const size = await decodePng(page, file.data);
      ok(shown === `${size.w} × ${size.h} px`, `${tag} ${id} saved size`);
      ok(file.name === `studs-n-stitches-${id}.png`, `${tag} ${id} name`);
      await closeSheet(page);
      ok(
        (await page.isVisible("#vibranceRow")) === (id === "bricks"),
        `${tag} ${id} vibrance slider`,
      );
      await shut(page);
    }
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

async function pixels({ browser, engine, url, tmpDir, ok }) {
  const tag = `${engine} pixels ${kindOf(url)}`;
  console.log(tag);
  const { page, context, errors, downloads } = await open(browser, url, 1280);
  try {
    await loadShapePhoto(page, 400, 300);
    await openEffect(page, "pixels");
    const W = await number(page, "#sizeValue");
    const H = Math.round((W * 3) / 4);

    // One tap saves an opaque 8x PNG by default.
    let size = await decodePng(
      page,
      (await takeDownload(page, tmpDir, "#save")).data,
    );
    ok(size.w === W * 8 && size.h === H * 8, `${tag} one tap 8x ${size.w}`);
    ok(size.corner === 255, `${tag} opaque by default`);

    await openSheet(page);
    ok(
      (await page.getAttribute('#scales [data-value="8"]', "aria-pressed")) ===
        "true",
      `${tag} 8x is the default`,
    );
    for (const scale of [1, 4]) {
      await page.click(`#scales [data-value="${scale}"]`);
      size = await decodePng(page, (await takeDownload(page, tmpDir)).data);
      ok(size.w === W * scale && size.h === H * scale, `${tag} ${scale}x`);
    }
    await page.click('#scales [data-value="custom"]');
    for (const scale of [1, 3, 32]) {
      await page.fill("#customScale", String(scale));
      const file = pngHeader((await takeDownload(page, tmpDir)).data);
      ok(
        file.w === W * scale && file.h === H * scale,
        `${tag} custom ${scale}`,
      );
    }
    for (const bad of ["0", "33", "2.5", ""]) {
      await page.fill("#customScale", bad);
      const before = downloads.length;
      await page.click("#sheetSave");
      await page.waitForTimeout(300);
      ok(
        (await text(page, "#status")) ===
          "Choose a whole number from 1 to 32." && downloads.length === before,
        `${tag} custom "${bad}" refused`,
      );
    }

    await page.click('#scales [data-value="8"]');
    await page.check("#transparent");
    size = await decodePng(page, (await takeDownload(page, tmpDir)).data);
    ok(size.corner === 0 && size.middle === 255, `${tag} transparent PNG`);

    await page.click('#formats [data-value="svg"]');
    ok((await text(page, "#sheetSave")) === "Save SVG", `${tag} SVG label`);
    const clear = await takeDownload(page, tmpDir);
    let svg = await parseSvg(page, clear.data);
    ok(clear.name === "studs-n-stitches-pixels.svg", `${tag} SVG name`);
    ok(
      svg.root === "svg" && !svg.bad && svg.w === W * 8 && svg.h === H * 8,
      `${tag} SVG size ${svg.w}x${svg.h}`,
    );
    ok(
      !svg.hasImage && svg.rects > 0 && svg.rects < W * H && svg.fills > 1,
      `${tag} SVG merges vector runs`,
    );
    ok(!svg.corner, `${tag} transparent SVG leaves the corner empty`);
    await page.uncheck("#transparent");
    svg = await parseSvg(page, (await takeDownload(page, tmpDir)).data);
    ok(svg.corner, `${tag} opaque SVG fills the corner`);
    await closeSheet(page);
    ok((await text(page, "#save")) === "Save SVG", `${tag} shelf says SVG`);

    // Other effects keep PNG while Pixels remembers SVG.
    await page.click("#prev");
    await idle(page);
    ok((await text(page, "#save")) === "Save PNG", `${tag} Bricks says PNG`);
    await page.click("#next");
    await idle(page);
    ok(
      (await text(page, "#save")) === "Save SVG",
      `${tag} Pixels keeps SVG choice`,
    );

    // A save started while a slider change is still rendering waits for the
    // new grid instead of writing the stale one.
    await openSheet(page);
    await page.click('#formats [data-value="png"]');
    await closeSheet(page);
    await setRange(
      page,
      "#size",
      Math.round((1000 * Math.log(48 / 16)) / Math.log(20)),
    );
    const inFlight = pngHeader(
      (await takeDownload(page, tmpDir, "#save")).data,
    );
    ok(
      inFlight.w === 48 * 8,
      `${tag} save waits for in-flight render (${inFlight.w})`,
    );

    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

async function bricks({ browser, engine, url, tmpDir, ok }) {
  const tag = `${engine} bricks ${kindOf(url)}`;
  console.log(tag);
  const { page, context, errors, downloads } = await open(browser, url, 1280);
  try {
    await loadShapePhoto(page, 400, 300);
    await openEffect(page, "bricks");
    await setCells(page, 16);
    let file = pngHeader((await takeDownload(page, tmpDir, "#save")).data);
    ok(file.w === 16 * 64 && file.h === 12 * 64, `${tag} Medium by default`);
    await openSheet(page);
    for (const each of [32, 64, 128, 512]) {
      await page.click(`#brickSizes [data-value="${each}"]`);
      file = pngHeader((await takeDownload(page, tmpDir)).data);
      ok(
        file.png && file.w === 16 * each && file.h === 12 * each,
        `${tag} ${each} gives ${file.w}x${file.h}`,
      );
    }
    await page.click('#brickSizes [data-value="32"]');
    let size = await decodePng(page, (await takeDownload(page, tmpDir)).data);
    ok(size.corner === 255, `${tag} opaque by default`);
    await page.check("#transparent");
    size = await decodePng(page, (await takeDownload(page, tmpDir)).data);
    ok(size.corner === 0 && size.middle === 255, `${tag} transparent`);
    await page.uncheck("#transparent");

    // Vibrance updates the preview, coalesces rapid drags, updates the wall
    // and reaches the saved PNG.
    await closeSheet(page);
    await setCells(page, 16);
    const look = (selector) => page.$eval(selector, (c) => c.toDataURL());
    const big = await look("#big");
    await openSheet(page);
    const plain = (
      await decodePng(page, (await takeDownload(page, tmpDir)).data)
    ).rgb;
    await closeSheet(page);
    await page.focus("#vibrance");
    await page.keyboard.press("End");
    await page.waitForTimeout(200);
    ok(
      (await text(page, "#vibranceValue")) === "+100",
      `${tag} vibrance End +100`,
    );
    await page.keyboard.press("Home");
    await page.waitForTimeout(400);
    ok((await look("#big")) !== big, `${tag} vibrance repaints`);
    ok((await text(page, "#vibranceValue")) === "-100", `${tag} value shown`);
    await openSheet(page);
    ok(
      (await decodePng(page, (await takeDownload(page, tmpDir)).data)).rgb !==
        plain,
      `${tag} vibrance reaches the file`,
    );
    await page.click('#brickSizes [data-value="512"]');
    await closeSheet(page);

    const paints = await page.evaluate(async () => {
      const paint = Bricks.paint;
      let count = 0;
      Bricks.paint = (...args) => {
        count++;
        return paint(...args);
      };
      const slider = document.querySelector("#vibrance");
      for (let v = -50; v <= 50; v += 2) {
        slider.value = v;
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      }
      await new Promise((done) =>
        requestAnimationFrame(() => setTimeout(done, 100)),
      );
      Bricks.paint = paint;
      return count;
    });
    ok(paints === 1, `${tag} 51 moves paint once (${paints})`);
    const wallBefore = await look('.piece[data-effect="bricks"] canvas');
    await shut(page);
    await page.waitForTimeout(300);
    ok(
      (await look('.piece[data-effect="bricks"] canvas')) !== wallBefore,
      `${tag} vibrance on the wall`,
    );

    // Desktop limit: 800 megapixels, falling back from Full to Medium and
    // showing the large-file warning above 200 megapixels.
    await openEffect(page, "bricks");
    await setCells(page, 320);
    await openSheet(page);
    const off = await page.$$eval("#brickSizes button", (all) =>
      all.map((b) => b.disabled).join(),
    );
    ok(off === "false,false,true,true", `${tag} large sizes off (${off})`);
    ok(
      (await page.getAttribute(
        '#brickSizes [data-value="64"]',
        "aria-pressed",
      )) === "true",
      `${tag} falls back to largest fitting size`,
    );
    ok(
      (await text(page, "#sheetLimit")) ===
        "Large and Full are too large for this picture.",
      `${tag} says which are too large`,
    );
    ok(await page.isVisible("#warning"), `${tag} large file warning`);
    await page.click('#brickSizes [data-value="32"]');
    ok(await page.isHidden("#warning"), `${tag} no warning when small`);
    await page.click('#brickSizes [data-value="64"]');

    // Cancelling from the sheet, by Esc, from the shelf and by leaving.
    const quiet = async (what, act) => {
      const before = downloads.length;
      await act();
      await page.waitForTimeout(4000);
      ok(downloads.length === before, `${tag} ${what} stops the download`);
    };
    await quiet("Cancel in the sheet", async () => {
      await page.click("#sheetSave");
      await page.waitForFunction(
        () => document.querySelector("#closeOptions").textContent === "Cancel",
      );
      await page.click("#closeOptions");
    });
    ok(await page.isEnabled("#save"), `${tag} Save back after cancel`);
    await openSheet(page);
    await quiet("Esc", async () => {
      await page.click("#sheetSave");
      await page.keyboard.press("Escape");
    });
    ok(await page.isVisible("#viewer"), `${tag} Esc left the frame open`);
    await quiet("Cancel on the shelf", async () => {
      await page.click("#save");
      ok((await text(page, "#optionsButton")) === "Cancel", `${tag} Cancel`);
      await page.click("#optionsButton");
    });
    ok(
      (await text(page, "#optionsButton")) === "Options",
      `${tag} Options back`,
    );
    await quiet("the next frame", async () => {
      await page.click("#save");
      await page.click("#next");
    });
    ok(await page.isEnabled("#save"), `${tag} next frame can save`);
    await page.click("#prev");
    await idle(page);
    await quiet("closing the frame", async () => {
      await page.click("#save");
      await page.click("#back");
    });
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

// Verify Bricks material shading against a direct non-table formula, check the
// streamed PNG encoder across transparent/coloured tile boundaries, and confirm
// all 12 palettes alter Bricks.
async function brickMaterial({ browser, engine, url, ok }) {
  const tag = `${engine} brick material`;
  console.log(tag);
  const { page, context, errors } = await open(browser, url, 1280);
  try {
    await openEffect(page, "bricks");
    const material = await page.evaluate(async () => {
      const toLin = (v) =>
        (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      const adjustVibrance = (rgb, amount) => {
        const c = rgb.map(toLin);
        const y = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
        const hi = Math.max(...c);
        const sat = (hi - Math.min(...c)) / Math.max(hi, 1e-7);
        const delta = c.map((v) => (v - y) * (1 + amount * (1 - sat)));
        let scale = 1;
        for (const v of delta)
          if (v > 0) scale = Math.min(scale, (1 - y) / v);
          else if (v < 0) scale = Math.min(scale, -y / v);
        return delta.map((v) => Math.max(0, Math.min(1, y + v * scale)));
      };
      const materialPixel = (colour, shade, spec) =>
        colour.map((c) => {
          const v = Math.max(0, Math.min(1, c * shade * (1 - spec) + spec));
          return Math.round(
            255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055),
          );
        });
      const maps = await Promise.all(
        ["neutral", "dark"].map(async (name) => {
          const img = new Image();
          img.src = BRICK_MATERIAL[name];
          await img.decode();
          const c = document.createElement("canvas");
          c.width = c.height = 512;
          const x = c.getContext("2d");
          x.drawImage(img, 0, 0);
          return x.getImageData(0, 0, 512, 512).data;
        }),
      );
      let maxDelta = 0;
      for (const rgb of [
        [0, 0, 0],
        [12, 12, 14],
        [255, 255, 255],
        [230, 18, 38],
        [13, 94, 245],
        [170, 173, 180],
      ])
        for (const v of [-1, 0, 1]) {
          const target = adjustVibrance(rgb, v);
          const lum =
            target[0] * 0.2126 + target[1] * 0.7152 + target[2] * 0.0722;
          const w = Math.max(0, Math.min(1, (0.025 - lum) / 0.02));
          const d = Bricks.tile(rgb, v, 512)
            .getContext("2d")
            .getImageData(0, 0, 512, 512).data;
          for (let i = 0; i < d.length; i += 4 * 997) {
            const shade = (maps[0][i] * (1 - w) + maps[1][i] * w) / 255;
            const spec = (maps[0][i + 1] * (1 - w) + maps[1][i + 1] * w) / 255;
            const expected = materialPixel(target, shade, spec);
            for (let k = 0; k < 3; k++)
              maxDelta = Math.max(maxDelta, Math.abs(d[i + k] - expected[k]));
          }
        }
      return maxDelta;
    });
    ok(material <= 1, `${tag} lighting matches reference (delta ${material})`);

    const streamed = await page.evaluate(async () => {
      const fixture = {
        W: 2,
        H: 2,
        pal: [
          [230, 18, 38],
          [13, 94, 245],
        ],
        idx: new Int16Array([-1, 0, 1, 0]),
      };
      const blob = await Bricks.png(fixture);
      const bitmap = await createImageBitmap(blob);
      const c = document.createElement("canvas");
      c.width = bitmap.width;
      c.height = bitmap.height;
      const x = c.getContext("2d");
      x.drawImage(bitmap, 0, 0);
      const clear = x.getImageData(0, 0, 512, 512).data;
      const red = x.getImageData(512, 0, 512, 512).data;
      const expected = Bricks.tile(fixture.pal[0], 0, 512)
        .getContext("2d")
        .getImageData(0, 0, 512, 512).data;
      return {
        width: c.width,
        height: c.height,
        clear: clear.every((v) => v === 0),
        equal: red.every((v, i) => v === expected[i]),
      };
    });
    ok(
      streamed.width === 1024 &&
        streamed.height === 1024 &&
        streamed.clear &&
        streamed.equal,
      `${tag} streamed PNG preserves alpha and tile boundary`,
    );

    const palettes = await page.$eval("#palette", (el) =>
      [...el.options].map((o) => o.value),
    );
    const renders = new Set();
    for (const name of palettes) {
      await page.selectOption("#palette", name);
      await idle(page);
      renders.add(await page.$eval("#big", (c) => c.toDataURL()));
    }
    ok(
      palettes.length === 12 && renders.size === 12,
      `${tag} all 12 palettes change Bricks (${renders.size})`,
    );
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

async function noSizeFits({ browser, engine, url, shot, ok }) {
  const tag = `${engine} touch limit`;
  console.log(tag);
  const { page, context, errors } = await open(
    browser,
    url,
    390,
    `const media = window.matchMedia.bind(window);
     window.matchMedia = (q) =>
       q === "(pointer: coarse)" ? { matches: true } : media(q);`,
  );
  try {
    await loadShapePhoto(page, 300, 750);
    await openEffect(page, "bricks");
    await setCells(page, 320);
    const why =
      "Too large to save on this device. Move Studs across down to save it.";
    ok(await page.isDisabled("#save"), `${tag} Save disabled`);
    ok((await text(page, "#limit")) === why, `${tag} reason on the shelf`);
    await shot(page, `${engine}-390-too-large.png`);
    await openSheet(page);
    for (const id of ["#sheetSave", "#copy"])
      ok(await page.isDisabled(id), `${tag} ${id} disabled`);
    ok((await text(page, "#sheetLimit")) === why, `${tag} reason in the sheet`);
    await closeSheet(page);
    await setCells(page, 48);
    ok(await page.isEnabled("#save"), `${tag} fewer studs can save`);
    ok(await page.isHidden("#limit"), `${tag} reason gone`);
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

// Copy and Share use stand-ins that record what the app handed them, plus
// graceful fallbacks when either capability is absent.
async function copyAndShare({ browser, engine, url, ok }) {
  const tag = `${engine} copy and share`;
  console.log(tag);
  const { page, context, errors } = await open(
    browser,
    url,
    1280,
    `window.ClipboardItem = class { constructor(items) { this.items = items; } };
     Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
       write: async ([item]) => { window.copied = await item.items["image/png"]; } } });
     navigator.canShare = () => true;
     navigator.share = async ({ files }) => { window.shared = files[0]; };`,
  );
  try {
    for (const id of IDS) {
      await openEffect(page, id);
      await openSheet(page);
      await page.evaluate(() => (window.copied = window.shared = null));
      await page.click("#copy");
      await page.waitForFunction(() => window.copied, null, {
        timeout: 120000,
      });
      ok(
        await page.evaluate(
          () => copied.type === "image/png" && copied.size > 1000,
        ),
        `${tag} ${id} copies a PNG`,
      );
      await page.waitForFunction(
        () => !document.querySelector("#share").disabled,
      );
      await page.click("#share");
      await page.waitForFunction(() => window.shared, null, {
        timeout: 120000,
      });
      ok(
        (await page.evaluate(() => shared.name)) ===
          `studs-n-stitches-${id}.png`,
        `${tag} ${id} shares`,
      );
      await closeSheet(page);
      await shut(page);
    }
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }

  // A browser refuses to share when the picture took too long to make.
  const slow = await open(
    browser,
    url,
    1280,
    `window.tries = [];
     navigator.canShare = () => true;
     navigator.share = async ({ files }) => {
       tries.push(files[0].name);
       if (tries.length === 1) throw new DOMException("late", "NotAllowedError");
     };`,
  );
  try {
    const { page } = slow;
    const says = (message) =>
      page.waitForFunction(
        (m) => document.querySelector("#status").textContent === m,
        message,
      );
    await openEffect(page, "pixels");
    await openSheet(page);
    await page.click("#share");
    await says("Your picture is ready. Press Share again.");
    await page.click("#share");
    await says("Shared.");
    ok(
      (await page.evaluate(() => tries.join())) ===
        "studs-n-stitches-pixels.png,studs-n-stitches-pixels.png",
      `${tag} second press shares the picture already made`,
    );

    // Changing the options drops a picture that was waiting to be shared.
    await page.evaluate(() => (tries.length = 0));
    await page.click("#share");
    await says("Your picture is ready. Press Share again.");
    await page.click('#formats [data-value="svg"]');
    await page.click("#share");
    await says("Shared.");
    ok(
      (await page.evaluate(() => tries[1])) === "studs-n-stitches-pixels.svg",
      `${tag} new options are not ignored`,
    );
    ok(!slow.errors.length, `${tag} slow: ${slow.errors.join(" | ")}`);
  } finally {
    await slow.context.close();
  }

  const none = await open(
    browser,
    url,
    1280,
    `navigator.share = undefined;
     Object.defineProperty(navigator, "clipboard", {
       configurable: true,
       value: undefined,
     });`,
  );
  try {
    await openEffect(none.page, "pixels");
    await openSheet(none.page);
    ok(
      await none.page.isHidden("#share"),
      `${tag} Share hidden without support`,
    );
    await none.page.click("#copy");
    ok(
      (await text(none.page, "#status")) ===
        "Copy is unavailable here. Use Save to download the image.",
      `${tag} Copy fallback without clipboard`,
    );
    ok(
      !none.errors.length,
      `${tag} fallback errors: ${none.errors.join(" | ")}`,
    );
  } finally {
    await none.context.close();
  }
}

async function bridge({ browser, engine, url, ok }) {
  const tag = `${engine} bridge`;
  console.log(tag);
  const { page, context, errors } = await open(
    browser,
    url,
    1280,
    `window.sent = [];
     Object.defineProperty(window, "webkit", { configurable: true,
       value: { messageHandlers: { pmSave: { postMessage: (m) => sent.push(m) } } } });`,
  );
  try {
    await page.evaluate(() => pmSave());
    ok(
      (await text(page, "#note")) === "Open a picture first, then press Cmd-S.",
      `${tag} Cmd-S on the wall`,
    );
    await openEffect(page, "pixels");
    await openSheet(page);
    await page.click('#formats [data-value="svg"]');
    await page.click("#sheetSave");
    await page.waitForFunction(() => sent.length === 1);
    ok(
      await page.evaluate(
        () =>
          sent[0].name === "studs-n-stitches-pixels.svg" &&
          atob(sent[0].data).startsWith("<svg"),
      ),
      `${tag} SVG goes to the app`,
    );
    await page.click('#formats [data-value="png"]');
    await closeSheet(page);
    await page.evaluate(() => pmSave());
    await page.waitForFunction(() => sent.length === 2);
    ok(
      await page.evaluate(
        () =>
          sent[1].name === "studs-n-stitches-pixels.png" &&
          sent[1].data.startsWith("iVBOR") &&
          sent[1].last,
      ),
      `${tag} Cmd-S saves a PNG`,
    );
    await openSheet(page);
    await page.click('#formats [data-value="svg"]');
    await closeSheet(page);
    await idle(page);
    await page.waitForFunction(() => !document.querySelector("#save").disabled);
    await page.evaluate(() => pmSave());
    await page.waitForFunction(() => sent.length === 3);
    ok(
      await page.evaluate(() => sent[2].name.endsWith(".svg")),
      `${tag} Cmd-S follows the Save button`,
    );
    await shut(page);

    // A picture over 8 MB goes in pieces that join up into the same file.
    await openEffect(page, "bricks");
    await setCells(page, 24);
    await openSheet(page);
    await page.click('#brickSizes [data-value="512"]');
    await page.evaluate(() => (sent.length = 0));
    await page.click("#sheetSave");
    await page.waitForFunction(() => sent.at(-1)?.last, null, {
      timeout: 180000,
    });
    const pieces = await page.evaluate(() => sent);
    const whole = Buffer.concat(
      pieces.map((p) => Buffer.from(p.data, "base64")),
    );
    const { w, h } = pngHeader(whole);
    ok(
      pieces.length > 1 &&
        pieces.every((p, i) => !!p.name === (i === 0)) &&
        pieces.filter((p) => p.last).length === 1,
      `${tag} large picture sent in ${pieces.length} pieces`,
    );
    ok(
      `${w} × ${h} px` === (await sizeLabel(page)) &&
        whole.subarray(-8, -4).toString() === "IEND",
      `${tag} pieces join into a whole PNG`,
    );
    await closeSheet(page);
    await shut(page);

    const jpeg = (await makeTurnedJpeg(page)).toString("base64");
    await page.evaluate((d) => pmOpenB64(d, "image/jpeg"), jpeg);
    await page.waitForSelector("#samples:not([hidden])");
    await page.waitForFunction(() => document.body.dataset.state === "ready");
    ok(true, `${tag} pmOpenB64`);

    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.evaluate(() => pmPick()),
    ]);
    ok(!!chooser, `${tag} pmPick`);
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

async function keyboard({ browser, engine, url, tmpDir, ok }) {
  const tag = `${engine} keyboard`;
  console.log(tag);
  const { page, context, errors } = await open(browser, url, 1280);
  try {
    await openEffect(page, "pixels");
    // Save's confirmation state resets when stepping to another frame.
    await takeDownload(page, tmpDir, "#save");
    await page.waitForFunction(
      () => document.querySelector("#save").textContent === "PNG saved",
    );
    await page.click("#next");
    await idle(page);
    ok(
      (await text(page, "#save")) === "Save PNG" &&
        (await page.isEnabled("#save")),
      `${tag} next frame starts clean`,
    );
    await page.click("#prev");
    await idle(page);

    await page.focus("#optionsButton");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#options[open]");
    const focused = () =>
      page.evaluate(() => ({
        id: document.activeElement?.id || "",
        effect: document.activeElement?.dataset?.effect || "",
        inSheet: !!document.activeElement?.closest("#options"),
      }));
    ok((await focused()).inSheet, `${tag} focus goes into the sheet`);
    const title = await text(page, "#title");
    await page.keyboard.press("ArrowRight");
    ok(
      (await text(page, "#title")) === title,
      `${tag} arrows stay in the sheet`,
    );
    await page.keyboard.press("Escape");
    await page.waitForSelector("#options", { state: "hidden" });
    ok(await page.isVisible("#viewer"), `${tag} Esc closes only the sheet`);
    ok((await focused()).id === "optionsButton", `${tag} focus returns`);
    await page.keyboard.press("Escape");
    await page.waitForSelector("#viewer", { state: "hidden" });
    await page
      .waitForFunction(
        () => document.activeElement?.dataset?.effect === "pixels",
        null,
        { timeout: 5000 },
      )
      .catch(() => {});
    ok(
      (await focused()).effect === "pixels",
      `${tag} second Esc returns focus to the frame on the wall`,
    );

    const nameless = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          "dialog button, dialog input, dialog select",
        ),
      ]
        .filter(
          (e) =>
            !(e.getAttribute("aria-label") || "").trim() &&
            !(e.tagName === "BUTTON" && e.textContent.trim()) &&
            ![...(e.labels || [])].some((l) => l.textContent.trim()),
        )
        .map((e) => e.id || e.outerHTML),
    );
    ok(!nameless.length, `${tag} unnamed controls: ${nameless}`);
    ok(!errors.length, `${tag} errors: ${errors.join(" | ")}`);
  } finally {
    await context.close();
  }
}

runSuite(
  "export_check.cjs",
  ({ browser, engine, fileUrl, urls, tmpDir, shot, ok }) => {
    const steps = [];
    for (const url of urls) {
      const kind = kindOf(url);
      for (const width of [390, 1280]) {
        steps.push([
          `${kind} ${width}`,
          () => everyEffect({ browser, engine, url, width, tmpDir, shot, ok }),
        ]);
      }
      steps.push([
        `pixels ${kind}`,
        () => pixels({ browser, engine, url, tmpDir, ok }),
      ]);
      steps.push([
        `bricks ${kind}`,
        () => bricks({ browser, engine, url, tmpDir, ok }),
      ]);
    }
    steps.push([
      "brick material",
      () => brickMaterial({ browser, engine, url: fileUrl, ok }),
    ]);
    steps.push([
      "touch limit",
      () => noSizeFits({ browser, engine, url: fileUrl, shot, ok }),
    ]);
    steps.push([
      "copy and share",
      () => copyAndShare({ browser, engine, url: fileUrl, ok }),
    ]);
    steps.push(["bridge", () => bridge({ browser, engine, url: fileUrl, ok })]);
    steps.push([
      "keyboard",
      () => keyboard({ browser, engine, url: fileUrl, tmpDir, ok }),
    ]);
    return steps;
  },
);
