#!/usr/bin/env python3
"""
Compile unified offline GE Appliance ERD catalog (erd_catalog.json)
from:
  1) references/esphome-gea/erd-definitions/appliance_api_erd_definitions.json
  2) references/gehome/gehomesdk/erd/erd_codes.py (+ gehome values enums)
  3) references/ge-appliances-re (lcd-wall-oven/erd-definitions.json,
     appliance-interfaces/*.docx, gea2-wifi-module/erds.txt)
"""

from __future__ import annotations

import ast
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
PUB_ERD_DEF_PATH = ROOT / "references" / "public-appliance-api-documentation" / "appliance_api_erd_definitions.json"
ERD_DEF_PATH = (
    PUB_ERD_DEF_PATH
    if PUB_ERD_DEF_PATH.exists()
    else ROOT / "references" / "esphome-gea" / "erd-definitions" / "appliance_api_erd_definitions.json"
)
GEHOME_CODES_PATH = ROOT / "references" / "gehome" / "gehomesdk" / "erd" / "erd_codes.py"
GEHOME_VALUES_DIR = ROOT / "references" / "gehome" / "gehomesdk" / "erd" / "values"
RE_LWO_ERD_PATH = ROOT / "references" / "ge-appliances-re" / "lcd-wall-oven" / "erd-definitions.json"

OUT_ROOT = ROOT / "erd_catalog.json"
OUT_APP = ROOT / "app" / "src" / "data" / "erd_catalog.json"

PASSPORT_IDS = {
    "0x0001", "0x0002", "0x0008", "0x0031", "0x0035", "0x0039", "0x003A", "0x003B", "0x003C",
    "0x007F", "0x008F", "0x0090", "0x0099", "0x0100", "0x0101", "0x0103", "0x0104", "0x0106", "0x0107",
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
            "runtime", "run_time", "filter",
        )
    ):
        role = "sensor"
    else:
        role = "info"

    # Appliance group detection
    if (0x1000 <= code_int <= 0x12FF or 0x1400 <= code_int <= 0x14FF) and "wh_filter" not in low_name:
        group = "refrigerator"
    elif 0x6280 <= code_int <= 0x628F:
        group = "refrigerator"
    elif 0x2000 <= code_int <= 0x23FF and "commercial" not in low_name:
        if "dryer" in low_name or "dryness" in low_name or "tumble" in low_name or "vent" in low_name or "damp" in low_name:
            group = "dryer"
        elif "washer" in low_name or "wash" in low_name or "spin" in low_name or "rinse" in low_name or "soil" in low_name or "dispense" in low_name:
            group = "washer"
        else:
            group = "laundry"
    elif erd_id == "0x3227":
        group = "washer"
    elif 0x0000 <= code_int <= 0x01FF or 0xD005 <= code_int <= 0xD030 or 0xE010 <= code_int <= 0xE013:
        group = "common"
    elif 0x3000 <= code_int <= 0x36FF or 0xD000 <= code_int <= 0xD2FF:
        group = "dishwasher"
    elif 0x5000 <= code_int <= 0x5FFF or 0xF000 <= code_int <= 0xF2FF or 0xE000 <= code_int <= 0xE3FF:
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


def humanize_re_name(raw_name: str) -> str:
    s = re.sub(r"^Erd_", "", raw_name).replace("_", " ")
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", s).strip()


