// Shared helpers for the browser checks: local server, page drivers, PNG/SVG
// decoders, synthetic test images and pass/fail counting.
"use strict";

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const zlib = require("zlib");

const ROOT = path.resolve(__dirname, "..");
const WEB = path.join(ROOT, "web");
const FIXTURES = path.join(__dirname, "fixtures");
const IDS = [
  "bricks",
  "pixels",
  "mosaic",
  "beads",
  "crossstitch",
  "knit",
  "halftone",
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function loadPlaywright() {
  return require(process.env.PLAYWRIGHT_PATH || "playwright");
}

function serve(dir = WEB) {
  const base = path.resolve(dir);
  const server = http.createServer((req, res) => {
    let pathname = decodeURIComponent((req.url || "/").split("?")[0]);
    if (pathname === "/") pathname = "/index.html";
    const file = path.resolve(base, "." + pathname);
    if (file !== base && !file.startsWith(base + path.sep)) {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("Forbidden");
      return;
    }
    fs.readFile(file, (error, data) => {
      res.writeHead(error ? 404 : 200, {
        "content-type":
          MIME_TYPES[path.extname(file).toLowerCase()] ||
          "application/octet-stream",
      });
      res.end(error ? "Not found" : data);
    });
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () => done(server)),
  );
}

function closeServer(server) {
  return new Promise((done) => server.close(() => done()));
}

const ready = (page) =>
  page.waitForFunction(() => document.body.dataset.state === "ready", null, {
    timeout: 120000,
  });

async function idle(page) {
  await page.waitForTimeout(100);
  await page.waitForFunction(
    () => !document.querySelector("#viewer").classList.contains("busy"),
  );
  await page.waitForTimeout(100);
}

async function open(browser, url, width = 1280, init) {
  const context = await browser.newContext({
    viewport: { width, height: width < 800 ? 844 : 900 },
    acceptDownloads: true,
    deviceScaleFactor: 1,
  });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const errors = [];
  const downloads = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on(
    "console",
    (m) => m.type() === "error" && errors.push("console: " + m.text()),
  );
  page.on("download", (d) => downloads.push(d));
  await page.goto(url);
  await ready(page);
  return { page, context, errors, downloads };
}

async function openEffect(page, id) {
  await page.click(`.piece[data-effect="${id}"]`);
  await page.waitForSelector("#viewer[open]");
  await idle(page);
}

async function shut(page) {
  await page.click("#back");
  await page.waitForSelector("#viewer", { state: "hidden" });
}

async function openSheet(page) {
  await page.click("#optionsButton");
  await page.waitForSelector("#options[open]");
}

async function closeSheet(page) {
  await page.click("#closeOptions");
  await page.waitForSelector("#options", { state: "hidden" });
  // Focus returns just after the sheet has gone, so let that finish first.
  await page.waitForFunction(
    () => document.activeElement.id === "optionsButton",
  );
}

const setRange = (page, selector, value) =>
  page.$eval(
    selector,
    (e, v) => {
      e.value = v;
      e.dispatchEvent(new Event("input", { bubbles: true }));
    },
    value,
  );

async function setCells(page, cells) {
  await setRange(
    page,
    "#size",
    Math.round((1000 * Math.log(cells / 16)) / Math.log(20)),
  );
  await idle(page);
}

const text = (page, selector) => page.textContent(selector);
const number = (page, selector) => page.$eval(selector, (e) => +e.value);

const overflow = (page) =>
  page.evaluate(() => {
    const active =
      document.querySelector("#viewer[open]") || document.documentElement;
    return Math.max(
      active.scrollWidth - active.clientWidth,
      document.documentElement.scrollWidth - innerWidth,
    );
  });

// Short pixel fingerprint of a canvas. Throws if the canvas is tainted.
const fingerprint = (page, selector) =>
  page.evaluate((s) => {
    const c = document.querySelector(s);
    const t = document.createElement("canvas");
    t.width = t.height = 64;
    const x = t.getContext("2d", { willReadFrequently: true });
    x.drawImage(c, 0, 0, 64, 64);
    const d = x.getImageData(0, 0, 64, 64).data;
    let hash = 0;
    const seen = new Set();
    for (let i = 0; i < d.length; i += 4) {
      const v = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      seen.add(v);
      hash = (Math.imul(hash, 31) + v) | 0;
    }
    return { hash, colours: seen.size, ratio: c.width / c.height };
  }, selector);

let downloadSeq = 0;
async function takeDownload(page, tmpDir, trigger = "#sheetSave") {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 180000 }),
    typeof trigger === "function" ? trigger() : page.click(trigger),
  ]);
  const name = download.suggestedFilename();
  const saved = path.join(tmpDir, `${++downloadSeq}-${name}`);
  await download.saveAs(saved);
  return { name, data: fs.readFileSync(saved) };
}

