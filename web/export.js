// Saving, copying and sharing the open picture, and the Options sheet. Inside the
// Mac app the native save panel takes over; in a browser it is a download.
"use strict";
const Exporter = (() => {
  // Bricks are written a line at a time, so they can pass the canvas limit.
  // Phones and tablets stop at 200 megapixels, about the largest photo a phone
  // takes.
  const LARGE_BRICK_PIXELS = 200e6,
    MAX_BRICK_PIXELS = 800e6,
    MAX_PIXELS = 32e6,
    PIECE = 8 * 1024 * 1024, // bytes handed to the Mac app at a time
    BAD_SCALE = "Choose a whole number from 1 to 32.",
    coarse = matchMedia("(pointer: coarse)");
  const TYPES = { png: "image/png", svg: "image/svg+xml" };
  const BRICK_NAMES = { 32: "Small", 64: "Medium", 128: "Large", 512: "Full" };

  const sheet = $("#options"),
    custom = $("#customScale");
  // What the sheet has chosen. It carries over from one frame to the next.
  const options = {
    format: "png",
    scale: 8,
    custom: false,
    brick: 64,
    transparent: false,
  };
  let frame = null,
    settled = null, // resolves once the frame's grid matches its controls
    job = null, // the one export in progress
    prepared = null, // files that lost their chance to be shared
    flash = "", // "PNG saved", briefly, on the Save button
    flashTimer = 0,
    badScale = false;

  /* ---- what would be saved ---- */
  const formatNow = () =>
    frame.effect.id === "pixels" ? options.format : "png";
  const brickLimit = () =>
    coarse.matches ? LARGE_BRICK_PIXELS : MAX_BRICK_PIXELS;
  const brickPixels = (grid, size) => grid.W * size * grid.H * size;
  // The chosen brick size, or the largest smaller one that fits. 0 if none does.
  const brickSize = (grid) =>
    Math.max(
      0,
      ...Object.keys(BRICK_NAMES)
        .map(Number)
        .filter(
          (size) =>
            size <= options.brick && brickPixels(grid, size) <= brickLimit(),
        ),
    );

  function pixelSize() {
    const { effect, grid } = frame;
    if (effect.id === "bricks") {
      const size = brickSize(grid);
      return size ? [grid.W * size, grid.H * size] : null;
    }
    if (effect.id === "pixels")
      return [grid.W * options.scale, grid.H * options.scale];
    return Effects.printSize(effect, grid);
  }

  // Why this picture cannot be saved as chosen, or "".
  function problem() {
    const size = pixelSize();
    if (!size)
      return `Too large to save on this device. Move ${frame.effect.across} down to save it.`;
    if (
      frame.effect.id === "pixels" &&
      formatNow() === "png" &&
      size[0] * size[1] > MAX_PIXELS
    )
      return "Too large to save at this scale. Choose a smaller one in Options.";
    return "";
  }

  /* ---- making the file ---- */
  const canvasBlob = (canvas) =>
    new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob
            ? resolve(blob)
            : reject(Error("The PNG could not be made. Try a smaller size.")),
        "image/png",
      ),
    );

  async function make(target, format, signal, onProgress) {
    await settled();
    signal.throwIfAborted();
    const { effect, settings } = target;
    const grid =
      options.transparent && ["bricks", "pixels"].includes(effect.id)
        ? await frameGrid(target, settings.cells, true)
        : target.grid;
    signal.throwIfAborted();
    let blob;
    if (effect.id === "bricks") {
      const size = brickSize(grid);
      if (!size) throw Error(problem());
      blob = await Bricks.png(grid, {
        size,
        vibrance: settings.vibrance / 100,
        signal,
        onProgress,
      });
    } else if (effect.id === "pixels") {
      const { scale } = options;
      if (format === "svg")
        blob = new Blob([toSvg(grid, scale)], { type: TYPES.svg });
      else {
        if (grid.W * scale * grid.H * scale > MAX_PIXELS)
          throw Error("Too large to make. Choose a smaller scale.");
        const image = toImageData(grid, scale),
          canvas = Effects.canvas(image.width, image.height);
        canvas.getContext("2d").putImageData(image, 0, 0);
        blob = await canvasBlob(canvas);
        Effects.release(canvas);
      }
    } else blob = await Effects.png(effect, grid, source(target));
    signal.throwIfAborted();
    return blob;
  }

  function download(blob, name) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  function base64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  // Hand a file to the Mac app, or download it. Resolves with what happened.
  async function deliver(blob, name, format, signal) {
    const native = window.webkit?.messageHandlers?.pmSave;
    if (!native) {
      download(blob, name);
      return `${format.toUpperCase()} saved`;
    }
    // A large picture goes over in pieces, so it is never in memory many times
    // at once. The first carries the name; the last opens the save panel.
    for (let at = 0; at < blob.size; at += PIECE) {
      const piece = { data: await base64(blob.slice(at, at + PIECE)) };
      if (at === 0) piece.name = name;
      piece.last = at + PIECE >= blob.size;
      signal.throwIfAborted();
      await native.postMessage(piece);
    }
    return `${format.toUpperCase()} ready`;
  }

  /* ---- save, copy, share ---- */
  // Messages go to the sheet while it is open, as it covers the page.
  function tell(text) {
    if (sheet.open) $("#status").textContent = text;
    else if (text) say(text);
  }

  const lostItsClick = (error) => error.name === "NotAllowedError";

  // action is "save", "copy" or "share".
  async function run(action) {
    if (!frame || job) return;
    if (action === "share" && prepared) return shareAgain();
    if (
      action === "copy" &&
      !(navigator.clipboard?.write && window.ClipboardItem)
    )
      return tell("Copy is unavailable here. Use Save to download the image.");
    if (sheet.open && badScale) return tell(BAD_SCALE);
    const why = problem();
    if (why) return tell(why);

    const target = frame,
      type = action === "copy" ? "png" : formatNow(),
      name = `studs-n-stitches-${target.effect.id}.${type}`,
      controller = new AbortController(),
      { signal } = controller,
      mine = {
        action,
        controller,
        inSheet: sheet.open,
        bricks: target.effect.id === "bricks",
        done: 0,
      };
    job = mine;
    clearFlash();
    tell("");
    refresh();
    const onProgress = (done) => {
      if (job !== mine) return;
      mine.done = done;
      if (sheet.open)
        $("#status").textContent =
          `Rendering bricks ${Math.floor(done * 100)}%`;
      refresh();
    };
    try {
      // Safari only allows a clipboard write made directly from the click, so
      // Copy starts at once. The others let the button change first.
      if (action !== "copy") await pause();
      signal.throwIfAborted();
      const blob = make(target, type, signal, onProgress);
      blob.catch(() => {}); // Reported by whichever await takes it.
      if (action === "copy") {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": blob }),
        ]);
        tell("Image copied as PNG.");
      } else if (action === "share") {
        const files = [new File([await blob], name, { type: TYPES[type] })];
        signal.throwIfAborted();
        if (!navigator.canShare?.({ files }))
          return tell("Sharing is unavailable here. Use Save instead.");
        try {
          await navigator.share({ files });
        } catch (error) {
          // Browsers only share soon after a click, and a large picture can take
          // longer than that to make. It is ready now, so one more click will do.
          if (!lostItsClick(error)) throw error;
          prepared = files;
          return tell("Your picture is ready. Press Share again.");
        }
        tell("Shared.");
      } else {
        const result = await deliver(await blob, name, type, signal);
        if (sheet.open) tell(result + ".");
        else showFlash(result);
      }
    } catch (error) {
      if (!signal.aborted && error.name !== "AbortError") {
        console.error(error);
        tell(
          action === "copy"
            ? "Could not copy the image. Use Save instead."
            : error.message || "Could not save. Try again.",
        );
      }
    } finally {
      if (job === mine) {
        job = null;
        refresh();
      }
    }
  }

  async function shareAgain() {
    const files = prepared;
    prepared = null;
    try {
      await navigator.share({ files });
      tell("Shared.");
    } catch (error) {
      if (error.name !== "AbortError")
        tell("Could not share the picture. Use Save instead.");
    }
  }

  function cancel() {
    if (!job) return;
    job.controller.abort();
    job = null;
    refresh();
  }

  /* ---- what the shelf and sheet show ---- */
  function clearFlash() {
    clearTimeout(flashTimer);
    flash = "";
  }
  function showFlash(text) {
    clearFlash();
    flash = text;
    flashTimer = setTimeout(() => {
      flash = "";
      refresh();
    }, 1600);
  }

  const press = (group, value) => {
    for (const b of $(group).children)
      b.setAttribute("aria-pressed", b.dataset.value === String(value));
  };

  function canShare(format) {
    const probe = new File([""], "picture." + format, { type: TYPES[format] });
    return !!(navigator.share && navigator.canShare?.({ files: [probe] }));
  }

  function refresh() {
    if (!frame?.grid) return;
    const { effect, grid } = frame,
      bricks = effect.id === "bricks",
      pixels = effect.id === "pixels",
      format = formatNow(),
      size = pixelSize(),
      why = problem(),
      saving = job?.action === "save" && !job.inSheet;

    const save = $("#save");
    save.textContent = saving
      ? job.done
        ? `Saving ${Math.floor(job.done * 100)}%`
        : "Saving"
      : flash || "Save " + format.toUpperCase();
    save.disabled = !!job || !!flash || !!why;
    $("#optionsButton").textContent =
      saving && job.bricks ? "Cancel" : "Options";
    $("#limit").textContent = why;
    $("#limit").hidden = !why;

    $("#formats").hidden = !pixels;
    $("#scales").hidden = !pixels;
    $("#customRow").hidden = !pixels || !options.custom;
    $("#brickSizes").hidden = !bricks;
    $("#transparentRow").hidden = !(bricks || pixels);
    press("#formats", options.format);
    press("#scales", options.custom ? "custom" : options.scale);
    const used = bricks ? brickSize(grid) : 0;
    for (const b of $("#brickSizes").children)
      b.disabled = brickPixels(grid, +b.dataset.value) > brickLimit();
    press("#brickSizes", used);
    $("#transparent").checked = options.transparent;

    $("#pixelSize").textContent = size ? `${size[0]} × ${size[1]} px` : "";
    const each = pixels
      ? `Each pixel becomes a ${options.scale} × ${options.scale} block.`
      : used
        ? `Each brick is ${used} × ${used} pixels.`
        : "";
    $("#hint").textContent = each;
    $("#hint").hidden = !each;
    const tooLarge = bricks
      ? Object.keys(BRICK_NAMES)
          .filter((s) => brickPixels(grid, s) > brickLimit())
          .map((s) => BRICK_NAMES[s])
      : [];
    $("#sheetLimit").textContent =
      why ||
      (tooLarge.length
        ? `${new Intl.ListFormat("en-GB").format(tooLarge)} ${tooLarge.length > 1 ? "are" : "is"} too large for this picture${coarse.matches ? " on this device" : ""}.`
        : "");
    $("#sheetLimit").hidden = !$("#sheetLimit").textContent;
    $("#warning").hidden = !(
      used && brickPixels(grid, used) >= LARGE_BRICK_PIXELS
    );

    $("#sheetSave").textContent = "Save " + format.toUpperCase();
    for (const id of ["#sheetSave", "#copy", "#share"])
      $(id).disabled = !!job || !!why;
    $("#share").hidden = !canShare(format);
    $("#closeOptions").textContent = job ? "Cancel" : "Close";
  }

  /* ---- the sheet ---- */
  function openSheet() {
    if (!frame || job) return;
    clearFlash();
    badScale = false;
    custom.value = options.scale;
    $("#status").textContent = "";
    sheet.showModal();
    refresh();
  }
  const closeSheet = () => sheet.open && sheet.close();

  function choose(change) {
    prepared = null;
    Object.assign(options, change);
    $("#status").textContent = "";
    refresh();
  }
  function setScale() {
    const n = Number(custom.value);
    badScale = !Number.isInteger(n) || n < 1 || n > 32;
    prepared = null;
    if (badScale) $("#status").textContent = BAD_SCALE;
    else choose({ scale: n });
  }

  $("#optionsButton").onclick = () => (job ? cancel() : openSheet());
  $("#closeOptions").onclick = closeSheet;
  // However the sheet closes, Esc included, anything started from it stops.
  sheet.addEventListener("close", () => {
    if (job?.inSheet) cancel();
    prepared = null;
    badScale = false;
    // This event arrives late, so leave a control that already has focus alone.
    if (!document.activeElement.matches("button, input, select"))
      $("#optionsButton").focus({ preventScroll: true });
  });
  // A click on the backdrop lands on the dialog itself.
  sheet.addEventListener("click", (e) => {
    if (e.target === sheet) closeSheet();
  });
  $("#formats").onclick = ({ target }) => {
    const { value } = target.dataset;
    if (value) choose({ format: value });
  };
  $("#scales").onclick = ({ target }) => {
    const { value } = target.dataset;
    if (!value) return;
    badScale = false;
    if (value === "custom") {
      choose({ custom: true });
      custom.value = options.scale;
      custom.focus();
    } else choose({ custom: false, scale: +value });
  };
  $("#brickSizes").onclick = ({ target }) => {
    const { value } = target.dataset;
    if (value) choose({ brick: +value });
  };
  custom.oninput = setScale;
  $("#transparent").onchange = (e) => choose({ transparent: e.target.checked });
  $("#save").onclick = () => run("save");
  $("#sheetSave").onclick = () => run("save");
  $("#copy").onclick = () => run("copy");
  $("#share").onclick = () => run("share");

  // Cmd-S in the Mac app does what the Save button says.
  window.pmSave = () => {
    if (!frame) return say("Open a picture first, then press Cmd-S.");
    run("save");
  };

  // Forget the frame, and abandon whatever it had started.
  function reset() {
    cancel();
    clearFlash();
    closeSheet();
    frame = null;
  }
  function show(next, whenSettled) {
    reset();
    frame = next;
    settled = whenSettled;
    refresh();
  }

  return { show, refresh, reset };
})();