def build_re_documented_erds() -> list[dict]:
    """Documented ERDs from references/ge-appliances-re appliance-interfaces/*.docx and HA fridge.yaml."""
    return [
        {
            "id": "0x1000",
            "name": "Filter Alert (Legacy)",
            "group": "refrigerator",
            "role": "fault",
            "ops": ["read"],
            "desc": "Bit 0 = Water Filter, Bit 1 = Odor Filter",
            "fields": [{"name": "Filter Alert Flags", "type": "u8", "offset": 0, "size": 1}],
        },
        {
            "id": "0x1001",
            "name": "Filter Expiration Status (Legacy)",
            "group": "refrigerator",
            "role": "sensor",
            "ops": ["read"],
            "desc": "Water filter calendar timer (x30min), % used, hours remaining, water usage timer, oz remaining",
            "fields": [
                {"name": "Water Filter Calendar Timer (x30min)", "type": "u16", "offset": 0, "size": 2},
                {"name": "Water Filter Calendar % Used", "type": "u8", "offset": 2, "size": 1, "unit": "%"},
                {"name": "Water Filter Time Remaining (Hours)", "type": "u16", "offset": 3, "size": 2, "unit": "h"},
                {"name": "Water Usage Timer (oz x 100)", "type": "u32", "offset": 5, "size": 4},
                {"name": "Water Filter Usage % Used", "type": "u8", "offset": 9, "size": 1, "unit": "%"},
                {"name": "Water Filter Oz Remaining", "type": "u32", "offset": 10, "size": 4, "unit": "oz"},
            ],
        },
        {
            "id": "0x1002",
            "name": "Command Features (Sabbath Mode Status Legacy)",
            "group": "refrigerator",
            "role": "info",
            "ops": ["read"],
            "desc": "Bit 0: Sabbath Mode Active/Inactive",
            "fields": [{"name": "Sabbath Mode Bitmask", "type": "u8", "offset": 0, "size": 1}],
        },
        {
            "id": "0x1003",
            "name": "Temperature Alert",
            "group": "refrigerator",
            "role": "fault",
            "ops": ["read"],
            "desc": "Bit 0 = FF Above 50F, Bit 1 = FZ Above 20F",
            "fields": [
                {"name": "Temp Alert Flags (Bit0=FF>50F, Bit1=FZ>20F)", "type": "u8", "offset": 0, "size": 1}
            ],
        },
        {
            "id": "0x1008",
            "name": "Odor Filter Expiration (Legacy)",
            "group": "refrigerator",
            "role": "sensor",
            "ops": ["read"],
            "desc": "Odor filter calendar timer, % used, hours remaining",
            "fields": [
                {"name": "Odor Filter Calendar Timer", "type": "u16", "offset": 0, "size": 2},
                {"name": "Odor Filter % Used", "type": "u8", "offset": 2, "size": 1, "unit": "%"},
                {"name": "Odor Filter Hours Remaining", "type": "u16", "offset": 3, "size": 2, "unit": "h"},
            ],
        },
        {
            "id": "0x2003",
            "name": "Cycle Count",
            "group": "laundry",
            "role": "sensor",
            "ops": ["read"],
            "desc": "Total number of cycles unit has run (hawk/viper dryer spec)",
            "fields": [{"name": "Total Cycles", "type": "u16", "offset": 0, "size": 2}],
        },
        {
            "id": "0x2004",
            "name": "Service Error Codes (Bitmask)",
            "group": "laundry",
            "role": "fault",
            "ops": ["read"],
            "desc": "4-byte active fault bitmask: [2] Door/Drum/UI CRC/WDT/Assert, [3] Inlet/Outlet Thermistors, EEPROM, Stuck Button, Door Switch/Brownout",
            "fields": [
                {"name": "Reserved [0-1]", "type": "u16", "offset": 0, "size": 2},
                {"name": "Byte 2 (B0=Motor/Door, B1=UI CRC, B2=UI WDT, B3=UI Assert)", "type": "u8", "offset": 2, "size": 1},
                {"name": "Byte 3 (B0=InletShort, B1=OutShort, B2=InOpen, B3=OutOpen, B4=EEPROM, B5=StuckBtn, B6=DoorSw, B7=BrownOut)", "type": "u8", "offset": 3, "size": 1},
            ],
        },
        {
            "id": "0x2005",
            "name": "Demand Response Overrides Allowed",
            "group": "laundry",
            "role": "control",
            "ops": ["read", "write"],
            "desc": "Can user override DSM mode (1/0)",
            "fields": [
                {"name": "Overrides Allowed", "type": "enum", "offset": 0, "size": 1, "values": {"0": "Disabled", "1": "Enabled"}}
            ],
        },
        {
            "id": "0x200F",
            "name": "Critical Response (DSM)",
            "group": "laundry",
            "role": "control",
            "ops": ["read", "write"],
            "desc": "Critical response Enabled/Disabled (1/0)",
            "fields": [
                {"name": "Critical Response", "type": "enum", "offset": 0, "size": 1, "values": {"0": "Disabled", "1": "Enabled"}}
            ],
        },
    ]


