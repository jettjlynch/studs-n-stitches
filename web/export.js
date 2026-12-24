// Saving the open picture. Inside the Mac app the native save panel takes over;
// in a browser it is a download.
"use strict";
const Exporter = (() => {
  function download(blob, name) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  // Hand a file to the Mac app, or download it. Resolves with what happened.
  async function deliver(blob, name) {
    const native = window.webkit?.messageHandlers?.pmSave;
    if (!native) {
      download(blob, name);
      return "PNG saved";
    }
    const address = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    native.postMessage({ name, data: address.split(",")[1] });
    return "PNG ready";
  }

  const png = async (effect, grid, photo) =>
    deliver(
      await Effects.png(effect, grid, photo),
      `studs-n-stitches-${effect.id}.png`,
    );

  return { png };
})();