// Read dimensions from the PNG IHDR chunk without decoding large images.
function pngHeader(data) {
  return {
    png: data.length >= 24 && data.subarray(0, 8).equals(PNG_SIGNATURE),
    w: data.readUInt32BE(16),
    h: data.readUInt32BE(20),
  };
}

// Decode a PNG in the page and inspect its dimensions plus edge and centre pixels.
const decodePng = (page, data) =>
  page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const c = document.createElement("canvas");
    c.width = image.width;
    c.height = image.height;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(image, 0, 0);
    const at = (px, py) => x.getImageData(px, py, 1, 1).data;
    const middle = at(image.width >> 1, image.height >> 1);
    return {
      w: image.width,
      h: image.height,
      corner: at(1, 1)[3],
      middle: middle[3],
      rgb: [...middle.slice(0, 3)].join(),
    };
  }, data.toString("base64"));

const parseSvg = (page, data) =>
  page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, "image/svg+xml");
    const svg = doc.documentElement;
    return {
      root: svg.nodeName,
      bad: !!doc.querySelector("parsererror"),
      hasImage: !!doc.querySelector("image"),
      w: +svg.getAttribute("width"),
      h: +svg.getAttribute("height"),
      rects: doc.querySelectorAll("rect").length,
      fills: doc.querySelectorAll("g[fill]").length,
      corner: [...doc.querySelectorAll("rect")].some(
        (r) => r.getAttribute("x") === "0" && r.getAttribute("y") === "0",
      ),
    };
  }, data.toString());

function pngChunk(type, payload) {
  const out = Buffer.alloc(payload.length + 12);
  out.writeUInt32BE(payload.length, 0);
  out.write(type, 4, 4, "ascii");
  payload.copy(out, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < out.length - 4; i++)
    crc = CRC_TABLE[(crc ^ out[i]) & 255] ^ (crc >>> 8);
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, out.length - 4);
  return out;
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8 bits per channel
  ihdr[9] = 6; // RGBA
  const stride = width * 4;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowOffset = y * (1 + stride);
    raw[rowOffset] = 0; // filter type None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(
      raw,
      rowOffset + 1,
    );
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// Deterministic synthetic image encoded directly from RGBA bytes, so every
// browser and Node see the same source pixels without 2D canvas anti-aliasing.
function makeReferenceImage(width = 160, height = 120) {
  const rgba = new Uint8Array(width * height * 4);
  const put = (x0, y0, x1, y1, r, g, b) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        rgba[i + 3] = 255;
      }
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      rgba[i] = Math.round(70 + (x / (width - 1)) * 150);
      rgba[i + 1] = Math.round(90 + (y / (height - 1)) * 130);
      rgba[i + 2] = Math.round(130 + ((width - 1 - x) / (width - 1)) * 90);
      rgba[i + 3] = 255;
    }
  put(8, 8, 32, 28, 0, 0, 0);
  put(128, 8, 152, 28, 255, 255, 255);
  put(36, 32, 92, 76, 230, 30, 40);
  put(76, 56, 132, 104, 20, 90, 230);
  put(112, 24, 120, 96, 250, 240, 20);
  return { width, height, rgba, png: encodePng(width, height, rgba) };
}

let nodeEngineRunner = null;
function runNodeEngine({ width, height, rgba }, options) {
  if (!nodeEngineRunner) {
    const engineCode = fs.readFileSync(path.join(WEB, "engine.js"), "utf8");
    nodeEngineRunner = new Function(
      "width",
      "height",
      "rgba",
      "options",
      `${engineCode}
setSource({
  width,
  height,
  getContext: () => ({ getImageData: () => ({ data: rgba }) }),
});
const n = src.w * src.h,
  step = Math.max(1, Math.floor(n / 20000)),
  light = [];
for (let i = 0; i < n; i += step)
  if (src.al[i] > 0.5) light.push(src.pl[i] / src.al[i]);
let tone = {};
if (light.length >= 10) {
  light.sort((a, b) => a - b);
  const at = (f) => light[Math.floor(f * (light.length - 1))],
    mid = at(0.5);
  tone = { levels: at(0.99) - at(0.01) < 0.88 || mid < 0.5 };
  if (mid < 0.5)
    tone.gamma = Math.min(1, Math.max(0.7, 0.7 + (mid - 0.3) * 1.5));
}
const r = pixelate({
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
  ...tone,
  ...options,
});
return { W: r.W, H: r.H, idx: Array.from(r.idx), pal: r.pal };`,
    );
  }
  return nodeEngineRunner(width, height, rgba, options);
}

