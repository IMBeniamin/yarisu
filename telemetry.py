"""Dependency-free normalization for JSON snapshots and OBD CSV exports."""

from __future__ import annotations

import csv
import io
import json
import re
from collections.abc import Iterable, Mapping
from datetime import datetime
from typing import Any

# Canonical field: aliases seen in common OBD exports, including Torque Pro.
ALIASES = {
    "timestamp": ("timestamp", "time", "datetime", "date", "recorded_at", "utc"),
    "ltft_pct": (
        "ltft",
        "long term fuel trim",
        "long term fuel trim bank 1",
        "ltft_pct",
        "fuel trim long term",
        "long term fuel trim bank 1(%)",
    ),
    "stft_pct": (
        "stft",
        "short term fuel trim",
        "short term fuel trim bank 1",
        "stft_pct",
        "fuel trim short term",
        "short term fuel trim bank 1(%)",
    ),
    "aux_battery_v": (
        "aux battery voltage",
        "battery voltage",
        "control module voltage",
        "control module voltage(v)",
        "voltage",
        "aux_battery_voltage_v",
        "aux_battery_v",
        "12v voltage",
    ),
    "coolant_temp_c": (
        "coolant temperature",
        "coolant temperature(c)",
        "engine coolant temperature",
        "engine coolant temperature(°c)",
        "coolant",
        "coolant_temp_c",
        "engine coolant temp",
        "engine coolant temperature(°f)",
    ),
    "hv_soc_pct": (
        "hv battery soc",
        "hybrid battery soc",
        "traction battery soc",
        "hv_battery_soc_pct",
        "hv_soc_pct",
        "battery state of charge",
    ),
    "hv_temp_c": (
        "hv battery temperature",
        "hybrid battery temperature",
        "hv_battery_temp_c",
        "hv_temp_c",
    ),
    "hv_soh_pct": (
        "hv battery soh",
        "hybrid battery soh",
        "hv_battery_soh_pct",
        "hv_soh_pct",
        "battery state of health",
    ),
    "odometer_km": ("odometer", "odometer km", "odometer (km)", "odometer_km"),
    "trip_distance_km": ("trip distance", "trip distance km", "trip_distance_km"),
    "rpm": ("rpm", "engine rpm", "engine speed", "engine rpm(rpm)"),
    "speed_kmh": (
        "speed",
        "vehicle speed",
        "speed km/h",
        "speed_kmh",
        "speed (obd)(km/h)",
    ),
}
_LOOKUP = {
    re.sub(r"[^a-z0-9]+", "", alias.lower()): field
    for field, names in ALIASES.items()
    for alias in names
}
_NUMERIC = set(ALIASES) - {"timestamp"}
_SAFE_UNIT_SUFFIXES = (
    "°c",
    "°f",
    "c",
    "f",
    "km/h",
    "meters/second",
    "m/s",
    "km",
    "v",
    "%",
    "rpm",
    "g/s",
    "bar",
    "s",
    "sec",
    "seconds",
    "cc/min",
)


def _key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value).strip().lower())


def _field_for_header(value: Any) -> str | None:
    label = str(value).strip()
    normalized = _key(label)
    if normalized in _LOOKUP:
        return _LOOKUP[normalized]
    # Strip only known measurement units, keeping meaningful qualifiers such
    # as "OBD" and "Bank 1" intact to avoid mapping unrelated signals.
    for suffix in _SAFE_UNIT_SUFFIXES:
        pattern = r"\s*\(" + re.escape(suffix) + r"\)\s*$"
        shortened = re.sub(pattern, "", label, flags=re.IGNORECASE).strip()
        if shortened != label and _key(shortened) in _LOOKUP:
            return _LOOKUP[_key(shortened)]
    return None


def _value(field: str, value: Any) -> Any:
    if value is None or value == "":
        return None
    if field in _NUMERIC:
        text = str(value).strip().replace(",", ".")
        match = re.search(r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)", text)
        if not match:
            return None
        try:
            return float(match.group())
        except ValueError:
            return None
    return str(value).strip()


