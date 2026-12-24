# Studs n Stitches

Turn a photo into bricks, pixels, mosaic, fuse beads, cross-stitch, knitting or print dots. It runs in your browser or as a Mac app, and your photos never leave your device.

![The gallery wall, with one photo in each of the seven effects](examples/wall.png)

**[Open Studs n Stitches](https://jettjlynch.github.io/studs-n-stitches/)**

Before 1.0 it was called Pixel Maker.

## Use it

1. Press the yellow button to add a photo. You can also drop one on the page or paste it.
2. Every frame on the wall redraws with your photo. Open one to see it up close.
3. Change the size, the number of colours or the palette. Hold Space, or press **Show photo**, to compare with the original.
4. Press **Save PNG**. **Options** has the file type, size, transparent background, **Copy** and **Share**.

The arrow keys, a swipe, or **Prev** and **Next** move between effects.

![A photo opened in Bricks, with its controls](examples/bricks.png)

## Saving

| Effect     | File       | Size                                     |
| ---------- | ---------- | ---------------------------------------- |
| Pixels     | PNG or SVG | 1×, 4×, 8× or any whole number up to 32× |
| Bricks     | PNG        | Four sizes, below                        |
| The others | PNG        | Fixed print size, up to 15.5 megapixels  |

Pixels and Bricks can have a transparent background. A Pixels PNG can be up to 32 megapixels; SVG has no limit.

| Bricks size | Pixels per brick | A 64 × 44 grid becomes |
| ----------- | ---------------- | ---------------------- |
| Small       | 32               | 2,048 × 1,408          |
| Medium      | 64               | 4,096 × 2,816          |
| Large       | 128              | 8,192 × 5,632          |
| Full        | 512              | 32,768 × 22,528        |

Full is meant for large prints: that example is about 100 MB. The limit is 800 megapixels, or 200 on phones and tablets, and **Options** turns off any size above it. A long export can be cancelled.

Saving Bricks needs [`CompressionStream`](https://developer.mozilla.org/en-US/docs/Web/API/CompressionStream) and works in Safari 16.4, Chrome 100, Firefox 113 or later.

## Run it offline

Download the repository and open `web/index.html`. Keep the rest of `web/` beside it. There is no server, build step or network request.

## Mac app

Requires macOS 12 or later, Xcode command line tools and Python 3.9+.

```sh
python3 -m venv .venv
. .venv/bin/activate
pip install .
bash app/build.sh
open dist/StudsNStitches.app
```

The build also creates `dist/StudsNStitches-mac.zip`. The app runs on Apple silicon and Intel, and is ad-hoc signed, not notarised. Open photos with Cmd-O and save the open picture with Cmd-S. It uses the system's WebKit; saving Bricks from it on macOS 12 is untested.

If you built an earlier version, delete `PixelMaker.app`. macOS treats both as the same app.

## Command line

The Python tool makes pixel art only, and is still called `pixel-maker`. Install it with the first three steps above, then run:

```sh
pixel-maker photo.jpg -o out.png --cells 64 --colors 16 --svg out.svg
pixel-maker --help
```

![The Great Wave before and after](examples/hero.png)

## How it works

```text
photo -> sampling -> palette bands -> cleanup -> recolour -> draw the effect
```

OKLab sampling chooses a representative colour for each cell. Shared tone bands keep shapes when you switch palettes. Cleanup removes isolated cells and small boundary bumps. Each effect then draws the grid of colours in its own material.

| Folder             | Purpose                                                                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web/`             | The app: `wall.js` is the gallery, `viewer.js` the single-frame view, `export.js` saving, `photos.js` loading, `engine.js` the colour grid and `bricks.js` the brick renderer |
| `web/effects/`     | One file per effect, and `common.js`, which explains the interface they share                                                                                                 |
| `web/assets/`      | Sample photos and material textures, stored as scripts so they work from a local file                                                                                         |
| `app/`             | Swift WebKit wrapper, icon and build script                                                                                                                                   |
| `src/pixel_maker/` | Python library and command line                                                                                                                                               |
| `scripts/`         | `bundle_images.py` writes `web/assets/`; `make_examples.py` renders the pixel art examples                                                                                    |
| `tests/`           | Python tests, and browser checks                                                                                                                                              |

To add an effect, copy a file in `web/effects/`, load it in `index.html` and add its id to `ORDER` in `wall.js`.

The browser loads classic scripts, so local files work without a server. `engine.js` also runs in a Blob worker, and on the page if a worker cannot start. The Mac app and Pages use the same `web/` folder.

## Development and checks

Use Node.js for the parity tests and Playwright with Chromium and WebKit for the browser checks.

```sh
pip install -e '.[test]'
python -m pytest -q
npm install --no-save --package-lock=false playwright
npx playwright install chromium webkit
node tests/gallery_check.cjs chromium
node tests/gallery_check.cjs webkit
node tests/export_check.cjs chromium
node tests/export_check.cjs webkit
```

If Playwright is already installed elsewhere, set `PLAYWRIGHT_PATH` to its module directory. Python tests skip Node-dependent checks when Node is missing; a release check needs Node and no skipped tests.

The parity tests run `web/engine.js` and the Python engine on the same pixels. Some comparisons allow up to 0.4% differing cells for floating-point rounding; others require exact equality. Keep arithmetic order and seeded palette selection aligned when changing either engine.

Copy and Share are checked with stand-ins, so try them by hand. Format Python with Black, web and browser-test files with Prettier, and Swift with `swift-format`.

## Licence

[MIT](LICENSE). The font has its own licence, below.

## Credits

**Photos.** All from Wikimedia Commons, cropped and resized.

| Sample       | Photo                                                                                                          | By                        | Licence       |
| ------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------- |
| Bricks       | [Scarlet macaw](https://commons.wikimedia.org/wiki/File:Parrot_in_venezuela_near_National_park_of_Canaima.jpg) | Pimnl                     | Public domain |
| Pixels       | [Balloons](https://commons.wikimedia.org/wiki/File:Balloons_Colorful_Shooting_Gallery_Folk_Festival.jpg)       | Hans Braxmeier            | CC0           |
| Mosaic       | [Red-eyed tree frog](https://commons.wikimedia.org/wiki/File:Red_eyed_tree_frog_edit2.jpg)                     | Carey James Balboa        | Public domain |
| Fuse beads   | [Cinnamon clownfish](https://commons.wikimedia.org/wiki/File:Cinnamon_clownfish_right_side.jpg)                | Bruxton                   | CC0           |
| Cross-stitch | [Sunflower](https://commons.wikimedia.org/wiki/File:Sunflower_Public_Domain.jpg)                               | Don McCulley              | CC0           |
| Knitting     | [Red fox](<https://commons.wikimedia.org/wiki/File:Red_fox_sitting_in_the_snow_(55104387112).jpg>)             | Yellowstone National Park | Public domain |
| Print dots   | [Common kingfisher](https://commons.wikimedia.org/wiki/File:00A17_common_kingfisher_Adatt_Kole.jpg)            | Drsssuresh1961            | CC0           |

**Textures.** The brick, bead, thread, cloth and knitting textures are generated images, made for this project. The bead, thread, cloth and knitting ones were made with Google's Nano Banana. The mosaic's stone, glass and gold are renders of models made for it.

**Font.** [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), copyright 2022 The Bricolage Grotesque Project Authors, under the [SIL Open Font License 1.1](web/fonts/OFL.txt).

**Command line examples.** The Great Wave off Kanagawa, after Hokusai, is public domain. The image is a modern recut copy, referenced from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:The_Great_Wave_off_Kanagawa.jpg); exact scan provenance is not verified.
