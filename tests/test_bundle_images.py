"""The image bundler keeps the picture and drops what a photo says about its owner."""

import io
import sys
from pathlib import Path

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import bundle_images  # noqa: E402


def jpeg(**options):
    image = Image.effect_noise((64, 48), 80).convert("RGB")
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", **options)
    return buffer.getvalue()


@pytest.mark.parametrize("progressive", [False, True])
def test_notes_go_and_the_picture_stays(progressive):
    exif = Image.Exif()
    exif[0x010F] = "PRIVATE-CAMERA"
    noted = jpeg(
        exif=exif, comment=b"PRIVATE-COMMENT", icc_profile=b"PRIVATE-PROFILE", progressive=progressive
    )
    clean = bundle_images.without_metadata(noted + b"PRIVATE-TRAILER")
    assert noted.count(b"PRIVATE") == 3
    assert b"PRIVATE" not in clean
    with Image.open(io.BytesIO(noted)) as before, Image.open(io.BytesIO(clean)) as after:
        assert before.tobytes() == after.tobytes()
    assert bundle_images.without_metadata(clean) == clean


def test_damaged_files_are_refused():
    whole = jpeg()
    for data in (b"", b"not a jpeg", whole[:30], whole[:-2]):
        with pytest.raises(SystemExit):
            bundle_images.without_metadata(data)


def test_only_plain_names_reach_the_script(tmp_path, monkeypatch):
    monkeypatch.setattr(bundle_images, "ASSETS", tmp_path / "assets")
    for name in ('a"+b.jpg', "a b.jpg", "a\nb.jpg"):
        path = tmp_path / name
        path.write_bytes(jpeg())
        with pytest.raises(SystemExit):
            bundle_images.bundle("samples", path)
    assert not (tmp_path / "assets").exists()
    path = tmp_path / "plain-name_1.jpg"
    path.write_bytes(jpeg())
    bundle_images.bundle("samples", path)
    assert (tmp_path / "assets/samples/plain-name_1.js").exists()
