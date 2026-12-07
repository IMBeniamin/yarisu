import unittest

from analytics import analytics_payload, blended_cost, fuel_metrics, maintenance_status


def fill(record_id, day, km, litres, total, fuel="GPL", full=True):
    return {
        "id": record_id,
        "date": day,
        "odometer_km": km,
        "litres": litres,
        "total_eur": total,
        "fuel_type": fuel,
        "full_tank": full,
    }


class FuelAnalyticsTests(unittest.TestCase):
    def test_duplicates_and_year_gap_from_fuel_log(self):
        rows = [
            fill(1, "2025-12-11", 149_035, 25, 20),
            fill(2, "2025-12-17", 149_451, 29, 23),
            fill(3, "2025-12-17", 149_451, 29, 23),
            fill(4, "2026-12-07", 177_742, 27.47, 24.09),
            fill(5, "2026-12-07", 177_742, 10.72, 20.01, fuel="PETROL"),
        ]
        data = analytics_payload(reversed(rows), today="2026-12-07")
        self.assertEqual(data["duplicate_fuel_ids"], [3])
        self.assertEqual(data["spend"]["monthly"][0]["fuel_eur"], 43)
        self.assertEqual(data["series"]["monthly_spend_by_window"]["90d"][0]["fuel_eur"], 44.10)
        self.assertEqual(len(data["series"]["monthly_spend_by_window"]["90d"]), 1)
        self.assertEqual(data["consumption"]["gpl"]["latest"]["end_record_id"], 2)
        self.assertIsNone(data["blended_cost"]["90d"]["eur_per_100km"])
        self.assertEqual(data["blended_cost"]["all_time"]["distance_km"], 416)

    def test_partial_fills_and_weighted_consumption(self):
        rows = [
            fill(1, "2026-11-01", 1000, 25, 20),
            fill(2, "2026-11-04", 1200, 10, 8, full=False),
            fill(3, "2026-11-06", 1300, 15, 12),
            fill(4, "2026-11-14", 1800, 30, 24),
        ]
        gpl = fuel_metrics(rows, today="2026-11-14")["gpl"]
        self.assertEqual(gpl["intervals"][0]["litres"], 25)
        self.assertAlmostEqual(gpl["average_l_per_100km"], 55 / 800 * 100)
        self.assertEqual(fuel_metrics(rows, 5, "2026-11-14")["gpl"]["latest"]["end_record_id"], 4)

    def test_same_odometer_two_fuels_and_opening_spend(self):
        rows = [
            fill(1, "2026-11-01", 1000, 25, 20),
            fill(2, "2026-11-01", 1000, 10, 18, fuel="PETROL"),
            fill(3, "2026-11-05", 1400, 30, 24),
            fill(4, "2026-11-05", 1400, 5, 9, fuel="PETROL"),
        ]
        result = blended_cost(rows, 30, "2026-11-06")
        self.assertEqual(result, {"spend_eur": 71, "distance_km": 400, "eur_per_100km": 8.25})

    def test_odometer_drop_in_partial_fill_breaks_interval(self):
        rows = [
            fill(1, "2026-11-01", 1000, 25, 20),
            fill(2, "2026-11-02", 500, 10, 8, full=False),
            fill(3, "2026-11-05", 1400, 30, 24),
        ]
        self.assertIsNone(fuel_metrics(rows, today="2026-11-05")["gpl"]["latest"])


class MaintenanceAnalyticsTests(unittest.TestCase):
    def test_reports_the_odometer_baseline_separately_from_the_latest_date(self):
        item = {"id": 1, "interval_km": 15000, "interval_months": 12}
        services = [
            {"id": 1, "item_id": 1, "date": None, "odometer_km": 161209},
            {"id": 2, "item_id": 1, "date": "2026-05-21", "odometer_km": 160000},
        ]
        result = maintenance_status(item, services, {"odometer_km": 177742}, "2026-12-07")
        self.assertEqual(result["last_service"]["date"], "2026-05-21")
        self.assertEqual(result["last_service_odometer_km"], 161209)
        self.assertIsNone(result["last_service_odometer_date"])
        self.assertEqual(result["age_km"], 16533)
        self.assertEqual(result["status"], "overdue")


if __name__ == "__main__":
    unittest.main()
