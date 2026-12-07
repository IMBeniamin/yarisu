"""Pure analytics for yarisu records.

Functions accept mappings (typically SQLite rows converted to dicts) and do not
read or mutate application state. Dates are ISO ``YYYY-MM-DD`` strings.
"""

from __future__ import annotations

import calendar
import math
from collections import defaultdict
from collections.abc import Iterable, Mapping
from datetime import date, datetime
from typing import Any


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


def fuel_metrics(
    records: Iterable[Mapping[str, Any]],
    window_days: int | None = None,
    today: date | str | None = None,
) -> dict[str, Any]:
    """Compute consumption between same-fuel full tanks, including partial fills.

    Partial records are accumulated after the previous full tank and belong to
    the interval ending at the next full tank. An initial partial sequence is
    intentionally excluded because its starting tank level is unknown.
    """
    rows = [dict(r) for r in records]
    if window_days is not None:
        current = _date(today) or date.today()
        cutoff = current.fromordinal(current.toordinal() - window_days)
        # Calculate against full history so partial fills before the window are
        # retained, then expose only intervals that ended within the window.
    else:
        cutoff = None
    ordered = sorted(rows, key=lambda r: (str(r.get("date", "")), _num(r, "id") or 0))
    per_fuel: dict[str, list[dict[str, Any]]] = defaultdict(list)
    pending: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    previous: dict[str, Mapping[str, Any]] = {}
    for row in ordered:
        fuel = str(row.get("fuel_type", row.get("fuel", ""))).lower()
        if fuel not in ("gpl", "petrol"):
            continue
        litres = _num(row, "litres", "liters")
        full = row.get("is_full", row.get("full_tank", False))
        if isinstance(full, str):
            full = full.strip().lower() in {"1", "true", "yes", "on"}
        if bool(full):
            start = previous.get(fuel)
            if start is not None:
                start_km, end_km = (
                    _num(start, "odometer_km", "odometer"),
                    _num(row, "odometer_km", "odometer"),
                )
                segment = [*pending[fuel], row]
                sum_l = sum(
                    x
                    for x in (_num(x, "litres", "liters") for x in segment)
                    if x is not None
                )
                sum_eur = sum(
                    x
                    for x in (
                        _num(x, "total_eur", "total", "cost_eur") for x in segment
                    )
                    if x is not None
                )
                dist = (
                    end_km - start_km
                    if start_km is not None and end_km is not None
                    else None
                )
                if dist is not None and dist > 0 and sum_l > 0:
                    per_fuel[fuel].append(
                        {
                            "start_date": start.get("date"),
                            "end_date": row.get("date"),
                            "start_odometer_km": start_km,
                            "end_odometer_km": end_km,
                            "distance_km": dist,
                            "litres": sum_l,
                            "cost_eur": sum_eur,
                            "l_per_100km": sum_l / dist * 100,
                            "km_per_litre": dist / sum_l,
                        }
                    )
            previous[fuel] = row
            pending[fuel] = []
        elif litres is not None:
            pending[fuel].append(row)
    return {
        fuel: {
            "intervals": intervals,
            "latest": intervals[-1] if intervals else None,
            "average_l_per_100km": (
                sum(x["l_per_100km"] for x in intervals) / len(intervals)
            )
            if intervals
            else None,
            "average_km_per_litre": (
                sum(x["km_per_litre"] for x in intervals) / len(intervals)
            )
            if intervals
            else None,
        }
        for fuel, intervals in (
            (
                fuel,
                [
                    x
                    for x in intervals
                    if cutoff is None
                    or (_date(x.get("end_date")) or date.min) >= cutoff
                ],
            )
            for fuel, intervals in per_fuel.items()
        )
    } | {
        fuel: {
            "intervals": [],
            "latest": None,
            "average_l_per_100km": None,
            "average_km_per_litre": None,
        }
        for fuel in ("gpl", "petrol")
        if fuel not in per_fuel
    }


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
    """Calculate blended fuel EUR/100 km using odometer span in a date window.

    Fuel spend is summed in the selected window; distance is the span between
    the earliest/latest odometer observations in that window. Returns null
    cost when distance cannot be inferred.
    """
    today_date = _date(today) or date.today()
    rows = [
        dict(r)
        for r in fuel_records
        if _date(r.get("date"))
        and _date(r.get("date")) <= today_date
        and (
            days is None
            or (
                _date(r.get("date"))
                >= today_date.fromordinal(today_date.toordinal() - days)
            )
        )
    ]
    spend = sum((_num(r, "total_eur", "total", "cost_eur") or 0) for r in rows)
    observations = sorted(
        k for r in rows if (k := _num(r, "odometer_km", "odometer")) is not None
    )
    distance = observations[-1] - observations[0] if len(observations) > 1 else 0.0
    return {
        "spend_eur": round(spend, 2),
        "distance_km": distance,
        "eur_per_100km": round(spend / distance * 100, 2) if distance > 0 else None,
    }


def analytics_payload(
    fuel_records: Iterable[Mapping[str, Any]],
    service_records: Iterable[Mapping[str, Any]] = (),
    today: date | str | None = None,
) -> dict[str, Any]:
    fuels, services = list(fuel_records), list(service_records)
    chart = spend_series(fuels, services)
    consumption = fuel_metrics(fuels)
    blended = {
        "30d": blended_cost(fuels, 30, today),
        "90d": blended_cost(fuels, 90, today),
        "all_time": blended_cost(fuels, None, today),
    }
    trend_dates = sorted({_date(r.get("date")) for r in fuels if _date(r.get("date"))})
    blended_trend = [
        {"date": d.isoformat(), **blended_cost(fuels, 30, d)} for d in trend_dates
    ]
    return {
        "consumption": consumption,
        "spend": chart,
        "blended_cost": blended,
        "series": {
            "monthly_spend": chart["monthly"],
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