def build_smarthq_service_erds() -> list[dict]:
    """Verified SmartHQ Service Mode ERDs captured from GE PFD87GSPV0RS Gas Dryer."""
    return [
        {
            "id": "0xF011",
            "name": "SmartHQ Service Load Control Mask",
            "group": "laundry",
            "role": "control",
            "ops": ["read", "write"],
            "desc": "5-byte relay load mask: 0402000000=Drum Motor, 0401000001=Steam Valve, 0401010000=Igniter, 0400000000=All Off",
            "fields": [{"name": "Load Mask", "type": "raw", "offset": 0, "size": 5}],
        },
        {
            "id": "0xF163",
            "name": "SmartHQ Service Relay Gate",
            "group": "laundry",
            "role": "control",
            "ops": ["read", "write"],
            "desc": "2-byte relay gate: 0101=Enable Test Output, 0100=Disable / Reset",
            "fields": [{"name": "Relay Gate", "type": "raw", "offset": 0, "size": 2}],
        },
        {
            "id": "0xF013",
            "name": "Service Telemetry 0xF013",
            "group": "laundry",
            "role": "sensor",
            "ops": ["read"],
            "desc": "SmartHQ Service Mode status / start button telemetry",
            "fields": [],
        },
        {
            "id": "0xF014",
            "name": "Service Telemetry 0xF014",
            "group": "laundry",
            "role": "sensor",
            "ops": ["read"],
            "desc": "SmartHQ Service Mode relay / load feedback",
            "fields": [],
        },
        {
            "id": "0xF015",
            "name": "Service Sensor 0xF015",
            "group": "laundry",
            "role": "sensor",
            "ops": ["read"],
            "desc": "SmartHQ Service Mode sensor probe (Inlet / Outlet / Moisture candidate)",
            "fields": [],
        },
        {
            "id": "0xF016",
            "name": "Service Sensor 0xF016",
            "group": "laundry",
            "role": "sensor",
            "ops": ["read"],
            "desc": "SmartHQ Service Mode sensor probe (Inlet / Outlet / Moisture candidate)",
            "fields": [],
        },
        {
            "id": "0xF0B8",
            "name": "Service Status 0xF0B8",
            "group": "laundry",
            "role": "sensor",
            "ops": ["read"],
            "desc": "SmartHQ Service Mode controller / start state",
            "fields": [],
        },
        {
            "id": "0xF30C",
            "name": "Service Sensor 0xF30C",
            "group": "laundry",
            "role": "sensor",
            "ops": ["read"],
            "desc": "SmartHQ Service Mode sensor probe (Inlet / Outlet / Moisture candidate)",
            "fields": [],
        },
        {
            "id": "0xF30E",
            "name": "Service Sensor 0xF30E",
            "group": "laundry",
            "role": "sensor",
            "ops": ["read"],
            "desc": "SmartHQ Service Mode sensor probe (Inlet / Outlet / Moisture candidate)",
            "fields": [],
        },
        {
            "id": "0xF311",
            "name": "Service Sensor 0xF311",
            "group": "laundry",
            "role": "sensor",
            "ops": ["read"],
            "desc": "SmartHQ Service Mode sensor probe (Inlet / Outlet / Moisture candidate)",
            "fields": [],
        },
    ]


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

    # Merge verified ERDs documented in ge-appliances-re DOCX specs
    for doc_entry in build_re_documented_erds():
        erd_id = norm_erd(doc_entry["id"])
        if erd_id not in catalog_entries:
            sym = gehome_codes.get(erd_id, "")
            catalog_entries[erd_id] = {
                "id": erd_id,
                "name": doc_entry["name"],
                "symbol": sym or None,
                "group": doc_entry["group"],
                "role": doc_entry["role"],
                "ops": doc_entry["ops"],
                "desc": f"{doc_entry['desc']} [ge-appliances-re]",
                "fields": doc_entry["fields"],
            }

    # Merge missing ERDs from ge-appliances-re/lcd-wall-oven/erd-definitions.json
    if RE_LWO_ERD_PATH.exists():
        with RE_LWO_ERD_PATH.open("r", encoding="utf-8") as f:
            lwo_defs = json.load(f)
        lwo_list = lwo_defs if isinstance(lwo_defs, list) else lwo_defs.get("erds", [])
        for entry in lwo_list:
            raw_id = entry.get("id")
            if not raw_id:
                continue
            erd_id = norm_erd(raw_id)
            if erd_id in catalog_entries:
                continue
            raw_name = str(entry.get("name", erd_id)).strip()
            name = humanize_re_name(raw_name)
            sym = gehome_codes.get(erd_id, "")
            group, role = classify_erd(erd_id, name, sym)
            low_n = name.lower()
            is_writable = any(k in low_n for k in ("request", "clear", "reset", "override", "desired"))
            fields = []
            for field in entry.get("data", []):
                f_obj: dict = {
                    "name": humanize_re_name(str(field.get("name", "Value"))),
                    "type": field.get("type", "raw"),
                    "offset": field.get("offset", 0),
                    "size": field.get("size", 1),
                }
                if "values" in field and isinstance(field["values"], dict):
                    f_obj["values"] = field["values"]
                fields.append(f_obj)
            catalog_entries[erd_id] = {
                "id": erd_id,
                "name": name,
                "symbol": sym or None,
                "group": group,
                "role": role,
                "ops": ["read", "write"] if is_writable else ["read"],
                "desc": "Imported from ge-appliances-re/lcd-wall-oven",
                "fields": fields,
            }

    # Apply verified SmartHQ Service Mode 0xFxxx ERDs (takes precedence over generic LWO labels)
    for srv_entry in build_smarthq_service_erds():
        erd_id = norm_erd(srv_entry["id"])
        catalog_entries[erd_id] = {
            "id": erd_id,
            "name": srv_entry["name"],
            "symbol": None,
            "group": srv_entry["group"],
            "role": srv_entry["role"],
            "ops": srv_entry["ops"],
            "desc": f"{srv_entry['desc']} [SmartHQ Capture]",
            "fields": srv_entry["fields"],
        }

    # Merge ERDs present in gehome but missing from previous sources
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
                "geappliances/public-appliance-api-documentation (2026)",
                "simbaja/gehome",
                "doitaljosh/ge-appliances-re",
                "geappliances/home-assistant-examples",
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