def normalize_snapshot(data: Mapping[str, Any]) -> dict[str, Any]:
    """Normalize common snapshot aliases while preserving recognized DTC data."""
    out: dict[str, Any] = {}
    dtcs: list[str] = []
    for key, value in data.items():
        normalized = _key(key)
        field = _field_for_header(key)
        if field:
            parsed = _value(field, value)
            if parsed is not None:
                out[field] = parsed
        elif normalized in {
            "activecode",
            "activecodes",
            "activedtc",
            "activedtcs",
            "activefaultcodes",
        }:
            out["active_dtcs"] = _codes(value)
        elif normalized in {
            "pendingcode",
            "pendingcodes",
            "pendingdtc",
            "pendingdtcs",
            "pendingfaultcodes",
        }:
            out["pending_dtcs"] = _codes(value)
        elif normalized in {"dtcs", "troublecodes", "faultcodes"}:
            dtcs.extend(_codes(value))
    if dtcs:
        out["active_dtcs"] = sorted(set(out.get("active_dtcs", []) + dtcs))
    if "timestamp" in out:
        raw_timestamp = out["timestamp"]
        try:
            out["timestamp"] = datetime.fromisoformat(raw_timestamp).isoformat()
        except ValueError:
            # Torque Device Time: e.g. 03-Apr-2012 06:31:53.849.
            for fmt in (
                "%d-%b-%Y %H:%M:%S.%f",
                "%d-%b-%Y %H:%M:%S",
                "%Y-%m-%d %H:%M:%S.%f",
            ):
                try:
                    out["timestamp"] = datetime.strptime(raw_timestamp, fmt).isoformat()
                    break
                except ValueError:
                    continue
    return out


def _codes(value: Any) -> list[str]:
    if isinstance(value, str):
        value = value.strip()
        if value.startswith("["):
            try:
                decoded = json.loads(value)
                if isinstance(decoded, list):
                    value = decoded
            except json.JSONDecodeError:
                pass
        values = re.split(r"[,;\s]+", value) if isinstance(value, str) else value
    elif isinstance(value, Iterable):
        values = value
    else:
        return []
    return [str(v).strip().upper() for v in values if str(v).strip()]


def parse_json_snapshot(payload: str | bytes | Mapping[str, Any]) -> dict[str, Any]:
    """Parse a JSON object or accept an already-decoded snapshot mapping."""
    data = (
        json.loads(payload) if isinstance(payload, (str, bytes, bytearray)) else payload
    )
    if not isinstance(data, Mapping):
        raise ValueError("telemetry JSON must be an object")
    return normalize_snapshot(data)


def parse_csv(content: str | bytes) -> list[dict[str, Any]]:
    """Parse wide OBD logger CSV and return normalized, non-empty snapshots.

    Car Scanner's long ``SECONDS;PID;VALUE;UNITS`` export is intentionally not
    converted: its time axis is relative, so import requires an external
    conversion to wide rows with an absolute timestamp rather than inventing a
    date. Torque Pro's ``Device Time`` supplies an absolute local timestamp.
    """
    if isinstance(content, bytes):
        content = content.decode("utf-8-sig")
    content = content.lstrip("\ufeff")
    sample = "\n".join(line for line in content.splitlines() if line.strip())[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    header = (
        next(csv.reader([sample.splitlines()[0]], dialect))
        if sample.splitlines()
        else []
    )
    normalized_header = [_key(h) for h in header]
    if {"seconds", "pid", "value", "units"}.issubset(set(normalized_header)):
        raise ValueError(
            "relative SECONDS;PID;VALUE;UNITS logs need conversion to wide CSV with absolute timestamps before import"
        )
    reader = csv.DictReader(io.StringIO(content), dialect=dialect)
    if not reader.fieldnames:
        raise ValueError("CSV must include a header row")
    result = []
    for row in reader:
        # A separate date/time pair is common in logger exports. Combine it
        # before alias normalization so one value cannot overwrite the other.
        row = dict(row)
        device_key = next((k for k in row if _key(k) == "devicetime"), None)
        gps_key = next((k for k in row if _key(k) == "gpstime"), None)
        date_key = next((k for k in row if _key(k) == "date"), None)
        time_key = next((k for k in row if _key(k) == "time"), None)
        if device_key and row.get(device_key) and row[device_key] != "-":
            row["timestamp"] = row[device_key]
        elif gps_key and row.get(gps_key) and row[gps_key] != "-":
            row["timestamp"] = row[gps_key]
        if date_key and time_key and row.get(date_key) and row.get(time_key):
            row["timestamp"] = f"{row[date_key]} {row[time_key]}"
            del row[date_key], row[time_key]
        row.pop(device_key, None)
        row.pop(gps_key, None)
        snapshot = normalize_snapshot(row)
        for header in row:
            if (
                "coolant" in _key(header)
                and ("°f" in str(header).lower() or _key(header).endswith("f"))
                and snapshot.get("coolant_temp_c") is not None
            ):
                snapshot["coolant_temp_c"] = round(
                    (snapshot["coolant_temp_c"] - 32) * 5 / 9, 2
                )
        if snapshot:
            result.append(snapshot)
    return result
