"""Pure analytics for yarisu records.

Functions accept mappings (typically SQLite rows converted to dicts) and do not
read or mutate application state. Dates are ISO ``YYYY-MM-DD`` strings.
"""

from __future__ import annotations

import calendar
import math
from collections import defaultdict
from collections.abc import Iterable, Mapping
from datetime import date, datetime, timedelta
from typing import Any


MAX_FUEL_GAP = timedelta(days=90)


def _date(value: Any) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if not value:
        return None
    try:
        return date.fromisoformat(str(value)[:10])
    except (TypeError, ValueError):
        return None


def _num(row: Mapping[str, Any], *keys: str) -> float | None:
    for key in keys:
        try:
            value = row.get(key)
            if value is not None and value != "":
                result = float(value)
                if math.isfinite(result):
                    return result
        except (TypeError, ValueError):
            pass
    return None


def service_age(
    item: Mapping[str, Any],
    service: Mapping[str, Any] | None = None,
    odometer_km: float | None = None,
    today: date | str | None = None,
) -> dict[str, Any]:
    """Return interval progress for one item and its latest known service.

    Unknown baselines remain unknown. When both intervals are configured, the
    higher usable percentage determines status, as specified by the app brief.
    """
    today_date = _date(today) or date.today()
    interval_km = _num(item, "interval_km", "km_interval")
    interval_months = _num(item, "interval_months", "months_interval")
    last_km = _num(service or {}, "odometer_km", "km", "service_odometer_km")
    last_date = _date(
        (service or {}).get("date") or (service or {}).get("service_date")
    )
    dimensions: dict[str, float] = {}
    if (
        interval_km
        and interval_km > 0
        and last_km is not None
        and odometer_km is not None
    ):
        dimensions["km"] = max(0.0, (float(odometer_km) - last_km) / interval_km * 100)
    months_elapsed = None
    if interval_months and interval_months > 0 and last_date:
        months_elapsed = _fractional_months(last_date, today_date)
        dimensions["months"] = max(0.0, months_elapsed / interval_months * 100)
    progress = max(dimensions.values()) if dimensions else None
    status = (
        "unknown"
        if progress is None
        else "overdue"
        if progress >= 100
        else "soon"
        if progress >= 80
        else "ok"
    )
    return {
        "progress_pct": round(progress, 1) if progress is not None else None,
        "status": status,
        "dimensions_pct": {k: round(v, 1) for k, v in dimensions.items()},
        "age_km": max(0.0, float(odometer_km) - last_km)
        if odometer_km is not None and last_km is not None
        else None,
        "age_months": months_elapsed
        if last_date and interval_months and interval_months > 0
        else None,
    }


def _fractional_months(start: date, end: date) -> float:
    if end <= start:
        return 0.0
    whole = (end.year - start.year) * 12 + end.month - start.month

    def anniversary(offset: int) -> date:
        index = start.year * 12 + start.month - 1 + offset
        year, month = divmod(index, 12)
        month += 1
        return date(year, month, min(start.day, calendar.monthrange(year, month)[1]))

    while whole > 0 and anniversary(whole) > end:
        whole -= 1
    low, high = anniversary(whole), anniversary(whole + 1)
    return whole + (end - low).days / max(1, (high - low).days)


def _fuel_type(row):
    return str(row.get("fuel_type", row.get("fuel", ""))).strip().lower()


def _fuel_odometer(row):
    return _num(row, "odometer_km", "odometer")


def _fuel_order(row):
    odometer = _fuel_odometer(row)
    return (
        _date(row.get("date")) or date.min,
        odometer if odometer is not None else -1,
        _num(row, "id") or 0,
    )


def _unique_fuel(rows):
    """Keep one record per matching receipt, in chronological/odometer order."""
    unique, duplicates = [], []
    seen = set()
    for row in sorted(rows, key=_fuel_order):
        day, odometer, _ = _fuel_order(row)
        litres = _num(row, "litres", "liters")
        total = _num(row, "total_eur", "total", "cost_eur")
        if (
            day != date.min and odometer >= 0 and litres is not None and total is not None
        ):
            receipt = (
                _fuel_type(row), day, odometer, round(litres, 2), round(total, 2)
            )
            if receipt in seen:
                if row.get("id") is not None:
                    duplicates.append(row["id"])
                continue
            seen.add(receipt)
        unique.append(row)
    return unique, duplicates


