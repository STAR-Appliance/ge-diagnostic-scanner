#!/usr/bin/env python3
"""
Compile unified offline GE Appliance ERD catalog (erd_catalog.json)
from:
  1) references/esphome-gea/erd-definitions/appliance_api_erd_definitions.json
  2) references/gehome/gehomesdk/erd/erd_codes.py (+ gehome values enums)
"""

from __future__ import annotations

import ast
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
ERD_DEF_PATH = ROOT / "references" / "esphome-gea" / "erd-definitions" / "appliance_api_erd_definitions.json"
GEHOME_CODES_PATH = ROOT / "references" / "gehome" / "gehomesdk" / "erd" / "erd_codes.py"
GEHOME_VALUES_DIR = ROOT / "references" / "gehome" / "gehomesdk" / "erd" / "values"

OUT_ROOT = ROOT / "erd_catalog.json"
OUT_APP = ROOT / "app" / "src" / "data" / "erd_catalog.json"

PASSPORT_IDS = {
    "0x0001", "0x0002", "0x0008", "0x0035", "0x0039", "0x003A", "0x003B", "0x003C",
    "0x0099", "0x0100", "0x0101", "0x0103", "0x0104", "0x0106", "0x0107",
    "0x101D", "0x1151", "0x1152", "0x1153", "0x1154", "0x1155", "0x1156", "0x1157",
    "0x1158", "0x1159", "0x115A", "0x115B", "0x115C", "0x115D",
}


def norm_erd(raw: str) -> str:
    val = int(raw.strip(), 16)
    return f"0x{val:04X}"


def classify_erd(erd_id: str, name: str, gehome_symbol: str = "") -> tuple[str, str]:
    """Return (appliance_group, role) where role in {'passport','fault','sensor','control','info'}."""
    low_name = f"{name} {gehome_symbol}".lower()
    code_int = int(erd_id, 16)

    # Role detection
    if erd_id in PASSPORT_IDS or any(
        k in low_name for k in ("model", "serial", "version", "personality", "brand", "appliance_type")
    ):
        role = "passport"
    elif any(k in low_name for k in ("fault", "error", "alert", "leak", "blocked_vent", "overpressure", "f_code")):
        role = "fault"
    elif any(k in low_name for k in ("control", "request", "desired", "setting", "remote_start", "lock")):
        role = "control"
    elif any(
        k in low_name
        for k in (
            "temp", "temperature", "thermistor", "rpm", "speed", "valve", "heater",
            "compressor", "door", "status", "state", "cycle", "time_remaining",
            "current", "humidity", "level", "tumble", "defrost", "fan", "evap",
        )
    ):
        role = "sensor"
    else:
        role = "info"

    # Appliance group detection
    if 0x1000 <= code_int <= 0x12FF and "wh_filter" not in low_name:
        group = "refrigerator"
    elif 0x6280 <= code_int <= 0x628F:
        group = "refrigerator"
    elif 0x2000 <= code_int <= 0x21FF:
        if "dryer" in low_name or "dryness" in low_name or "tumble" in low_name or "vent" in low_name or "damp" in low_name:
            group = "dryer"
        elif "washer" in low_name or "wash" in low_name or "spin" in low_name or "rinse" in low_name or "soil" in low_name or "dispense" in low_name:
            group = "washer"
        else:
            group = "laundry"
    elif erd_id == "0x3227":
        group = "washer"
    elif 0x0000 <= code_int <= 0x01FF or 0xD005 <= code_int <= 0xD030:
        group = "common"
    elif 0x3000 <= code_int <= 0x36FF or 0xD000 <= code_int <= 0xD2FF:
        group = "dishwasher"
    elif 0x5000 <= code_int <= 0x5FFF:
        group = "cooking"
    else:
        group = "other"

    return group, role


def extract_gehome_codes() -> dict[str, str]:
    """Parse ErdCode enum members from gehome erd_codes.py via AST."""
    tree = ast.parse(GEHOME_CODES_PATH.read_text(encoding="utf-8"))
    mapping: dict[str, str] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef) and node.name == "ErdCode":
            for stmt in node.body:
                if isinstance(stmt, ast.Assign) and len(stmt.targets) == 1:
                    target = stmt.targets[0]
                    if isinstance(target, ast.Name) and isinstance(stmt.value, ast.Constant):
                        val = stmt.value.value
                        if isinstance(val, str) and val.lower().startswith("0x"):
                            mapping[norm_erd(val)] = target.id
    return mapping


