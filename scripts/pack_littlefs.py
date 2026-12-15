#!/usr/bin/env python3
"""Gzip-pack app/dist into firmware/data for ESP32 LittleFS."""

from __future__ import annotations

import gzip
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = ROOT / "app" / "dist"
DATA_DIR = ROOT / "firmware" / "data"


def main() -> None:
    if not DIST_DIR.exists():
        raise SystemExit(f"Missing {DIST_DIR}. Run npm run build first.")

    if DATA_DIR.exists():
        shutil.rmtree(DATA_DIR)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    total_raw = 0
    total_gz = 0
    for src in DIST_DIR.rglob("*"):
        if src.is_dir():
            continue
        rel = src.relative_to(DIST_DIR)
        raw = src.read_bytes()
        total_raw += len(raw)

        # Keep LittleFS filenames short and clean; ESPAsyncWebServer serves *.gz transparently
        dst = DATA_DIR / (str(rel) + ".gz")
        dst.parent.mkdir(parents=True, exist_ok=True)
        gz = gzip.compress(raw, compresslevel=9, mtime=0)
        dst.write_bytes(gz)
        total_gz += len(gz)
        print(f"  {rel} -> {dst.name} ({len(raw) // 1024} KB -> {len(gz) // 1024} KB)")

    print(f"Packed LittleFS data: {total_raw // 1024} KB raw -> {total_gz // 1024} KB gzip")


if __name__ == "__main__":
    main()
