import tempfile
import unittest
from contextlib import closing
from pathlib import Path

import db
from server import Handler, Problem


class DocumentTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "yarisu.sqlite3"
        db.initialize(path)
        self.conn = self.enterContext(closing(db.connect(path)))
        self.handler = Handler.__new__(Handler)

    def request(self, method, route, payload=None):
        self.handler.command = method
        self.handler.body = lambda *args: payload
        with self.conn:
            data, _ = self.handler.route(self.conn, route, {})
        return data

    def test_multiple_documents_per_scan_round_trip_without_log_side_effects(self):
        before = self.request("GET", "/data")
        invoice = {
            "title": "Synthetic invoice",
            "kind": "service_invoice",
            "vehicle_scope": "tracked",
            "paperless_doc_id": 123,
            "external_id": "paperless:123:invoice",
            "odometer_km": 210000,
            "currency": "RON",
            "total": 42.5,
            "line_items": [{"description": "Labor", "amount": 42.5, "quantity": 0.5}],
        }
        diagnostic = {
            "title": "Synthetic hybrid check",
            "kind": "diagnostic",
            "paperless_doc_id": "123",
            "external_id": "paperless:123:check",
            "details": [{"label": "Isolation", "value": "Pass"}],
            "deadlines": [{"label": "Next check", "date": "2027-01-02", "tracked": True}],
            "needs_review": True,
        }
        payload = {"records": [invoice, diagnostic]}
        added = self.request("POST", "/documents/bulk", payload)
        self.assertEqual(added, self.request("POST", "/documents/bulk", payload))
        invoice_row, result = added["records"]
        self.assertEqual({row["paperless_doc_id"] for row in added["records"]}, {"123"})
        self.assertNotEqual(invoice_row["id"], result["id"])
        changed = self.request(
            "PATCH", f'/documents/{result["id"]}', {"needs_review": False}
        )
        self.assertEqual(changed["details"], diagnostic["details"])
        self.assertEqual(changed["deadlines"][0]["date"], "2027-01-02")
        self.assertFalse(changed["needs_review"])
        after = self.request("GET", "/data")
        for key in ("services", "fuel", "vehicle", "dashboard"):
            self.assertEqual(before[key], after[key])
        backup = self.request("GET", "/backup")
        self.request("DELETE", f'/documents/{invoice_row["id"]}')
        self.request("POST", "/backup", backup)
        self.assertEqual(self.request("GET", "/backup"), backup)
        backup.pop("documents")
        self.request("POST", "/backup", backup)
        self.assertEqual(self.request("GET", "/documents"), [])

    def test_invalid_bulk_rolls_back(self):
        with self.assertRaises(Problem):
            self.request("POST", "/documents/bulk", [
                {"title": "Valid", "kind": "work_order"},
                {"title": "Invalid", "kind": "inspection", "deadlines": [{"label": "No target"}]},
            ])
        self.assertEqual(self.request("GET", "/documents"), [])
