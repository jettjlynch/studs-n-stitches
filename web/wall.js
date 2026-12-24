// The wall of frames, the sample photos on it and the visitor's own photo.
"use strict";
const $ = (selector) => document.querySelector(selector);
const ORDER = [
  "bricks",
  "pixels",
  "mosaic",
  "beads",
  "crossstitch",
  "knit",
  "halftone",
];

const wall = $("#wall");
const pieces = ORDER.map((id) => {
  const effect = Effects.list.find((e) => e.id === id);
  return {
    effect,
    settings: {
      cells: effect.cells[1],
      colors: effect.colors,
      palette: "auto",
      vibrance: 0,
    },
    sample: null,
    photo: null,
    grid: null,
  };
});
let own = null, // the visitor's photo, shared by every frame
  hanging = 0;

function say(text) {
  const note = $("#note"),
    viewer = $("#viewer");
  // An open dialog covers the page, so the message has to sit inside it.
  (viewer.open ? viewer : document.body).append(note);
  note.textContent = text;
  note.classList.add("on");
  clearTimeout(say.timer);
  say.timer = setTimeout(() => note.classList.remove("on"), 3200);
}

/* ---- drawing ---- */
// These scripts share one global scope with engine.js, which has its own gridFor:
// reusing one of its names would break drawing without a worker.
// cut leaves out the background around the edges, for a transparent export.
function frameGrid(frame, count = frame.settings.cells, cut = false) {
  const { effect, settings, photo } = frame;
  const cells = count * (effect.oversample || 1);
  return Photos.grid(
    photo,
    { ...settings, cells },
    effect.aspect || 1,
    effect.tone !== false,
    cut,
  );
}
// A small frame can ask for fewer, larger pieces than the full view.
function frameWallGrid(frame) {
  const { effect, settings } = frame;
  return effect.wallCells
    ? frameGrid(
        frame,
        Math.round((settings.cells * effect.wallCells) / effect.cells[1]),
      )
    : null;
}
// Size a canvas to the width it has on screen, then let the effect paint it.
function paint(canvas, frame, width, photoOnly = false, grid = frame.grid) {
  const { effect, photo } = frame;
  const dpr = Math.min(2, devicePixelRatio || 1),
    cw = Math.max(1, Math.round(width * dpr)) / grid.W,
    [w, h] = Effects.size(effect, grid, cw);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (photoOnly) ctx.drawImage(photo.canvas, 0, 0, w, h);
  else effect.draw(ctx, grid, cw, source(frame), frame.settings);
}
// Effects that can print from the photo do so until the colours are changed.
function source({ effect, settings, photo }) {
  return effect.fromPhoto &&
    settings.palette === "auto" &&
    settings.colors >= effect.colors
    ? photo
    : null;
}
function paintOnWall(frame) {
  if (!frame.grid) return;
  const canvas = frame.el.querySelector("canvas");
  // Keep the frame's shape while the canvas is measured.
  canvas.style.aspectRatio = `${frame.photo.width} / ${frame.photo.height}`;
  paint(canvas, frame, canvas.clientWidth, false, frame.wallGrid || frame.grid);
}

/* ---- hanging ---- */
// Flex weights follow the photo's shape, so frames in a row share a height.
function shape(frame) {
  const ratio = frame.photo.width / frame.photo.height;
  frame.el.style.setProperty("--ratio", Math.max(0.6, Math.min(1.8, ratio)));
  const canvas = frame.el.querySelector("canvas");
  canvas.style.aspectRatio = `${frame.photo.width} / ${frame.photo.height}`;
}
// Set the leading frame's width so it stands as tall as the pair beside it,
// whatever shape the photos are.
function balance() {
  const lead = pieces[0].el,
    stack = lead.nextElementSibling,
    row = lead.parentElement;
  lead.style.flex = "";
  if (!matchMedia("(min-width: 800px)").matches) return;
  for (let i = 0; i < 4; i++) {
    const a = lead.getBoundingClientRect(),
      b = stack.getBoundingClientRect(),
      width =
        a.width +
        (b.height - a.height) / (a.height / a.width + b.height / b.width);
    lead.style.flex = `0 0 ${Math.max(row.clientWidth * 0.38, Math.min(row.clientWidth * 0.66, width))}px`;
  }
}
const pause = () => new Promise((done) => setTimeout(done));

