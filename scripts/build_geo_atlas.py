"""Downloads 8 CC0 1k PBR terrain textures from Poly Haven and packs them into
3 opaque RGB 2048x1024 WebP atlases (4 cols x 2 rows of 512x512 tiles) under
src/assets/textures/ for zero-network runtime GPU splatting in PlanetGen.
"""

from __future__ import annotations

import io
import json
import os
import urllib.request
from pathlib import Path

from PIL import Image, ImageStat

HEADERS = {"User-Agent": "PlanetGen/0.3.5 (local atlas builder)"}
TILE = 512
COLS = 4
ROWS = 2
ATLAS_W = TILE * COLS
ATLAS_H = TILE * ROWS

# Slot index -> (slug, human description)
SLOTS = [
    ("leafy_grass", "Forest canopy / dense vegetation"),
    ("aerial_grass_rock", "Sedimentary plain / soil"),
    ("sand_01", "Aeolian sand dunes"),
    ("cliff_side", "Stratified alpine rock"),
    ("mud_cracked_dry_03", "Fractured basalt / volcanic crust"),
    ("snow_field_aerial", "Fractured glacial ice / snow"),
    ("aerial_ground_rock", "Cratered regolith"),
    ("aerial_beach_02", "Coastal sediment / fluid bed"),
]

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "src" / "assets" / "textures"


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_image(url: str) -> Image.Image:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = resp.read()
    return Image.open(io.BytesIO(data))


def pick_url(file_data: dict, map_name: str, res: str = "1k") -> str | None:
    node = file_data.get(map_name, {}).get(res, {})
    for fmt in ("jpg", "png"):
        url = node.get(fmt, {}).get("url")
        if url:
            return url
    return None


def resize_tile(img: Image.Image, mode: str) -> Image.Image:
    converted = img.convert(mode)
    if converted.size != (TILE, TILE):
        converted = converted.resize((TILE, TILE), Image.Resampling.LANCZOS)
    return converted


def normalize_diffuse_midtone(img: Image.Image, target_lum: float = 148.0) -> Image.Image:
    """Gently balances tile luminance so palette tinting stays even across planet classes."""
    rgb = img.convert("RGB")
    stat = ImageStat.Stat(rgb)
    r_m, g_m, b_m = stat.mean[:3]
    lum = max(16.0, 0.2126 * r_m + 0.7152 * g_m + 0.0722 * b_m)
    scale = max(0.55, min(1.85, target_lum / lum))

    def lut(v: int) -> int:
        # Mild contrast-preserving scaling around mid-range
        return max(0, min(255, int(round(v * scale))))

    table = [lut(i) for i in range(256)] * 3
    return rgb.point(table)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    albedo_atlas = Image.new("RGB", (ATLAS_W, ATLAS_H), (128, 128, 128))
    normal_atlas = Image.new("RGB", (ATLAS_W, ATLAS_H), (128, 128, 255))
    mask_atlas = Image.new("RGB", (ATLAS_W, ATLAS_H), (128, 200, 255))

    for i, (slug, desc) in enumerate(SLOTS):
        col = i % COLS
        row = i // COLS
        ox = col * TILE
        oy = row * TILE
        print(f"[{i + 1}/8] Fetching {slug} ({desc})...")
        meta = fetch_json(f"https://api.polyhaven.com/files/{slug}")

        diff_url = pick_url(meta, "Diffuse")
        norm_url = pick_url(meta, "nor_gl")
        rough_url = pick_url(meta, "Rough")
        disp_url = pick_url(meta, "Displacement")
        ao_url = pick_url(meta, "AO")
        arm_url = pick_url(meta, "arm")

        if not diff_url or not norm_url:
            raise RuntimeError(f"Missing Diffuse or nor_gl for {slug}")

        diff = normalize_diffuse_midtone(resize_tile(download_image(diff_url), "RGB"), 148.0)
        norm = resize_tile(download_image(norm_url), "RGB")

        arm_img = resize_tile(download_image(arm_url), "RGB") if arm_url else None
        if rough_url:
            rough = resize_tile(download_image(rough_url), "L")
        elif arm_img is not None:
            rough = arm_img.getchannel("G")
        else:
            rough = Image.new("L", (TILE, TILE), 205)

        if disp_url:
            disp = resize_tile(download_image(disp_url), "L")
        else:
            disp = Image.new("L", (TILE, TILE), 128)

        if ao_url:
            ao = resize_tile(download_image(ao_url), "L")
        elif arm_img is not None:
            ao = arm_img.getchannel("R")
        else:
            ao = Image.new("L", (TILE, TILE), 235)

        mask = Image.merge("RGB", (disp, rough, ao))

        albedo_atlas.paste(diff, (ox, oy))
        normal_atlas.paste(norm, (ox, oy))
        mask_atlas.paste(mask, (ox, oy))

    albedo_path = OUT_DIR / "geo_albedo_atlas.webp"
    normal_path = OUT_DIR / "geo_normal_atlas.webp"
    mask_path = OUT_DIR / "geo_mask_atlas.webp"

    quality = 86
    for q in (86, 82, 78, 72):
        quality = q
        albedo_atlas.save(albedo_path, "WEBP", quality=q, method=6)
        normal_atlas.save(normal_path, "WEBP", quality=min(90, q + 2), method=6)
        mask_atlas.save(mask_path, "WEBP", quality=q, method=6)
        total_mb = (
            os.path.getsize(albedo_path)
            + os.path.getsize(normal_path)
            + os.path.getsize(mask_path)
        ) / (1024 * 1024)
        print(f"Quality {q}: total = {total_mb:.2f} MB")
        if total_mb <= 3.5:
            break

    lic_lines = [
        "PlanetGen Embedded Geological PBR Atlas - CC0 Public Domain",
        "",
        "Source: Poly Haven (https://polyhaven.com/)",
        "License: Creative Commons CC0 1.0 Universal (Public Domain Dedication)",
        "https://creativecommons.org/publicdomain/zero/1.0/",
        "",
        "Included 512x512 seamless tiles (4x2 atlas, 2048x1024 RGB WebP):",
    ]
    for i, (slug, desc) in enumerate(SLOTS):
        lic_lines.append(f"  Slot {i}: {slug} - {desc} (https://polyhaven.com/a/{slug})")
    lic_lines.extend(
        [
            "",
            "Packed files:",
            "  geo_albedo_atlas.webp : RGB = normalized diffuse albedo",
            "  geo_normal_atlas.webp : RGB = OpenGL tangent-space normal (nor_gl)",
            "  geo_mask_atlas.webp   : R = displacement/height, G = roughness, B = ambient occlusion",
            "",
            "No attribution is legally required under CC0; credits are included for provenance.",
        ]
    )
    (OUT_DIR / "LICENSE-CC0.txt").write_text("\n".join(lic_lines) + "\n", encoding="utf-8")

    for p in (albedo_path, normal_path, mask_path):
        print(f"  {p.name}: {os.path.getsize(p) / 1024:.1f} KB")
    print(f"Done at WebP quality {quality}.")


if __name__ == "__main__":
    main()