def _fuel_metrics(rows, cutoff, current):
    intervals = {"gpl": [], "petrol": []}
    previous = {}
    pending = defaultdict(list)
    for row in rows:
        day = _date(row.get("date"))
        fuel = _fuel_type(row)
        if day is None or day > current or fuel not in intervals:
            continue
        odometer = _fuel_odometer(row)
        litres = _num(row, "litres", "liters")
        full = row.get("is_full", row.get("full_tank", False))
        if isinstance(full, str):
            full = full.strip().lower() in {"1", "true", "yes", "on"}
        chain = pending[fuel]
        if chain:
            last_day, last_km, _ = chain[-1]
            if day - last_day > MAX_FUEL_GAP or odometer is None or odometer < last_km:
                previous.pop(fuel, None)
                chain.clear()
        if odometer is None or litres is None or litres <= 0:
            previous.pop(fuel, None)
            chain.clear()
            continue
        chain.append((day, odometer, row))
        if not full:
            continue

        start = previous.get(fuel)
        if start is not None and odometer > start[1] and day >= cutoff:
            segment = [entry for _, _, entry in chain[1:]]
            sum_l = sum(_num(entry, "litres", "liters") for entry in segment)
            sum_eur = sum(
                _num(entry, "total_eur", "total", "cost_eur") or 0
                for entry in segment
            )
            dist = odometer - start[1]
            intervals[fuel].append({
                "start_date": start[2].get("date"),
                "end_date": row.get("date"),
                "end_record_id": row.get("id"),
                "start_odometer_km": start[1],
                "end_odometer_km": odometer,
                "distance_km": dist,
                "litres": sum_l,
                "cost_eur": sum_eur,
                "l_per_100km": sum_l / dist * 100,
                "km_per_litre": dist / sum_l,
            })
        previous[fuel] = chain[-1]
        chain[:] = [chain[-1]]

    result = {}
    for fuel, runs in intervals.items():
        distance = sum(run["distance_km"] for run in runs)
        litres = sum(run["litres"] for run in runs)
        result[fuel] = {
            "intervals": runs,
            "latest": runs[-1] if runs else None,
            "average_l_per_100km": litres / distance * 100 if distance else None,
            "average_km_per_litre": distance / litres if litres else None,
        }
    return result


def fuel_metrics(
    records: Iterable[Mapping[str, Any]],
    window_days: int | None = None,
    today: date | str | None = None,
) -> dict[str, Any]:
    """Measure same-fuel full-to-full runs, including intervening partial fills."""
    current = _date(today) or date.today()
    cutoff = current - timedelta(days=window_days) if window_days is not None else date.min
    unique, _ = _unique_fuel(records)
    return _fuel_metrics(unique, cutoff, current)


def spend_series(
    fuel_records: Iterable[Mapping[str, Any]],
    service_records: Iterable[Mapping[str, Any]] = (),
) -> dict[str, Any]:
    """Return JSON-ready fuel/maintenance totals grouped by calendar month/year."""
    monthly: dict[str, dict[str, float]] = defaultdict(
        lambda: {"fuel_eur": 0.0, "maintenance_eur": 0.0}
    )
    for row in fuel_records:
        d = _date(row.get("date"))
        amount = _num(row, "total_eur", "total", "cost_eur")
        if d and amount is not None:
            monthly[d.strftime("%Y-%m")]["fuel_eur"] += amount
    for row in service_records:
        d = _date(row.get("date") or row.get("service_date"))
        amount = _num(row, "total_eur", "cost_eur", "cost")
        if d and amount is not None:
            monthly[d.strftime("%Y-%m")]["maintenance_eur"] += amount
    years: dict[str, dict[str, float]] = defaultdict(
        lambda: {"fuel_eur": 0.0, "maintenance_eur": 0.0}
    )
    for month, values in sorted(monthly.items()):
        year = month[:4]
        for key, value in values.items():
            years[year][key] += value
    return {
        "monthly": [
            {"period": k, **{n: round(v, 2) for n, v in vals.items()}}
            for k, vals in sorted(monthly.items())
        ],
        "yearly": [
            {"period": k, **{n: round(v, 2) for n, v in vals.items()}}
            for k, vals in sorted(years.items())
        ],
    }


def blended_cost(
    fuel_records: Iterable[Mapping[str, Any]],
    days: int | None = None,
    today: date | str | None = None,
) -> dict[str, Any]:
    """Calculate blended fuel cost using recorded distances and matched spend."""
    unique, _ = _unique_fuel(fuel_records)
    return _blended_cost(unique, days, _date(today) or date.today())