def extract_gehome_fault_and_laundry_enums() -> dict[str, dict[str, str]]:
    """Extract IntEnum value tables from gehome/gehomesdk/erd/values for fault & laundry/fridge."""
    enums: dict[str, dict[str, str]] = {}
    if not GEHOME_VALUES_DIR.exists():
        return enums
    for py_file in GEHOME_VALUES_DIR.rglob("*.py"):
        if py_file.name == "__init__.py":
            continue
        try:
            tree = ast.parse(py_file.read_text(encoding="utf-8"))
        except Exception:
            continue
        for node in tree.body:
            if isinstance(node, ast.ClassDef):
                items: dict[str, str] = {}
                for stmt in node.body:
                    if isinstance(stmt, ast.Assign) and len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Name):
                        k_name = stmt.targets[0].id
                        if k_name.startswith("_"):
                            continue
                        if isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, int):
                            items[str(stmt.value.value)] = k_name.replace("_", " ").title()
                if items and any(
                    tag in node.name.lower()
                    for tag in ("fault", "error", "machine", "cycle", "door", "dryer", "washer", "fridge", "appliance")
                ):
                    enums[node.name] = items
    return enums


def humanize_symbol(sym: str) -> str:
    s = re.sub(r"^(LAUNDRY_WASHER_|LAUNDRY_DRYER_|LAUNDRY_|FRIDGE_|WH_HEATER_|WH_FILTER_|WH_SOFTENER_)", "", sym)
    return s.replace("_", " ").title()


def main() -> None:
    with ERD_DEF_PATH.open("r", encoding="utf-8") as f:
        raw_defs = json.load(f)

    gehome_codes = extract_gehome_codes()
    gehome_enums = extract_gehome_fault_and_laundry_enums()

    catalog_entries: dict[str, dict] = {}

    for entry in raw_defs.get("erds", []):
        raw_id = entry.get("id")
        if not raw_id:
            continue
        erd_id = norm_erd(raw_id)
        name = entry.get("name", erd_id).strip()
        sym = gehome_codes.get(erd_id, "")
        group, role = classify_erd(erd_id, name, sym)

        fields = []
        for field in entry.get("data", []):
            f_obj: dict = {
                "name": field.get("name", "Value"),
                "type": field.get("type", "raw"),
                "offset": field.get("offset", 0),
                "size": field.get("size", 1),
            }
            if "values" in field and isinstance(field["values"], dict):
                f_obj["values"] = field["values"]
            if "unit" in field:
                f_obj["unit"] = field["unit"]
            fields.append(f_obj)

        catalog_entries[erd_id] = {
            "id": erd_id,
            "name": name,
            "symbol": sym or None,
            "group": group,
            "role": role,
            "ops": entry.get("operations", ["read"]),
            "desc": (entry.get("description") or "").strip(),
            "fields": fields,
        }

    # Merge ERDs present in gehome but missing from appliance_api_erd_definitions.json
    for erd_id, sym in gehome_codes.items():
        if erd_id not in catalog_entries:
            name = humanize_symbol(sym)
            group, role = classify_erd(erd_id, name, sym)
            catalog_entries[erd_id] = {
                "id": erd_id,
                "name": name,
                "symbol": sym,
                "group": group,
                "role": role,
                "ops": ["read"],
                "desc": f"Imported from gehome ({sym})",
                "fields": [],
            }

    sorted_erds = dict(sorted(catalog_entries.items(), key=lambda kv: int(kv[0], 16)))

    payload = {
        "meta": {
            "total_erds": len(sorted_erds),
            "sources": [
                "esphome-gea/erd-definitions/appliance_api_erd_definitions.json",
                "simbaja/gehome",
            ],
        },
        "erds": sorted_erds,
        "enums": gehome_enums,
    }

    OUT_ROOT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    OUT_APP.parent.mkdir(parents=True, exist_ok=True)
    OUT_APP.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Summary stats
    counts: dict[str, int] = {}
    for e in sorted_erds.values():
        counts[e["group"]] = counts.get(e["group"], 0) + 1
    print(f"Generated {len(sorted_erds)} ERDs -> {OUT_APP} ({OUT_APP.stat().st_size // 1024} KB)")
    print("By group:", counts)
    print("Extracted gehome enums:", len(gehome_enums))


if __name__ == "__main__":
    main()