// A 600x400 JPEG tagged with EXIF Orientation 6, so a compliant reader rotates
// it to 400x600. Built in code to avoid storing an extra binary fixture.
async function makeTurnedJpeg(page) {
  const base64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 400;
    const ctx = c.getContext("2d");
    const image = ctx.createImageData(600, 400);
    for (let y = 0; y < 400; y++)
      for (let x = 0; x < 600; x++) {
        const i = (y * 600 + x) * 4;
        image.data[i] = Math.floor((x * 255) / 600);
        image.data[i + 1] = Math.floor((y * 255) / 400);
        image.data[i + 2] = 90;
        image.data[i + 3] = 255;
      }
    ctx.putImageData(image, 0, 0);
    return c.toDataURL("image/jpeg", 0.92).split(",")[1];
  });
  const raw = Buffer.from(base64, "base64");
  const exif = Buffer.from([
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d,
    0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  const insertAt =
    raw[2] === 0xff && raw[3] === 0xe0 ? 4 + ((raw[4] << 8) | raw[5]) : 2;
  return Buffer.concat([
    raw.subarray(0, insertAt),
    exif,
    raw.subarray(insertAt),
  ]);
}

// A grey surround with a muted inner shape (so background removal cuts the
// border and vibrance shifts the centre), plus black/white anchors so auto-tone
// leaves the muted colours unstretched.
async function loadShapePhoto(page, w, h) {
  const address = await page.evaluate(
    ([width, height]) => {
      const c = document.createElement("canvas");
      c.width = width;
      c.height = height;
      const x = c.getContext("2d");
      x.fillStyle = "#d8d8d8";
      x.fillRect(0, 0, width, height);
      x.fillStyle = "#9a6a66";
      x.fillRect(width * 0.2, height * 0.2, width * 0.6, height * 0.6);
      x.fillStyle = "#66789a";
      x.fillRect(width * 0.4, height * 0.4, width * 0.2, height * 0.2);
      x.fillStyle = "#000";
      x.fillRect(width * 0.2, height * 0.2, width * 0.15, height * 0.15);
      x.fillStyle = "#fff";
      x.fillRect(width * 0.65, height * 0.65, width * 0.15, height * 0.15);
      return c.toDataURL("image/png");
    },
    [w, h],
  );
  await page.setInputFiles("#file", {
    name: "shape.png",
    mimeType: "image/png",
    buffer: Buffer.from(address.split(",")[1], "base64"),
  });
  await page.waitForSelector("#samples:not([hidden])");
  await ready(page);
}

function createCounter() {
  const failures = [];
  let checks = 0;
  function ok(value, label) {
    checks++;
    if (!value) {
      failures.push(label);
      console.log("FAIL " + label);
    }
  }
  function fail(label, error) {
    failures.push(label);
    console.log("FAIL " + label);
    if (error) console.log(error);
  }
  function finish() {
    console.log(`${checks} checks, ${failures.length} failures`);
    for (const item of failures) console.log("  " + item);
    process.exitCode = failures.length ? 1 : 0;
  }
  return {
    ok,
    fail,
    finish,
    failures,
    get checks() {
      return checks;
    },
  };
}

async function runSuite(scriptName, buildSteps) {
  const [engine, shotsArg] = process.argv.slice(2);
  if (engine !== "chromium" && engine !== "webkit") {
    console.error(
      `Usage: node tests/${scriptName} <chromium|webkit> [screenshots-dir]`,
    );
    process.exitCode = 1;
    return;
  }
  const shots = shotsArg ? path.resolve(shotsArg) : null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const shot = async (page, name, options = {}) => {
    if (shots)
      await page.screenshot({ path: path.join(shots, name), ...options });
  };

  const counter = createCounter();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studs-n-stitches-"));
  let server = null;
  let browser = null;
  try {
    const pw = loadPlaywright();
    server = await serve(WEB);
    const httpUrl = `http://127.0.0.1:${server.address().port}/`;
    const fileUrl = pathToFileURL(path.join(WEB, "index.html")).href;
    browser = await pw[engine].launch();
    const steps = buildSteps({
      browser,
      engine,
      fileUrl,
      httpUrl,
      urls: [fileUrl, httpUrl],
      tmpDir,
      shot,
      ok: counter.ok,
    });
    // One failing step must not hide what later checks would find.
    for (const [label, step] of steps) {
      try {
        await step();
      } catch (error) {
        counter.fail(
          `${engine} ${label} stopped: ${error.message.split("\n")[0]}`,
          error,
        );
      }
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await closeServer(server).catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
    counter.finish();
  }
}

module.exports = {
  ROOT,
  WEB,
  FIXTURES,
  IDS,
  serve,
  closeServer,
  ready,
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
  overflow,
  fingerprint,
  takeDownload,
  pngHeader,
  decodePng,
  parseSvg,
  encodePng,
  makeReferenceImage,
  runNodeEngine,
  makeTurnedJpeg,
  loadShapePhoto,
  createCounter,
  runSuite,
};
