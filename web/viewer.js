// The single-frame view: one effect up close, with its controls.
"use strict";
const Viewer = (() => {
  const PALETTES = {
    auto: "From the photo",
    mono: "Black and white",
    sepia: "Sepia",
    film: "Film",
    sunset: "Sunset",
    ocean: "Ocean",
    night: "Night",
    mint: "Mint",
    mustang: "Red",
    vaporwave: "Vaporwave",
    gameboy: "Game Boy",
    pico8: "PICO-8",
  };
  // Positions on a logarithmic size slider.
  const STEPS = 1000;

  const viewer = $("#viewer"),
    stage = $("#stage"),
    big = $("#big"),
    size = $("#size");
  let open = null,
    showingPhoto = false,
    heldFrom = null; // what Space will go back to

  function fit() {
    if (!open?.grid) return;
    const holder = big.parentElement;
    holder.style.width = "";
    big.style.width = "0px";
    big.style.height = "0px";
    const style = getComputedStyle(holder);
    const edgeX =
        parseFloat(style.paddingLeft) +
        parseFloat(style.paddingRight) +
        parseFloat(style.borderLeftWidth) * 2,
      edgeY =
        parseFloat(style.paddingTop) +
        parseFloat(style.paddingBottom) +
        parseFloat(style.borderTopWidth) * 2;
    const room = getComputedStyle(stage),
      ratio = open.photo.width / open.photo.height,
      spaceX = stage.clientWidth - parseFloat(room.paddingLeft) * 2 - edgeX,
      spaceY = stage.clientHeight - parseFloat(room.paddingTop) * 2 - edgeY,
      width = Math.max(1, Math.floor(Math.min(spaceX, spaceY * ratio)));
    big.style.width = width + "px";
    big.style.height = width / ratio + "px";
    paint(big, open, width, showingPhoto);
  }

  /* ---- controls ---- */
  function showSize({ effect, settings }) {
    const [min, , max] = effect.cells;
    size.min = effect.log ? 0 : min;
    size.max = effect.log ? STEPS : max;
    size.step = effect.log ? 1 : 2;
    size.value = effect.log
      ? Math.round(
          (STEPS * Math.log(settings.cells / min)) / Math.log(max / min),
        )
      : settings.cells;
    size.setAttribute("aria-valuetext", settings.cells);
    $("#sizeValue").value = settings.cells;
  }
  function sizeFromSlider() {
    const [min, , max] = open.effect.cells;
    return open.effect.log
      ? Math.round(min * (max / min) ** (size.value / STEPS))
      : +size.value;
  }
  // On a logarithmic slider the arrow keys still move by one cell.
  function sizeKey(e) {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[
      e.key
    ];
    if (!by || !open.effect.log) return;
    e.preventDefault();
    const [min, , max] = open.effect.cells;
    change("cells", Math.max(min, Math.min(max, open.settings.cells + by)));
  }
  function controls() {
    const { effect, settings } = open;
    viewer.dataset.effect = effect.id;
    $("#title").textContent = effect.name;
    $("#across").textContent = effect.across;
    showSize(open);
    // Beyond its own number, an effect that prints from the photo looks the same.
    $("#colors").max = effect.fromPhoto ? effect.colors : 64;
    $("#colors").value = settings.colors;
    $("#colorsValue").value = settings.colors;
    $("#palette").value = settings.palette;
    $("#vibranceRow").hidden = effect.id !== "bricks";
    $("#vibrance").value = settings.vibrance;
    $("#vibranceValue").value =
      (settings.vibrance > 0 ? "+" : "") + settings.vibrance;
  }
  // Vibrance only repaints. At most one repaint waits, so a slow phone skips to
  // the newest value instead of working through every step.
  let repaint = 0;
  function setVibrance(value) {
    if (!open) return;
    open.settings.vibrance = value;
    controls();
    repaint ||= requestAnimationFrame(() => {
      repaint = 0;
      if (!open) return;
      if (showingPhoto) setPhotoView(false);
      else fit();
    });
  }
  function setPhotoView(on) {
    showingPhoto = on;
    $("#compare").setAttribute("aria-pressed", on);
    $("#compare").textContent = on ? "Show effect" : "Show photo";
    fit();
  }

  /* ---- opening, closing, moving along ---- */
  function show(frame) {
    if (!frame.grid) return say("Still drawing that one.");
    open = frame;
    showingPhoto = false;
    heldFrom = null;
    controls();
    if (!viewer.open) viewer.showModal();
    watchZoom();
    setPhotoView(false);
    Exporter.show(frame, () => drawing);
  }
  function close() {
    if (!viewer.open) return;
    Exporter.reset();
    viewer.close();
    Effects.release(big);
  }
  viewer.addEventListener("close", () => {
    Exporter.reset();
    const frame = open;
    open = null;
    if (frame) {
      paintOnWall(frame);
      frame.el.focus({ preventScroll: true });
    }
  });
  function step(by) {
    paintOnWall(open);
    show(pieces[(pieces.indexOf(open) + by + pieces.length) % pieces.length]);
  }

  // One render at a time, always finishing on the newest settings.
  let rendering = false,
    wanted = null,
    drawing = Promise.resolve(); // settles when no render is waiting
  function change(key, value) {
    if (!open) return;
    open.settings[key] = value;
    controls();
    wanted = open;
    if (!rendering) drawing = render();
  }
  async function render() {
    rendering = true;
    viewer.classList.add("busy");
    while (wanted) {
      const frame = wanted;
      wanted = null;
      try {
        const mine = hanging,
          grid = await frameGrid(frame),
          wallGrid = await frameWallGrid(frame);
        if (mine !== hanging) continue;
        frame.grid = grid;
        frame.wallGrid = wallGrid;
        if (open === frame) {
          if (showingPhoto) setPhotoView(false);
          else fit();
        } else paintOnWall(frame);
      } catch (error) {
        console.error(error);
        say(error.message);
      }
    }
    rendering = false;
    viewer.classList.remove("busy");
    Exporter.refresh();
  }

  /* ---- swiping between frames, unless the page is pinch-zoomed ---- */
  const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
  // A zoomed picture has to be free to pan in any direction.
  function watchZoom() {
    viewer.classList.toggle("zoomed", zoomed());
  }
  window.visualViewport?.addEventListener("resize", watchZoom);

  let swipeFrom = null;
  // A second finger is not primary, so a pinch never counts as a swipe.
  stage.onpointerdown = (e) =>
    (swipeFrom = e.isPrimary && !zoomed() ? e.clientX : null);
  stage.onpointercancel = () => (swipeFrom = null);
  stage.onpointerup = (e) => {
    if (swipeFrom !== null && !zoomed() && Math.abs(e.clientX - swipeFrom) > 60)
      step(e.clientX < swipeFrom ? 1 : -1);
    swipeFrom = null;
  };

  /* ---- keys ---- */
  addEventListener("keydown", (e) => {
    if (!viewer.open || $("#options").open) return;
    const tag = e.target.tagName;
    // Holding Space shows the photo. On a button it presses the button.
    if (e.code === "Space" && !/INPUT|SELECT|BUTTON/.test(tag)) {
      e.preventDefault();
      if (e.repeat) return;
      heldFrom = showingPhoto;
      setPhotoView(true);
    }
    if (/INPUT|SELECT/.test(tag)) return;
    if (e.key === "ArrowRight") step(1);
    if (e.key === "ArrowLeft") step(-1);
  });
  function letGo() {
    if (heldFrom === null) return;
    const back = heldFrom;
    heldFrom = null;
    if (open) setPhotoView(back);
  }
  addEventListener("keyup", (e) => {
    if (e.code === "Space") letGo();
  });
  addEventListener("blur", letGo);

  for (const [value, name] of Object.entries(PALETTES))
    $("#palette").add(new Option(name, value));
  size.oninput = () => change("cells", sizeFromSlider());
  size.onkeydown = sizeKey;
  $("#colors").oninput = (e) => change("colors", +e.target.value);
  $("#palette").onchange = (e) => change("palette", e.target.value);
  $("#vibrance").oninput = (e) => setVibrance(+e.target.value);
  $("#compare").onclick = () => setPhotoView(!showingPhoto);
  $("#back").onclick = close;
  $("#prev").onclick = () => step(-1);
  $("#next").onclick = () => step(1);

  return { show, close, fit };
})();
