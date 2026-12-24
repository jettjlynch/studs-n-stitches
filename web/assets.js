// Images bundled as scripts in assets/, because a page opened from disk may not
// read pixels from an image file. Each script calls Assets.add with a data URL.
"use strict";
const Assets = (() => {
  const addresses = new Map(),
    loading = new Map();

  function run(name) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `assets/${name}.js`;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(Error("Part of the app did not load. Reload the page."));
      };
      document.head.append(script);
    });
  }

  async function decode(name) {
    if (!addresses.has(name)) await run(name);
    const image = new Image();
    image.src = addresses.get(name);
    await image.decode();
    return image;
  }

  // The decoded image for "materials/bead" and the like, loaded once.
  function image(name) {
    if (!loading.has(name))
      loading.set(
        name,
        decode(name).catch((error) => {
          loading.delete(name); // Let the next call try again.
          throw error;
        }),
      );
    return loading.get(name);
  }

  return { add: (name, address) => addresses.set(name, address), image };
})();
