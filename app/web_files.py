"""The files the web app loads. Run with a folder to check none of them is missing."""

import re
import sys
from html.parser import HTMLParser
from pathlib import Path


class _Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key in ("src", "href") and value and not re.match(r"\w+:|//|#", value):
                self.paths.append(value)


def loaded_files(web):
    """Return the paths, relative to web, that index.html leads the app to load.

    Covers its own links, the fonts and images the stylesheets name, and the
    image bundles in assets/ that scripts ask for by name later.
    """
    links = _Links()
    index = Path(web) / "index.html"
    if index.is_file():
        links.feed(index.read_text(encoding="utf-8"))
    found = {"index.html", *links.paths}
    for name in links.paths:
        path = Path(web) / name
        if not path.is_file():
            continue
        if path.suffix == ".css":
            text = path.read_text(encoding="utf-8")
            for url in re.findall(r"url\(\s*[\"']?([^\"')]+)", text):
                if not re.match(r"\w+:|//|#", url):
                    found.add((Path(name).parent / url).as_posix())
        elif path.suffix == ".js":
            text = path.read_text(encoding="utf-8")
            for material in re.findall(r"[\"'](materials/[\w-]+)[\"']", text):
                found.add(f"assets/{material}.js")
            for sample in re.findall(r"\bsample:\s*[\"']([\w-]+)[\"']", text):
                found.add(f"assets/samples/{sample}.js")
    return found


def missing_files(web):
    return sorted(
        name
        for name in loaded_files(web)
        if not (Path(web) / name).is_file() or not (Path(web) / name).stat().st_size
    )


if __name__ == "__main__":
    missing = missing_files(sys.argv[1])
    for name in missing:
        print(f"Missing web file: {sys.argv[1]}/{name}", file=sys.stderr)
    sys.exit(1 if missing else 0)
