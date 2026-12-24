"""Run the Pages staging step on a copy of web/ and check what it would publish."""

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github/workflows/pages.yml"
sys.path.insert(0, str(ROOT / "app"))

from web_files import loaded_files, missing_files  # noqa: E402


def stage_command():
    step = WORKFLOW.read_text().split("- name: Stage only the public app\n", 1)[1]
    script = step.split("run: |\n", 1)[1].split("      - uses:", 1)[0]
    return "\n".join(line.strip() for line in script.splitlines())


def files_in(folder):
    return {p.relative_to(folder) for p in folder.rglob("*") if p.is_file()}


def add(web, name):
    path = web / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("x")


def test_pages_publishes_every_web_file(tmp_path):
    web = tmp_path / "web"
    shutil.copytree(ROOT / "web", web, ignore=shutil.ignore_patterns("_bak", ".*"))
    add(web, "deeper/still/nested.bin")
    expected = files_in(web)
    for private in (
        "_bak/old.js",
        "assets/_bak/old.js",
        ".hidden",
        "assets/.hidden",
        ".private/notes.txt",
    ):
        add(web, private)

    subprocess.run(["bash", "-euc", stage_command()], cwd=tmp_path, check=True)

    public = tmp_path / "public"
    assert files_in(public) == expected
    assert missing_files(public) == []


def test_loaded_files_reach_the_bundles_named_later():
    loaded = loaded_files(ROOT / "web")
    assert {"wall.js", "fonts/bricolage.woff2", "effects/knit.js"} <= loaded
    bundles = {
        p.relative_to(ROOT / "web").as_posix()
        for p in (ROOT / "web/assets").rglob("*.js")
    }
    assert bundles == {name for name in loaded if name.startswith("assets/")}


def test_a_missing_file_is_named(tmp_path):
    web = tmp_path / "web"
    shutil.copytree(ROOT / "web", web)
    (web / "assets/materials/knit.js").rename(tmp_path / "knit.js")
    assert missing_files(web) == ["assets/materials/knit.js"]