async function hang() {
  const mine = ++hanging;
  document.body.dataset.state = "busy";
  for (const frame of pieces) {
    frame.photo = own || frame.sample;
    frame.grid = null;
    frame.el.classList.add("waiting");
    shape(frame);
  }
  balance();
  for (const frame of pieces) {
    try {
      await frame.effect.ready?.();
      const grid = await frameGrid(frame),
        wallGrid = await frameWallGrid(frame);
      if (mine !== hanging) return;
      frame.grid = grid;
      frame.wallGrid = wallGrid;
      paintOnWall(frame);
      frame.el.classList.remove("waiting");
      await pause(); // let the frame show before starting the next
    } catch (error) {
      if (mine !== hanging) return;
      console.error(error);
      say(error.message);
    }
  }
  if (mine !== hanging) return;
  document.body.dataset.state = "ready";
}

for (const frame of pieces) {
  const { effect } = frame;
  const button = document.createElement("button");
  button.className = "piece waiting";
  button.dataset.effect = effect.id;
  button.setAttribute("aria-label", `Open ${effect.name}`);
  button.innerHTML = `<span class="frame"><canvas></canvas></span><b class="label"></b>`;
  button.querySelector(".label").textContent = effect.name;
  button.onclick = () => Viewer.show(frame);
  frame.el = button;
}
// Bricks leads, with two frames stacked beside it so the pair fills the row.
// The rest hang two by two.
function hangRow(name, ...children) {
  const row = document.createElement("div");
  row.className = name;
  row.append(...children);
  return row;
}
const [first, second, third, ...rest] = pieces.map((f) => f.el);
wall.append(
  hangRow("row lead", first, hangRow("stack", second, third)),
  hangRow("row", ...rest),
);

/* ---- the visitor's photo ---- */
function setOwn(photo) {
  Viewer.close();
  if (own) Photos.forget(own);
  own = photo;
  $("#add").setAttribute("aria-label", own ? "Change photo" : "Add your photo");
  $("#samples").hidden = !own;
  scrollTo(0, 0);
  return hang();
}
async function take(file) {
  if (!file) return;
  try {
    const photo = await Photos.fromFile(file);
    // An empty picture fails here, while the old one is still on the wall.
    try {
      await Photos.grid(photo, { cells: 16, colors: 2, palette: "auto" });
    } catch (error) {
      Photos.forget(photo);
      throw error;
    }
    const hung = setOwn(photo);
    if (photo.trimmed)
      say("That photo is very tall, so only its middle is used.");
    await hung;
  } catch (error) {
    say(error.message);
  }
}
const pick = () => $("#file").click();
$("#add").onclick = pick;
$("#samples").onclick = () => setOwn(null);
$("#file").onchange = (e) => {
  take(e.target.files[0]);
  e.target.value = "";
};
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  take(e.dataTransfer.files[0]);
});
addEventListener("paste", (e) => take(e.clipboardData.files[0]));

// The Mac app opens the file chooser and hands over files opened natively.
window.pmPick = pick;
window.pmOpenB64 = async (data, type) => {
  const response = await fetch(`data:${type};base64,${data}`);
  await take(new File([await response.blob()], "photo", { type }));
};

let resizeTimer = 0,
  lastWidth = innerWidth;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    Viewer.fit();
    // Phones fire resize when the address bar moves; only width matters here.
    if (innerWidth === lastWidth) return;
    lastWidth = innerWidth;
    balance();
    pieces.forEach(paintOnWall);
  }, 150);
});

(async () => {
  try {
    await Promise.all(
      pieces.map(async (frame) => {
        frame.sample = await Photos.sample(frame.effect.sample);
      }),
    );
    // A photo chosen while the samples loaded stays on the wall.
    if (!own) await hang();
  } catch (error) {
    console.error(error);
    say("The sample photos did not load. Reload the page.");
  }
})();
