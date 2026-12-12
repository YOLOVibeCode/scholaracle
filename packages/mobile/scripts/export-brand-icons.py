#!/usr/bin/env python3
"""Resize Scholarmancy brand masters into every app, web, store, and extension size.

Masters live in packages/mobile/assets/brand/. Re-run after replacing a master PNG.
Does not talk to Play or EAS.
"""

from __future__ import annotations

import shutil
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
BRAND = ROOT / "assets" / "brand"
WEB_PUBLIC = ROOT.parent / "web" / "public"
WEB_APP = ROOT.parent / "web" / "app"
EXTENSION_ICONS = ROOT.parent / "browser-extension" / "icons"

NAVY = (0x0A, 0x16, 0x28)
NAVY_RGB = np.array(NAVY, dtype=np.float32)


def load_rgb(path: Path) -> Image.Image:
    return Image.open(path).convert("RGB")


def save_png(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="PNG", optimize=True)


def cover_square(image: Image.Image, size: int) -> Image.Image:
    return image.resize((size, size), Image.Resampling.LANCZOS)


def contain_on_navy(image: Image.Image, width: int, height: int) -> Image.Image:
    fill = image.getpixel((0, 0))
    canvas = Image.new("RGB", (width, height), fill)
    fitted = image.copy()
    fitted.thumbnail((width, height), Image.Resampling.LANCZOS)
    x = (width - fitted.width) // 2
    y = (height - fitted.height) // 2
    canvas.paste(fitted, (x, y))
    return canvas


def crop_to(image: Image.Image, width: int, height: int) -> Image.Image:
    scaled = image.copy()
    scale = max(width / image.width, height / image.height)
    new_size = (max(width, round(image.width * scale)), max(height, round(image.height * scale)))
    scaled = scaled.resize(new_size, Image.Resampling.LANCZOS)
    left = (scaled.width - width) // 2
    top = (scaled.height - height) // 2
    return scaled.crop((left, top, left + width, top + height))


def chroma_key_navy(image: Image.Image, *, near: float = 28.0, far: float = 52.0) -> Image.Image:
    rgb = np.asarray(image.convert("RGB"), dtype=np.float32)
    dist = np.linalg.norm(rgb - NAVY_RGB, axis=2)
    alpha = np.clip((dist - near) / max(far - near, 1.0), 0.0, 1.0)
    out = np.dstack([rgb.astype(np.uint8), (alpha * 255).astype(np.uint8)])
    return Image.fromarray(out, "RGBA")


def white_silhouette(rgba: Image.Image) -> Image.Image:
    arr = np.asarray(rgba)
    alpha = arr[:, :, 3]
    white = np.zeros_like(arr)
    white[:, :, 0:3] = 255
    white[:, :, 3] = alpha
    return Image.fromarray(white, "RGBA")


def pad_transparent(rgba: Image.Image, size: int, inner_ratio: float = 0.66) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    inner = max(1, int(size * inner_ratio))
    fitted = rgba.copy()
    fitted.thumbnail((inner, inner), Image.Resampling.LANCZOS)
    x = (size - fitted.width) // 2
    y = (size - fitted.height) // 2
    canvas.alpha_composite(fitted, (x, y))
    return canvas


def write_ico(source: Image.Image, path: Path, sizes: tuple[int, ...] = (16, 32, 48)) -> None:
    import io
    import struct

    blobs: list[bytes] = []
    for size in sizes:
        buf = io.BytesIO()
        cover_square(source, size).convert("RGBA").save(buf, format="PNG")
        blobs.append(buf.getvalue())
    offset = 6 + 16 * len(sizes)
    header = struct.pack("<HHH", 0, 1, len(sizes))
    entries = bytearray()
    for size, blob in zip(sizes, blobs, strict=True):
        w = 0 if size == 256 else size
        entries += struct.pack("<BBBBHHII", w, w, 0, 0, 1, 32, len(blob), offset)
        offset += len(blob)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(header + bytes(entries) + b"".join(blobs))


def copy_png(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dest)


def main() -> None:
    full = load_rgb(BRAND / "full-master.png")
    glyph = load_rgb(BRAND / "glyph-master.png")
    splash_src = load_rgb(BRAND / "splash-master.png")
    feature_src = load_rgb(BRAND / "feature-graphic-master.png")

    assets = ROOT / "assets"
    play = ROOT / "store-metadata" / "google-play"

    icon_1024 = cover_square(full, 1024)
    save_png(icon_1024, assets / "icon.png")
    save_png(icon_1024, WEB_PUBLIC / "logo.png")
    save_png(cover_square(full, 512), play / "icon.png")

    glyph_1024 = cover_square(glyph, 1024)
    save_png(cover_square(glyph, 128), WEB_PUBLIC / "logo-128.png")
    favicon_48 = cover_square(glyph, 48)
    save_png(favicon_48, WEB_PUBLIC / "favicon.png")
    save_png(favicon_48, assets / "favicon.png")
    save_png(cover_square(glyph, 16), WEB_PUBLIC / "favicon-16.png")
    save_png(cover_square(glyph, 32), WEB_PUBLIC / "favicon-32.png")
    write_ico(glyph, WEB_APP / "favicon.ico")

    keyed = chroma_key_navy(glyph_1024)
    save_png(pad_transparent(keyed, 512, 0.72), assets / "android-icon-foreground.png")
    save_png(Image.new("RGB", (512, 512), NAVY), assets / "android-icon-background.png")
    save_png(pad_transparent(white_silhouette(keyed), 432, 0.78), assets / "android-icon-monochrome.png")

    save_png(contain_on_navy(splash_src, 1024, 1536), assets / "splash-icon.png")
    save_png(crop_to(feature_src, 1024, 500).convert("RGB"), play / "feature-graphic.png")

    save_png(cover_square(glyph, 48), EXTENSION_ICONS / "icon-48.png")
    save_png(cover_square(glyph, 128), EXTENSION_ICONS / "icon-128.png")

    print("exported brand icons")


if __name__ == "__main__":
    main()