def _blended_cost(rows, days, today):
    cutoff = today - timedelta(days=days) if days is not None else date.min
    spend = matched_spend = distance = 0.0
    last_day = last_km = opening_km = None
    for row in rows:
        day = _date(row.get("date"))
        if day is None or not cutoff <= day <= today:
            continue
        amount = _num(row, "total_eur", "total", "cost_eur") or 0
        spend += amount
        km = _fuel_odometer(row)
        if km is None:
            continue
        if last_day is None or day - last_day > MAX_FUEL_GAP or km < last_km:
            opening_km = km
        elif km > opening_km:
            distance += km - last_km
            matched_spend += amount
        last_day, last_km = day, km
    return {
        "spend_eur": round(spend, 2),
        "distance_km": distance,
        "eur_per_100km": round(matched_spend / distance * 100, 2) if distance else None,
    }


def analytics_payload(
    fuel_records: Iterable[Mapping[str, Any]],
    service_records: Iterable[Mapping[str, Any]] = (),
    today: date | str | None = None,
) -> dict[str, Any]:
    current = _date(today) or date.today()
    unique, duplicates = _unique_fuel(fuel_records)
    fuels = [r for r in unique if (day := _date(r.get("date"))) and day <= current]
    services = list(service_records)
    chart = spend_series(fuels, services)
    consumption = _fuel_metrics(fuels, date.min, current)
    windows = {"30d": 30, "90d": 90, "all_time": None}
    blended = {key: _blended_cost(fuels, days, current) for key, days in windows.items()}
    trend_dates = sorted({_date(r.get("date")) for r in fuels})
    blended_trend = [
        {"date": d.isoformat(), **_blended_cost(fuels, 30, d)} for d in trend_dates
    ]
    monthly_by_window = {}
    for key, days in windows.items():
        cutoff = current - timedelta(days=days) if days is not None else date.min
        monthly_by_window[key] = spend_series(
            (r for r in fuels if _date(r["date"]) >= cutoff),
            (
                r for r in services
                if (day := _date(r.get("date") or r.get("service_date")))
                and cutoff <= day <= current
            ),
        )["monthly"]
    return {
        "as_of_date": current.isoformat(),
        "duplicate_fuel_ids": duplicates,
        "consumption": consumption,
        "spend": chart,
        "blended_cost": blended,
        "series": {
            "monthly_spend": chart["monthly"],
            "monthly_spend_by_window": monthly_by_window,
            "yearly_spend": chart["yearly"],
            "blended_cost": blended_trend,
            "gpl_consumption": consumption["gpl"]["intervals"],
        },
    }


def maintenance_status(
    item: Mapping[str, Any],
    services: Iterable[Mapping[str, Any]],
    vehicle: Mapping[str, Any],
    today: date | str | None = None,
) -> dict[str, Any]:
    """Return item plus age/progress using its newest matching service record."""
    item_id = item.get("id")
    matching = [
        s for s in services if s.get("maintenance_item_id", s.get("item_id")) == item_id
    ]
    if not matching and item.get("name"):
        matching = [s for s in services if s.get("item_name") == item.get("name")]
    dated = max(
        (s for s in matching if _date(s.get("date"))),
        key=lambda s: (_date(s.get("date")), _num(s, "id") or 0),
        default=None,
    )
    distance = max(
        (s for s in matching if _num(s, "odometer_km") is not None),
        key=lambda s: (
            _num(s, "odometer_km"),
            _date(s.get("date")) or date.min,
            _num(s, "id") or 0,
        ),
        default=None,
    )
    baseline = {}
    if dated:
        baseline["date"] = dated.get("date")
    if distance:
        baseline["odometer_km"] = distance.get("odometer_km")
    latest = dated or distance
    result = dict(item)
    result.update(
        service_age(
            item, baseline or None, _num(vehicle, "odometer_km", "odometer"), today
        )
    )
    result["last_service"] = dict(latest) if latest is not None else None
    result["last_service_odometer_km"] = baseline.get("odometer_km")
    result["last_service_odometer_date"] = distance.get("date") if distance else None
    return result


def dashboard_analytics(
    fuel_records: Iterable[Mapping[str, Any]],
    services: Iterable[Mapping[str, Any]],
    maintenance_items: Iterable[Mapping[str, Any]],
    vehicle: Mapping[str, Any],
    today: date | str | None = None,
) -> dict[str, Any]:
    """Dashboard-ready JSON data for fuel, spend, blended cost and maintenance."""
    fuels, service_rows, items = (
        list(fuel_records),
        list(services),
        list(maintenance_items),
    )
    result = analytics_payload(fuels, service_rows, today)
    result["maintenance"] = [
        maintenance_status(i, service_rows, vehicle, today) for i in items
    ]
    result["maintenance"].sort(
        key=lambda row: (
            {"overdue": 0, "soon": 1, "unknown": 2, "ok": 3}.get(row["status"], 4),
            -(row["progress_pct"] or 0),
        )
    )
    return result
