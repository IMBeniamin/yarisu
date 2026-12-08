"""Dependency-free HTTP API for Yarisu."""

from __future__ import annotations

import base64
import binascii
import csv
import json
import os
import re
import secrets
import sqlite3
import math
import mimetypes
from datetime import date, datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse
from http.client import HTTPSConnection, HTTPException

import db
import analytics
import mcp_tools
import telemetry

API_TOKEN = os.environ.get("YARISU_API_TOKEN", "")
AUTH_HEADER = os.environ.get("YARISU_AUTH_HEADER", "X-authentik-username")
DEV_AUTH_BYPASS = os.environ.get("YARISU_DEV_AUTH_BYPASS", "0").lower() in (
    "1",
    "true",
    "yes",
)
PAPERLESS_BASE_URL = os.environ.get("PAPERLESS_BASE_URL", "").rstrip("/")
MAX_BACKUP_BYTES = int(os.environ.get("YARISU_MAX_BACKUP_BYTES", str(50 * 1024 * 1024)))
MCP_ORIGIN = os.environ.get("YARISU_MCP_ORIGIN", "").rstrip("/")
MCP_RESOURCE = MCP_ORIGIN + "/mcp"
MCP_IDENTITY = os.environ.get("YARISU_MCP_IDENTITY", "").rstrip("/")
MCP_TOKEN = os.environ.get("YARISU_MCP_TOKEN", "")
RESOURCE_METADATA = "/.well-known/oauth-protected-resource"
AUTH_METADATA = "/.well-known/oauth-authorization-server"
MCP_CLIENT_ORIGINS = {"https://gemini.google.com", "https://chatgpt.com", MCP_ORIGIN}


class Problem(Exception):
    def __init__(self, status: int, message: str):
        self.status, self.message = status, message


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def paperless_base(value):
    if value in (None, ""):
        return ""
    if not isinstance(value, str):
        raise Problem(
            400, "paperless_base_url must be an http(s) URL without credentials"
        )
    parsed = urlparse(value)
    if (
        parsed.scheme not in ("http", "https")
        or not parsed.netloc
        or parsed.username
        or parsed.password
    ):
        raise Problem(
            400, "paperless_base_url must be an http(s) URL without credentials"
        )
    return value.rstrip("/")


def present(row):
    if row is None:
        return None
    result = dict(row)
    for key in ("active_dtcs", "pending_dtcs"):
        if key in result:
            try:
                result[key] = json.loads(result[key])
            except json.JSONDecodeError:
                result[key] = [] if key.endswith("dtcs") else {}
    if "raw_json" in result:
        try:
            result["raw_json"] = json.loads(result["raw_json"])
        except json.JSONDecodeError:
            result["raw_json"] = {}
    if "needs_review" in result:
        result["needs_review"] = bool(result["needs_review"])
    if "full_tank" in result:
        result["full_tank"] = bool(result["full_tank"])
    for key in ("details", "line_items", "deadlines"):
        if key in result:
            result[key] = json.loads(result[key])
    return result


def parse_date(value, optional=False):
    if value in (None, "") and optional:
        return None
    if not isinstance(value, str):
        raise Problem(400, "date must be an ISO date string")
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise Problem(400, "date must be YYYY-MM-DD")
    if parsed.isoformat() != value:
        raise Problem(400, "date must be YYYY-MM-DD")
    return value


def as_number(value, name, optional=False, minimum=None):
    if value in (None, "") and optional:
        return None
    if isinstance(value, bool):
        raise Problem(400, f"{name} must be numeric")
    try:
        value = float(value)
    except (ValueError, TypeError):
        raise Problem(400, f"{name} must be numeric")
    if not math.isfinite(value):
        raise Problem(400, f"{name} must be finite")
    if minimum is not None and value < minimum:
        raise Problem(400, f"{name} must be at least {minimum}")
    return value


def integer(value, name, optional=False, minimum=0):
    v = as_number(value, name, optional, minimum)
    if v is not None and not v.is_integer():
        raise Problem(400, f"{name} must be an integer")
    return int(v) if v is not None else None


def clean_text(obj, key, default="", maximum=4000):
    value = obj.get(key, default)
    if value is None:
        value = default
    if not isinstance(value, str) or len(value) > maximum:
        raise Problem(400, f"{key} must be text of at most {maximum} characters")
    return value


def record_common(obj):
    external_id = obj.get("external_id")
    if external_id is not None and (
        not isinstance(external_id, str) or len(external_id) > 200
    ):
        raise Problem(400, "external_id must be at most 200 characters")
    if external_id == "":
        external_id = None
    needs_review = obj.get("needs_review", False)
    if not isinstance(needs_review, bool):
        raise Problem(400, "needs_review must be boolean")
    doc = obj.get("paperless_doc_id")
    if doc is not None:
        try:
            doc = int(doc)
        except (ValueError, TypeError, OverflowError):
            raise Problem(400, "paperless_doc_id must be a positive integer")
        if doc < 1:
            raise Problem(400, "paperless_doc_id must be a positive integer")
    return {
        "external_id": external_id,
        "needs_review": int(needs_review),
        "paperless_doc_id": str(doc) if doc is not None else None,
    }


DOCUMENT_KINDS = {
    "registration": "Registration / libretto",
    "type_approval": "Type approval / conformity",
    "lpg": "LPG installation / approval",
    "ownership": "Purchase / ownership transfer",
    "tax": "Vehicle tax / bollo",
    "inspection": "Roadworthiness inspection / revisione",
    "insurance_policy": "Insurance policy / certificate",
    "insurance_receipt": "Insurance payment receipt",
    "insurance_quote": "Insurance quote",
    "insurance_risk": "Insurance risk certificate",
    "warranty": "Warranty certificate",
    "warranty_terms": "Warranty terms",
    "work_order": "Work order / estimate",
    "service_invoice": "Service / repair invoice",
    "parts_purchase": "Parts / tyre purchase",
    "fuel_receipt": "Fuel receipt",
    "diagnostic": "Diagnostics / hybrid health check",
    "alignment": "Wheel alignment report",
    "manual": "Manual / technical reference",
    "other": "Other",
}
DOCUMENT_SCOPES = ("tracked", "reference", "unverified")
DOCUMENT_FIELDS = {
    "kind", "title", "vehicle_scope", "issuer", "reference", "date",
    "valid_from", "valid_until", "odometer_km", "currency", "subtotal", "tax",
    "total", "paid_amount", "details", "line_items", "deadlines", "notes",
    "external_id", "needs_review", "paperless_doc_id",
}


def document_entries(obj, key, fields):
    rows = obj.get(key, [])
    if not isinstance(rows, list) or len(rows) > 200:
        raise Problem(400, f"{key} must be an array of up to 200 entries")
    if any(not isinstance(row, dict) or set(row) - fields for row in rows):
        raise Problem(400, f"invalid {key} entry fields")
    return rows


def document_values(obj):
    if not isinstance(obj, dict) or set(obj) - DOCUMENT_FIELDS:
        raise Problem(400, "invalid document fields")
    title = clean_text(obj, "title", maximum=200).strip()
    if not title:
        raise Problem(400, "title is required")
    kind, scope = obj.get("kind"), obj.get("vehicle_scope", "unverified")
    if kind not in DOCUMENT_KINDS or scope not in DOCUMENT_SCOPES:
        raise Problem(400, "invalid document kind or vehicle scope")
    doc_id = obj.get("paperless_doc_id")
    if doc_id is not None and not (
        type(doc_id) is int and 0 < doc_id < 10**19
        or isinstance(doc_id, str) and re.fullmatch(r"[1-9][0-9]{0,18}", doc_id)
    ):
        raise Problem(400, "paperless_doc_id must be a positive integer of up to 19 digits")
    data = {"title": title, "kind": kind, "vehicle_scope": scope, **record_common(obj)}
    for key in ("issuer", "reference", "notes"):
        data[key] = clean_text(obj, key, maximum=4000 if key == "notes" else 200)
    for key in ("date", "valid_from", "valid_until"):
        data[key] = parse_date(obj.get(key), True)
    if data["valid_from"] and data["valid_until"] and data["valid_from"] > data["valid_until"]:
        raise Problem(400, "valid_until must be on or after valid_from")
    data["odometer_km"] = integer(obj.get("odometer_km"), "odometer_km", True)
    currency = clean_text(obj, "currency", maximum=3).upper()
    if currency and not re.fullmatch(r"[A-Z]{3}", currency):
        raise Problem(400, "currency must be a three-letter currency code")
    data["currency"] = currency or None
    amounts = ("subtotal", "tax", "total", "paid_amount")
    for key in amounts:
        data[key] = as_number(obj.get(key), key, True)

    details = []
    for row in document_entries(obj, "details", {"label", "value"}):
        label = clean_text(row, "label", maximum=120).strip()
        value = clean_text(row, "value").strip()
        if not label or not value:
            raise Problem(400, "each detail needs a label and value")
        details.append({"label": label, "value": value})

    line_items = []
    line_numbers = ("quantity", "unit_price", "discount_pct", "vat_pct", "amount")
    for row in document_entries(obj, "line_items", {"description", "code", "unit", *line_numbers}):
        line = {"description": clean_text(row, "description", maximum=500).strip()}
        if not line["description"]:
            raise Problem(400, "each line item needs a description")
        for key in ("code", "unit"):
            line[key] = clean_text(row, key, maximum=100)
        for key in line_numbers:
            line[key] = as_number(row.get(key), key, True)
        line_items.append(line)
    if not currency and (
        any(data[key] is not None for key in amounts)
        or any(row["unit_price"] is not None or row["amount"] is not None for row in line_items)
    ):
        raise Problem(400, "currency is required for monetary amounts")

    deadlines = []
    for row in document_entries(obj, "deadlines", {"label", "date", "odometer_km", "tracked"}):
        label = clean_text(row, "label", maximum=120).strip()
        day = parse_date(row.get("date"), True)
        km = integer(row.get("odometer_km"), "deadline odometer_km", True)
        tracked = row.get("tracked", False)
        if not label or (day is None and km is None) or not isinstance(tracked, bool):
            raise Problem(400, "each deadline needs a label, a date or odometer, and a boolean tracked flag")
        deadlines.append({"label": label, "date": day, "odometer_km": km, "tracked": tracked})
    for key, rows in (("details", details), ("line_items", line_items), ("deadlines", deadlines)):
        data[key] = json.dumps(rows, ensure_ascii=False)
    return data


def fuel_values(obj, partial=False):
    data = {}
    if not partial or "fuel_type" in obj:
        fuel_type = str(obj.get("fuel_type", "")).upper()
        if fuel_type not in ("GPL", "PETROL"):
            raise Problem(400, "fuel_type must be GPL or PETROL")
        data["fuel_type"] = fuel_type
    if not partial or "date" in obj:
        data["date"] = parse_date(obj.get("date"))
    if not partial or "odometer_km" in obj:
        data["odometer_km"] = integer(obj.get("odometer_km"), "odometer_km")
    if partial and not any(k in obj for k in ("litres", "total_eur", "unit_price_eur")):
        pass
    else:
        lit = as_number(obj.get("litres"), "litres", True, 0.000001)
        total = as_number(obj.get("total_eur"), "total_eur", True, 0)
        price = as_number(obj.get("unit_price_eur"), "unit_price_eur", True, 0)
        if lit is None and total is not None and price is not None and price > 0:
            lit = total / price
        elif total is None and lit is not None and price is not None:
            total = lit * price
        elif price is None and lit is not None and total is not None:
            price = total / lit
        elif lit is None or total is None or price is None:
            raise Problem(
                400, "provide any two of litres, total_eur and unit_price_eur"
            )
        if lit is None or total is None or price is None:
            raise Problem(
                400, "litres, total_eur and unit_price_eur must determine one another"
            )
        data.update(litres=lit, total_eur=total, unit_price_eur=price)
    if not partial or "full_tank" in obj:
        full = obj.get("full_tank", True)
        if not isinstance(full, bool):
            raise Problem(400, "full_tank must be boolean")
        data["full_tank"] = int(full)
    if not partial or "notes" in obj:
        data["notes"] = clean_text(obj, "notes")
    if not partial:
        data.update(record_common(obj))
    else:
        for k, v in record_common(obj).items():
            if k in obj:
                data[k] = v
    return data


def service_values(obj, partial=False):
    data = {}
    for key in ("item_id", "item_name", "date", "odometer_km", "cost_eur", "notes"):
        if partial and key not in obj:
            continue
        if key == "item_id":
            data[key] = integer(obj.get(key), key, True, 1)
        elif key == "item_name":
            value = obj.get(key)
            if not isinstance(value, str) or not value.strip() or len(value) > 200:
                raise Problem(400, "item_name is required (max 200 characters)")
            data[key] = value.strip()
        elif key == "date":
            data[key] = parse_date(obj.get(key), True)
        elif key == "odometer_km":
            data[key] = integer(obj.get(key), key, True)
        elif key == "cost_eur":
            data[key] = as_number(obj.get(key), key, True, 0)
        else:
            data[key] = clean_text(obj, key)
    if not partial:
        data.update(record_common(obj))
    else:
        for k, v in record_common(obj).items():
            if k in obj:
                data[k] = v
    return data


def telemetry_values(obj):
    if not isinstance(obj, dict):
        raise Problem(400, "snapshot must be an object")
    timestamp = obj.get("timestamp") or obj.get("date")
    if not isinstance(timestamp, str) or not timestamp or len(timestamp) > 40:
        raise Problem(400, "timestamp is required")
    try:
        parsed_timestamp = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    except ValueError:
        raise Problem(400, "timestamp must be ISO 8601")
    # OBD exports often omit an offset; consistently interpret those times as UTC.
    if parsed_timestamp.tzinfo is None:
        parsed_timestamp = parsed_timestamp.replace(tzinfo=timezone.utc)
    timestamp = parsed_timestamp.astimezone(timezone.utc).isoformat()
    active = obj.get("active_dtcs", []) or []
    pending = obj.get("pending_dtcs", []) or []
    if (
        not isinstance(active, list)
        or not isinstance(pending, list)
        or any(not isinstance(x, str) for x in active + pending)
    ):
        raise Problem(400, "active_dtcs and pending_dtcs must be arrays of strings")
    data = {
        "timestamp": timestamp,
        "odometer_km": integer(obj.get("odometer_km"), "odometer_km", True),
        "trip_distance_km": as_number(
            obj.get("trip_distance_km"), "trip_distance_km", True, 0
        ),
        "active_dtcs": json.dumps(active),
        "pending_dtcs": json.dumps(pending),
        "source": clean_text(obj, "source", "api", 100),
        "raw_json": json.dumps(obj),
    }
    for key in (
        "ltft_pct",
        "stft_pct",
        "aux_battery_v",
        "coolant_temp_c",
        "hv_soc_pct",
        "hv_temp_c",
        "hv_soh_pct",
    ):
        data[key] = as_number(obj.get(key), key, True)
    data["external_id"] = obj.get("external_id")
    if data["external_id"] is not None and not isinstance(data["external_id"], str):
        raise Problem(400, "external_id must be text")
    return data


def insert_idempotent(conn, table, data):
    ext = data.get("external_id")
    if ext:
        cols = ",".join(data)
        marks = ",".join("?" for _ in data)
        conn.execute(
            f"INSERT INTO {table} ({cols}) VALUES ({marks}) ON CONFLICT(external_id) DO NOTHING",
            list(data.values()),
        )
        row = conn.execute(
            f"SELECT * FROM {table} WHERE external_id=?", (ext,)
        ).fetchone()
    else:
        cols = ",".join(data)
        cur = conn.execute(
            f"INSERT INTO {table} ({cols}) VALUES ({','.join('?' for _ in data)})",
            list(data.values()),
        )
        row = conn.execute(
            f"SELECT * FROM {table} WHERE id=?", (cur.lastrowid,)
        ).fetchone()
    return present(row)


def current_odometer(conn):
    row = conn.execute("SELECT odometer_km FROM vehicle WHERE id=1").fetchone()
    return row[0] if row else 0


def raise_odometer(conn, km):
    if km is not None:
        conn.execute(
            "UPDATE vehicle SET odometer_km=MAX(odometer_km,?),updated_at=CURRENT_TIMESTAMP WHERE id=1",
            (km,),
        )


class Handler(BaseHTTPRequestHandler):
    server_version = "Yarisu/1.0"

    def log_message(self, fmt, *args):
        # Avoid logging potentially sensitive request bodies or tokens.
        super().log_message(fmt, *args)

    def setup(self):
        super().setup()
        self.connection.settimeout(30)

    def send_json(self, status, value, headers=None):
        data = json_bytes(value)
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def body(self, max_size=2_000_000):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise Problem(400, "invalid Content-Length")
        if length < 0 or length > max_size:
            raise Problem(413, "request body too large")
        raw = self.rfile.read(length)
        if self.headers.get_content_type() != "application/json":
            raise Problem(415, "Content-Type must be application/json")
        try:
            value = json.loads(raw)
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise Problem(400, "invalid JSON")
        return value

    def serve_static(self, path):
        root = (db.APP_DIR / "public").resolve()
        name = "index.html" if path == "/" else unquote(path).lstrip("/")
        target = (root / name).resolve()
        if not target.is_relative_to(root) or not target.is_file():
            target = root / "index.html"
        if not target.is_file():
            raise Problem(404, "not found")
        content = target.read_bytes()
        self.send_response(200)
        self.send_header(
            "Content-Type",
            mimetypes.guess_type(str(target))[0] or "application/octet-stream",
        )
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
        )
        self.end_headers()
        self.wfile.write(content)

    def authorize(self, api):
        if api:
            if not API_TOKEN:
                raise Problem(503, "API bearer token is not configured")
            header = self.headers.get("Authorization", "")
            token = header[7:] if header.lower().startswith("bearer ") else ""
            if not secrets.compare_digest(token.encode(), API_TOKEN.encode()):
                raise Problem(401, "valid bearer token required")
        elif not DEV_AUTH_BYPASS:
            if not self.headers.get(AUTH_HEADER):
                raise Problem(401, "Authentik identity header required")

    def same_origin(self):
        origin = self.headers.get("Origin")
        if not origin:
            return
        parsed = urlparse(origin)
        external_host = self.headers.get("X-Forwarded-Host", "")
        host = (
            external_host.split(",", 1)[0].strip()
            if external_host
            else self.headers.get("Host", "")
        )
        if not parsed.netloc or parsed.netloc.lower() != host.lower():
            raise Problem(403, "cross-origin mutation rejected")

    def do_GET(self):
        self.dispatch()

    def do_HEAD(self):
        if urlparse(self.path).path.rstrip("/") in {
            "/mcp",
            RESOURCE_METADATA,
            RESOURCE_METADATA + "/mcp",
            AUTH_METADATA,
        }:
            self.dispatch()
        else:
            self.send_empty(405, {})

    def do_POST(self):
        self.dispatch()

    def do_PATCH(self):
        self.dispatch()

    def do_DELETE(self):
        self.dispatch()

    def dispatch(self):
        try:
            parsed = urlparse(self.path)
            path = parsed.path.rstrip("/") or "/"
            if (
                MCP_ORIGIN
                and MCP_IDENTITY
                and path
                in {
                    "/mcp",
                    RESOURCE_METADATA,
                    RESOURCE_METADATA + "/mcp",
                    AUTH_METADATA,
                }
            ):
                return self.mcp_request(path)
            if path == "/healthz":
                return self.send_json(200, {"status": "ok"})
            api = path.startswith("/api/")
            ui = path.startswith("/ui/")
            if path in ("/openapi.json", "/api/openapi.json"):
                self.authorize(True)
                return self.send_json(200, load_openapi())
            if path == "/ui/openapi.json" and self.command == "GET":
                self.authorize(False)
                return self.send_json(200, load_openapi())
            if path == "/api/docs":
                self.authorize(True)
                payload = b'<!doctype html><meta charset="utf-8"><title>Yarisu API</title><h1>Yarisu API</h1><p><a href="/openapi.json">OpenAPI specification</a></p>'
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            if path == "/" or not api and not ui:
                self.authorize(False)
                if self.command != "GET":
                    raise Problem(405, "method not allowed")
                return self.serve_static(path)
            if not api and not ui:
                raise Problem(404, "not found")
            self.authorize(api)
            if self.command in ("POST", "PATCH", "DELETE") and ui:
                self.same_origin()
            route = path[4:] if api else path[3:]
            from contextlib import closing

            with closing(db.connect()) as conn, conn:
                result, status = self.route(conn, route, parse_qs(parsed.query))
            self.send_json(status, result)
        except Problem as e:
            self.send_json(e.status, {"error": e.message})
        except sqlite3.IntegrityError:
            self.send_json(
                409, {"error": "record conflicts with existing data or constraints"}
            )
        except Exception as e:
            self.log_error("request failed: %s", e)
            self.send_json(500, {"error": "internal server error"})

    def mcp_request(self, path):
        if path != "/mcp":
            if self.command not in ("GET", "HEAD"):
                return self.send_json(
                    405, {"error": "method not allowed"}, {"Allow": "GET, HEAD"}
                )
            if path == AUTH_METADATA:
                return self.send_json(
                    200,
                    {
                        "issuer": MCP_ORIGIN,
                        "authorization_endpoint": MCP_IDENTITY
                        + "/application/o/authorize/",
                        "token_endpoint": MCP_IDENTITY + "/application/o/token/",
                        "revocation_endpoint": MCP_IDENTITY + "/application/o/revoke/",
                        "response_types_supported": ["code"],
                        "grant_types_supported": [
                            "authorization_code",
                            "refresh_token",
                        ],
                        "code_challenge_methods_supported": ["S256"],
                        "token_endpoint_auth_methods_supported": [
                            "client_secret_post",
                            "client_secret_basic",
                        ],
                        "scopes_supported": ["openid", "offline_access"],
                    },
                )
            return self.send_json(
                200,
                {
                    "resource": MCP_RESOURCE,
                    "authorization_servers": [MCP_ORIGIN],
                    "scopes_supported": ["openid", "offline_access"],
                    "bearer_methods_supported": ["header"],
                    "resource_name": "Yarisu",
                },
            )

        origin = self.headers.get("Origin")
        if origin and origin not in MCP_CLIENT_ORIGINS:
            raise Problem(403, "invalid origin")
        if self.command == "OPTIONS":
            return self.send_empty(204, self.mcp_cors_headers(origin))
        headers = self.mcp_cors_headers(origin)
        if not self.mcp_authorized():
            headers["WWW-Authenticate"] = (
                f'Bearer resource_metadata="{MCP_ORIGIN}{RESOURCE_METADATA}/mcp", scope="openid"'
            )
            return self.send_json(
                401, {"error": "OAuth access token required"}, headers
            )
        if self.command != "POST":
            headers["Allow"] = "POST"
            return self.send_empty(405, headers)
        try:
            request = self.body(max_size=250_000)
        except Problem as error:
            if error.message != "invalid JSON":
                raise
            return self.send_json(
                400,
                {
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32700, "message": "Parse error"},
                },
                headers,
            )
        status, response = mcp_tools.handle(request, self.mcp_tool)
        if response is None:
            return self.send_empty(status, headers)
        return self.send_json(status, response, headers)

    def do_OPTIONS(self):
        if urlparse(self.path).path.rstrip("/") == "/mcp":
            self.dispatch()
        else:
            self.send_empty(405, {})

    def send_empty(self, status, headers):
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        for key, value in headers.items():
            self.send_header(key, value)
        self.end_headers()

    def mcp_cors_headers(self, origin):
        if not origin:
            return {}
        return {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version",
            "Access-Control-Expose-Headers": "WWW-Authenticate",
            "Vary": "Origin",
        }

    def mcp_authorized(self):
        scheme, _, token = self.headers.get("Authorization", "").partition(" ")
        if (
            scheme.lower() == "bearer"
            and MCP_TOKEN
            and secrets.compare_digest(token.encode(), MCP_TOKEN.encode())
        ):
            return True
        if (
            scheme.lower() != "bearer"
            or len(token) > 8192
            or not re.fullmatch(
                r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", token
            )
        ):
            return False
        try:
            encoded = token.split(".")[1]
            token_payload = json.loads(
                base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
            )
        except (binascii.Error, ValueError):
            return False
        # Inspect the untrusted envelope only to filter out unrelated tokens.
        # Authentik verifies the full token and evaluates current membership.
        if not isinstance(token_payload, dict) or token_payload.get("iss") != (
            MCP_IDENTITY + "/application/o/yarisu-mcp/"
        ):
            return False
        identity = urlparse(MCP_IDENTITY)
        if identity.scheme != "https" or not identity.hostname:
            raise Problem(503, "identity provider unavailable")
        connection = HTTPSConnection(identity.hostname, identity.port, timeout=5)
        try:
            connection.request(
                "GET",
                "/application/o/userinfo/",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Accept": "application/json",
                },
            )
            response = connection.getresponse()
            if response.status in (400, 401, 403):
                return False
            if response.status != 200:
                raise Problem(503, "identity provider unavailable")
            claims = json.loads(response.read(65536))
        except (OSError, HTTPException, ValueError) as error:
            raise Problem(503, "identity provider unavailable") from error
        finally:
            connection.close()
        return (
            isinstance(claims, dict)
            and bool(claims.get("sub"))
            and claims.get("yarisu_mcp_resource") == MCP_RESOURCE
        )

    def mcp_tool(self, action, arguments):
        from contextlib import closing

        with closing(db.connect()) as conn, conn:
            if action == "get_vehicle":
                return present(
                    conn.execute(
                        "SELECT name, model, odometer_km, gpl_tank_litres, petrol_tank_litres FROM vehicle WHERE id=1"
                    ).fetchone()
                )
            if action == "list_items":
                return [
                    present(row)
                    for row in conn.execute(
                        "SELECT id, name, category, interval_km, interval_months FROM maintenance_items ORDER BY name"
                    )
                ]
            if action in ("list_fuel_records", "list_service_records"):
                table = "fuel" if action == "list_fuel_records" else "services"
                limit = min(50, integer(arguments.get("limit", 10), "limit", minimum=1))
                return self.list_rows(conn, table, "date DESC,id DESC", limit)
            if action in ("submit_services", "submit_fuel"):
                rows = arguments if isinstance(arguments, list) else [arguments]
                return self.create_records(
                    conn, action.removeprefix("submit_"), rows, True
                )
            if action == "record_odometer":
                km = integer(arguments.get("odometer_km"), "odometer_km")
                raise_odometer(conn, km)
                return {"odometer_km": current_odometer(conn)}
        raise Problem(400, "unknown tool")

    def route(self, conn, route, query):
        if route == "/data" and self.command == "GET":
            conn.execute("BEGIN")
            data = {
                "vehicle": present(
                    conn.execute("SELECT * FROM vehicle WHERE id=1").fetchone()
                ),
                "maintenance_items": [
                    present(r)
                    for r in conn.execute(
                        "SELECT * FROM maintenance_items ORDER BY priority,name"
                    )
                ],
                "services": self.list_rows(conn, "services", "date DESC,id DESC", None),
                "fuel": self.list_rows(conn, "fuel", "date DESC,id DESC", None),
                "documents": self.list_rows(conn, "documents", "date DESC,id DESC", None),
                "document_kinds": DOCUMENT_KINDS,
                "telemetry": self.list_rows(
                    conn, "telemetry", "timestamp DESC,id DESC", 100
                ),
                "settings": self.effective_settings(conn),
            }
            data["dashboard"] = self.dashboard(data)
            return data, 200
        if route == "/vehicle":
            if self.command == "GET":
                return present(
                    conn.execute("SELECT * FROM vehicle WHERE id=1").fetchone()
                ), 200
            if self.command == "PATCH":
                obj = self.body()
                allowed = {
                    "name",
                    "model",
                    "notes",
                    "odometer_km",
                    "gpl_tank_litres",
                    "petrol_tank_litres",
                }
                if not isinstance(obj, dict) or set(obj) - allowed:
                    raise Problem(400, "invalid vehicle fields")
                data = {}
                for key in allowed:
                    if key not in obj:
                        continue
                    if key in ("name", "model", "notes"):
                        data[key] = clean_text(
                            obj, key, maximum=2000 if key == "notes" else 200
                        )
                    else:
                        data[key] = (
                            integer(obj[key], key, minimum=0)
                            if key == "odometer_km"
                            else as_number(obj[key], key, minimum=0.1)
                        )
                if data:
                    conn.execute(
                        "UPDATE vehicle SET "
                        + ",".join(f"{k}=?" for k in data)
                        + ",updated_at=CURRENT_TIMESTAMP WHERE id=1",
                        list(data.values()),
                    )
                return present(
                    conn.execute("SELECT * FROM vehicle WHERE id=1").fetchone()
                ), 200
        if route == "/items" or route.startswith("/items/"):
            return self.items(conn, route)
        if route in ("/fuel", "/fuel/bulk") or route.startswith("/fuel/"):
            return self.records(conn, route, "fuel")
        if route in ("/services", "/services/bulk") or route.startswith("/services/"):
            return self.records(conn, route, "services")
        if route == "/documents" or route.startswith("/documents/"):
            return self.documents(conn, route)
        if route == "/telemetry" or route == "/telemetry/csv":
            return self.telemetry_route(conn, route)
        if route == "/settings":
            return self.settings(conn)
        if route == "/backup":
            return self.backup(conn)
        raise Problem(404, "route not found")

    def list_rows(self, conn, table, order, limit=500):
        sql = f"SELECT * FROM {table} ORDER BY {order}"
        if limit is not None:
            return [present(r) for r in conn.execute(sql + " LIMIT ?", (limit,))]
        return [present(r) for r in conn.execute(sql)]

    def documents(self, conn, route):
        if route == "/documents" and self.command == "GET":
            return self.list_rows(conn, "documents", "date DESC,id DESC", None), 200
        if route in ("/documents", "/documents/bulk"):
            if self.command != "POST":
                raise Problem(405, "method not allowed")
            obj = self.body()
            if route == "/documents":
                return insert_idempotent(conn, "documents", document_values(obj)), 201
            rows = obj.get("records") if isinstance(obj, dict) else obj
            if not isinstance(rows, list) or len(rows) > 500:
                raise Problem(400, "bulk body must contain up to 500 records")
            records = [
                insert_idempotent(conn, "documents", document_values(row))
                for row in rows
            ]
            return {"records": records, "count": len(records)}, 201
        match = re.fullmatch(r"/documents/(\d+)", route)
        if not match:
            raise Problem(404, "route not found")
        ident = match.group(1)
        if self.command == "PATCH":
            obj = self.body()
            if not isinstance(obj, dict) or not obj or set(obj) - DOCUMENT_FIELDS:
                raise Problem(400, "invalid document fields")
        if self.command in ("PATCH", "DELETE"):
            conn.execute("BEGIN IMMEDIATE")
        row = present(conn.execute("SELECT * FROM documents WHERE id=?", (ident,)).fetchone())
        if row is None:
            raise Problem(404, "document not found")
        if self.command == "GET":
            return row, 200
        if self.command == "DELETE":
            conn.execute("DELETE FROM documents WHERE id=?", (ident,))
            return {"deleted": True}, 200
        if self.command == "PATCH":
            data = document_values({**{k: row[k] for k in DOCUMENT_FIELDS}, **obj})
            conn.execute(
                "UPDATE documents SET " + ",".join(f"{key}=?" for key in data)
                + ",updated_at=CURRENT_TIMESTAMP WHERE id=?",
                [*data.values(), ident],
            )
            return present(conn.execute("SELECT * FROM documents WHERE id=?", (ident,)).fetchone()), 200
        raise Problem(405, "method not allowed")

    def items(self, conn, route):
        tail = route.removeprefix("/items")
        if not tail:
            if self.command == "GET":
                return self.list_rows(
                    conn, "maintenance_items", "priority,name", None
                ), 200
            if self.command == "POST":
                obj = self.body()
                if not isinstance(obj, dict) or set(obj) - {
                    "name",
                    "category",
                    "interval_km",
                    "interval_months",
                    "notes",
                    "priority",
                }:
                    raise Problem(400, "invalid maintenance item fields")
                name = obj.get("name")
                if not isinstance(name, str) or not name.strip():
                    raise Problem(400, "name is required")
                fields = {
                    "name": name.strip(),
                    "category": clean_text(obj, "category", "OTHER", 100),
                    "interval_km": integer(
                        obj.get("interval_km"), "interval_km", True, 1
                    ),
                    "interval_months": integer(
                        obj.get("interval_months"), "interval_months", True, 1
                    ),
                    "notes": clean_text(obj, "notes"),
                    "priority": integer(obj.get("priority", 100), "priority"),
                }
                cur = conn.execute(
                    "INSERT INTO maintenance_items(name,category,interval_km,interval_months,notes,priority) VALUES(?,?,?,?,?,?)",
                    tuple(fields.values()),
                )
                return present(
                    conn.execute(
                        "SELECT * FROM maintenance_items WHERE id=?", (cur.lastrowid,)
                    ).fetchone()
                ), 201
        match = re.fullmatch(r"/(\d+)", tail)
        if not match:
            raise Problem(404, "route not found")
        item_id = int(match.group(1))
        if self.command == "DELETE":
            cur = conn.execute("DELETE FROM maintenance_items WHERE id=?", (item_id,))
            if not cur.rowcount:
                raise Problem(404, "item not found")
            return {"deleted": True}, 200
        if self.command == "PATCH":
            obj = self.body()
            allowed = (
                "name",
                "category",
                "interval_km",
                "interval_months",
                "notes",
                "priority",
            )
            if not isinstance(obj, dict) or set(obj) - set(allowed):
                raise Problem(400, "invalid maintenance item fields")
            data = {k: obj[k] for k in allowed if k in obj}
            if "name" in data and (
                not isinstance(data["name"], str) or not data["name"].strip()
            ):
                raise Problem(400, "name is required")
            for k, maximum in (("name", 200), ("category", 100), ("notes", 4000)):
                if k in data and (
                    not isinstance(data[k], str) or len(data[k]) > maximum
                ):
                    raise Problem(
                        400, f"{k} must be text of at most {maximum} characters"
                    )
            for k in ("interval_km", "interval_months", "priority"):
                if k in data:
                    data[k] = integer(data[k], k, k != "priority", 1)
            if data:
                conn.execute(
                    "UPDATE maintenance_items SET "
                    + ",".join(f"{k}=?" for k in data)
                    + ",updated_at=CURRENT_TIMESTAMP WHERE id=?",
                    [*data.values(), item_id],
                )
            row = conn.execute(
                "SELECT * FROM maintenance_items WHERE id=?", (item_id,)
            ).fetchone()
            if not row:
                raise Problem(404, "item not found")
            return present(row), 200
        raise Problem(405, "method not allowed")

    def records(self, conn, route, table):
        singular = "fuel" if table == "fuel" else "service"
        bulk = route.endswith("/bulk")
        if route == f"/{table}" or bulk:
            if self.command == "GET":
                return self.list_rows(
                    conn,
                    table,
                    "date DESC,id DESC",
                    None if table in ("fuel", "services") else 500,
                ), 200
            if self.command != "POST":
                raise Problem(405, "method not allowed")
            obj = self.body()
            return self.create_records(conn, table, obj, bulk), 201
        match = re.fullmatch(rf"/{table}/(\d+)", route)
        if not match:
            raise Problem(404, "route not found")
        row_id = int(match.group(1))
        if self.command == "DELETE":
            cur = conn.execute(f"DELETE FROM {table} WHERE id=?", (row_id,))
            if not cur.rowcount:
                raise Problem(404, f"{singular} record not found")
            return {"deleted": True}, 200
        if self.command == "PATCH":
            obj = self.body()
            if not isinstance(obj, dict):
                raise Problem(400, "record must be an object")
            old = conn.execute(
                f"SELECT * FROM {table} WHERE id=?", (row_id,)
            ).fetchone()
            if not old:
                raise Problem(404, f"{singular} record not found")
            old_data = dict(old)
            if table == "fuel":
                if set(obj) - {
                    "fuel_type",
                    "date",
                    "odometer_km",
                    "litres",
                    "total_eur",
                    "unit_price_eur",
                    "full_tank",
                    "notes",
                    "external_id",
                    "needs_review",
                    "paperless_doc_id",
                }:
                    raise Problem(400, "unsupported fuel record field")
                merged = {
                    **old_data,
                    **obj,
                    "full_tank": bool(obj.get("full_tank", old_data["full_tank"])),
                    "needs_review": bool(
                        obj.get("needs_review", old_data["needs_review"])
                    ),
                }
                if not any(k in obj for k in ("litres", "total_eur", "unit_price_eur")):
                    merged.update(
                        {
                            k: old_data[k]
                            for k in ("litres", "total_eur", "unit_price_eur")
                        }
                    )
                elif (
                    len(
                        [
                            k
                            for k in ("litres", "total_eur", "unit_price_eur")
                            if k in obj
                        ]
                    )
                    < 2
                ):
                    # Preserve the old pair when the caller edits only one value.
                    for k in ("litres", "total_eur", "unit_price_eur"):
                        if k not in obj:
                            merged[k] = old_data[k]
                data = fuel_values(merged)
            else:
                if set(obj) - {
                    "item_id",
                    "item_name",
                    "date",
                    "odometer_km",
                    "cost_eur",
                    "notes",
                    "external_id",
                    "needs_review",
                    "paperless_doc_id",
                }:
                    raise Problem(400, "unsupported service record field")
                merged = {
                    **old_data,
                    **obj,
                    "needs_review": bool(
                        obj.get("needs_review", old_data["needs_review"])
                    ),
                }
                if "item_id" in obj and "item_name" not in obj:
                    item = conn.execute(
                        "SELECT name FROM maintenance_items WHERE id=?",
                        (obj["item_id"],),
                    ).fetchone()
                    if not item:
                        raise Problem(
                            400, "item_id does not identify a maintenance item"
                        )
                    merged["item_name"] = item[0]
                elif "item_name" in obj and "item_id" not in obj:
                    item = conn.execute(
                        "SELECT id FROM maintenance_items WHERE name=?",
                        (obj["item_name"],),
                    ).fetchone()
                    merged["item_id"] = item[0] if item else None
                data = service_values(merged)
            if not data:
                raise Problem(400, "no recognized fields to update")
            conn.execute(
                f"UPDATE {table} SET "
                + ",".join(f"{k}=?" for k in data)
                + ",updated_at=CURRENT_TIMESTAMP WHERE id=?",
                [*data.values(), row_id],
            )
            row = conn.execute(
                f"SELECT * FROM {table} WHERE id=?", (row_id,)
            ).fetchone()
            if not row:
                raise Problem(404, f"{singular} record not found")
            row = present(row)
            raise_odometer(conn, row.get("odometer_km"))
            return row, 200
        raise Problem(405, "method not allowed")

    def create_records(self, conn, table, obj, bulk):
        if not bulk and not isinstance(obj, dict):
            raise Problem(400, "record must be an object")
        if bulk and not isinstance(obj, (dict, list)):
            raise Problem(400, "bulk body must be an object or array")
        objects = (
            obj
            if bulk and isinstance(obj, list)
            else obj.get("records")
            if bulk and isinstance(obj, dict)
            else [obj]
        )
        if not isinstance(objects, list) or len(objects) > 500:
            raise Problem(400, "bulk body must contain up to 500 records")
        out = []
        for one in objects:
            if not isinstance(one, dict):
                raise Problem(400, "each record must be an object")
            if table == "fuel":
                if set(one) - {
                    "fuel_type",
                    "date",
                    "odometer_km",
                    "litres",
                    "total_eur",
                    "unit_price_eur",
                    "full_tank",
                    "notes",
                    "external_id",
                    "needs_review",
                    "paperless_doc_id",
                }:
                    raise Problem(400, "unsupported fuel record field")
                data = fuel_values(one)
            else:
                if set(one) - {
                    "item_id",
                    "item_name",
                    "date",
                    "odometer_km",
                    "cost_eur",
                    "notes",
                    "external_id",
                    "needs_review",
                    "paperless_doc_id",
                }:
                    raise Problem(400, "unsupported service record field")
                enriched = dict(one)
                if enriched.get("item_id") and not enriched.get("item_name"):
                    item = conn.execute(
                        "SELECT name FROM maintenance_items WHERE id=?",
                        (enriched["item_id"],),
                    ).fetchone()
                    if not item:
                        raise Problem(
                            400, "item_id does not identify a maintenance item"
                        )
                    enriched["item_name"] = item[0]
                if enriched.get("item_name") and not enriched.get("item_id"):
                    item = conn.execute(
                        "SELECT id FROM maintenance_items WHERE name=?",
                        (enriched["item_name"],),
                    ).fetchone()
                    if item:
                        enriched["item_id"] = item[0]
                data = service_values(enriched)
            row = insert_idempotent(conn, table, data)
            out.append(row)
            if row.get("odometer_km") is not None:
                raise_odometer(conn, row["odometer_km"])
        return {"records": out, "count": len(out)} if bulk else out[0]

    def telemetry_route(self, conn, route):
        if route == "/telemetry/csv":
            if self.command != "POST":
                raise Problem(405, "method not allowed")
            length = min(int(self.headers.get("Content-Length", "0")), 5_000_001)
            if length > 5_000_000:
                raise Problem(413, "CSV upload exceeds 5 MB")
            try:
                snapshots = telemetry.parse_csv(self.rfile.read(length))
            except (UnicodeDecodeError, csv.Error, ValueError) as exc:
                raise Problem(400, str(exc) or "invalid telemetry CSV")
            out = []
            for snapshot in snapshots:
                snapshot.setdefault("source", "csv")
                try:
                    data = telemetry_values(snapshot)
                except Problem as exc:
                    raise Problem(400, f"invalid telemetry CSV row: {exc.message}")
                saved = insert_idempotent(conn, "telemetry", data)
                out.append(saved)
                raise_odometer(conn, saved.get("odometer_km"))
            return {"records": out, "count": len(out)}, 201
        if self.command == "GET":
            return self.list_rows(
                conn, "telemetry", "timestamp DESC,id DESC", 1000
            ), 200
        if self.command == "POST":
            obj = self.body()
            if not isinstance(obj, dict):
                raise Problem(400, "snapshot must be an object")
            normalized = telemetry.parse_json_snapshot(obj)
            normalized["source"] = obj.get("source", "api")
            if "external_id" in obj:
                normalized["external_id"] = obj["external_id"]
            data = telemetry_values(normalized)
            data["raw_json"] = json.dumps(obj)
            row = insert_idempotent(conn, "telemetry", data)
            raise_odometer(conn, row.get("odometer_km"))
            return row, 201
        raise Problem(405, "method not allowed")

    def settings(self, conn):
        if self.command == "GET":
            return self.effective_settings(conn), 200
        if self.command == "PATCH":
            obj = self.body()
            if (
                not isinstance(obj, dict)
                or any(not isinstance(k, str) or len(k) > 100 for k in obj)
                or set(obj) - {"paperless_base_url"}
            ):
                raise Problem(400, "unsupported settings fields")
            if "paperless_base_url" in obj:
                value = obj["paperless_base_url"]
                value = paperless_base(value)
                obj["paperless_base_url"] = value
            for key, value in obj.items():
                conn.execute(
                    "INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)",
                    (key, json.dumps(value)),
                )
            return self.effective_settings(conn), 200
        raise Problem(405, "method not allowed")

    def effective_settings(self, conn):
        values = {
            r[0]: json.loads(r[1])
            for r in conn.execute("SELECT key,value FROM settings")
        }
        values["paperless_base_url"] = (
            values.get("paperless_base_url") or PAPERLESS_BASE_URL
        )
        return values

    def backup(self, conn):
        if self.command == "GET":
            conn.execute("BEGIN")
            data = {
                "version": 1,
                "vehicle": present(
                    conn.execute("SELECT * FROM vehicle WHERE id=1").fetchone()
                ),
                "maintenance_items": [
                    present(r)
                    for r in conn.execute("SELECT * FROM maintenance_items ORDER BY id")
                ],
                "services": [
                    present(r)
                    for r in conn.execute("SELECT * FROM services ORDER BY id")
                ],
                "fuel": [
                    present(r) for r in conn.execute("SELECT * FROM fuel ORDER BY id")
                ],
                "telemetry": [
                    present(r)
                    for r in conn.execute("SELECT * FROM telemetry ORDER BY id")
                ],
                "documents": self.list_rows(conn, "documents", "id", None),
                "settings": {
                    r[0]: json.loads(r[1])
                    for r in conn.execute("SELECT key,value FROM settings")
                },
            }
            if len(json_bytes(data)) > MAX_BACKUP_BYTES:
                raise Problem(413, "backup exceeds configured export limit")
            return data, 200
        if self.command == "POST":
            obj = self.body(MAX_BACKUP_BYTES)
            required = {
                "version",
                "vehicle",
                "maintenance_items",
                "services",
                "fuel",
                "telemetry",
                "settings",
            }
            if (
                not isinstance(obj, dict)
                or not required <= set(obj) <= required | {"documents"}
                or obj.get("version") != 1
            ):
                raise Problem(400, "invalid or incomplete backup format")
            if not isinstance(obj["vehicle"], dict) or not isinstance(
                obj["settings"], dict
            ):
                raise Problem(400, "backup vehicle and settings must be objects")
            if any(
                not isinstance(obj[k], list)
                for k in ("maintenance_items", "services", "fuel", "telemetry")
            ):
                raise Problem(400, "backup record collections must be arrays")
            if any(not isinstance(k, str) or len(k) > 100 for k in obj["settings"]):
                raise Problem(400, "backup contains invalid settings")
            # Validate the complete backup before any rows are removed.
            vehicle = obj["vehicle"]
            for key in ("odometer_km",):
                integer(vehicle.get(key), key)
            for key in ("gpl_tank_litres", "petrol_tank_litres"):
                as_number(vehicle.get(key), key, minimum=0.1)
            allowed_vehicle = {
                "id",
                "name",
                "model",
                "notes",
                "odometer_km",
                "gpl_tank_litres",
                "petrol_tank_litres",
                "updated_at",
            }
            if (
                set(vehicle) != allowed_vehicle
                or vehicle.get("id") != 1
                or any(
                    not isinstance(vehicle[k], str)
                    for k in ("name", "model", "notes", "updated_at")
                )
            ):
                raise Problem(400, "backup vehicle fields are invalid")
            item_ids = set()
            record_ids = {"services": set(), "fuel": set(), "telemetry": set()}
            for it in obj["maintenance_items"]:
                if not isinstance(it, dict) or not {
                    "id",
                    "name",
                    "category",
                    "interval_km",
                    "interval_months",
                    "notes",
                    "priority",
                    "created_at",
                    "updated_at",
                }.issubset(it):
                    raise Problem(400, "backup contains an incomplete maintenance item")
                if set(it) - {
                    "id",
                    "name",
                    "category",
                    "interval_km",
                    "interval_months",
                    "notes",
                    "priority",
                    "created_at",
                    "updated_at",
                }:
                    raise Problem(400, "backup maintenance item has unknown fields")
                ident = integer(it["id"], "maintenance item id", minimum=1)
                if ident in item_ids:
                    raise Problem(400, "backup has duplicate maintenance item ids")
                item_ids.add(ident)
                if not isinstance(it["name"], str) or not it["name"]:
                    raise Problem(400, "backup maintenance item name is invalid")
                if (
                    not isinstance(it["category"], str)
                    or not isinstance(it["notes"], str)
                    or not isinstance(it["created_at"], str)
                    or not isinstance(it["updated_at"], str)
                ):
                    raise Problem(400, "backup maintenance item fields are invalid")
                for k in ("interval_km", "interval_months"):
                    integer(it[k], k, True, 1)
            for svc in obj["services"]:
                if not isinstance(svc, dict) or set(svc) - {
                    "id",
                    "item_id",
                    "item_name",
                    "date",
                    "odometer_km",
                    "cost_eur",
                    "notes",
                    "external_id",
                    "needs_review",
                    "paperless_doc_id",
                    "created_at",
                    "updated_at",
                }:
                    raise Problem(400, "backup service fields are invalid")
                if not {
                    "id",
                    "item_id",
                    "item_name",
                    "date",
                    "odometer_km",
                    "cost_eur",
                    "notes",
                    "external_id",
                    "needs_review",
                    "paperless_doc_id",
                    "created_at",
                    "updated_at",
                }.issubset(svc):
                    raise Problem(400, "backup service is incomplete")
                record_ids["services"].add(integer(svc["id"], "service id", minimum=1))
                if not isinstance(svc["created_at"], str) or not isinstance(
                    svc["updated_at"], str
                ):
                    raise Problem(400, "backup service timestamps are invalid")
                service_values(svc)
                if svc.get("item_id") is not None and svc["item_id"] not in item_ids:
                    raise Problem(400, "backup service references an unknown item")
            for fuel in obj["fuel"]:
                if not isinstance(fuel, dict) or set(fuel) - {
                    "id",
                    "fuel_type",
                    "date",
                    "odometer_km",
                    "litres",
                    "total_eur",
                    "unit_price_eur",
                    "full_tank",
                    "notes",
                    "external_id",
                    "needs_review",
                    "paperless_doc_id",
                    "created_at",
                    "updated_at",
                }:
                    raise Problem(400, "backup fuel fields are invalid")
                if not {
                    "id",
                    "fuel_type",
                    "date",
                    "odometer_km",
                    "litres",
                    "total_eur",
                    "unit_price_eur",
                    "full_tank",
                    "notes",
                    "external_id",
                    "needs_review",
                    "paperless_doc_id",
                    "created_at",
                    "updated_at",
                }.issubset(fuel):
                    raise Problem(400, "backup fuel is incomplete")
                record_ids["fuel"].add(integer(fuel["id"], "fuel id", minimum=1))
                if not isinstance(fuel["created_at"], str) or not isinstance(
                    fuel["updated_at"], str
                ):
                    raise Problem(400, "backup fuel timestamps are invalid")
                fuel_values(fuel)
            for snapshot in obj["telemetry"]:
                allowed_telemetry = {
                    "id",
                    "timestamp",
                    "odometer_km",
                    "trip_distance_km",
                    "ltft_pct",
                    "stft_pct",
                    "aux_battery_v",
                    "coolant_temp_c",
                    "hv_soc_pct",
                    "hv_temp_c",
                    "hv_soh_pct",
                    "active_dtcs",
                    "pending_dtcs",
                    "source",
                    "external_id",
                    "raw_json",
                    "created_at",
                }
                if (
                    not isinstance(snapshot, dict)
                    or set(snapshot) - allowed_telemetry
                    or not allowed_telemetry.issubset(snapshot)
                ):
                    raise Problem(
                        400, "backup telemetry fields are invalid or incomplete"
                    )
                record_ids["telemetry"].add(
                    integer(snapshot["id"], "telemetry id", minimum=1)
                )
                if not isinstance(snapshot["created_at"], str) or not isinstance(
                    snapshot["raw_json"], dict
                ):
                    raise Problem(400, "backup telemetry fields are invalid")
                telemetry_values(snapshot)
            if any(len(ids) != len(obj[table]) for table, ids in record_ids.items()):
                raise Problem(400, "backup contains duplicate record ids")
            documents = obj.get("documents", [])
            if not isinstance(documents, list):
                raise Problem(400, "backup documents must be an array")
            document_rows = {}
            for entry in documents:
                if not isinstance(entry, dict) or not all(
                    isinstance(entry.get(key), str) for key in ("created_at", "updated_at")
                ):
                    raise Problem(400, "backup document fields are invalid")
                ident = integer(entry.get("id"), "document id", minimum=1)
                if ident in document_rows:
                    raise Problem(400, "backup contains duplicate document ids")
                document_rows[ident] = {
                    **document_values({
                        key: value for key, value in entry.items()
                        if key not in {"id", "created_at", "updated_at"}
                    }),
                    "created_at": entry["created_at"],
                    "updated_at": entry["updated_at"],
                }
            if "paperless_base_url" in obj["settings"]:
                paperless_base(obj["settings"]["paperless_base_url"])
            conn.execute("DELETE FROM telemetry")
            conn.execute("DELETE FROM documents")
            conn.execute("DELETE FROM fuel")
            conn.execute("DELETE FROM services")
            conn.execute("DELETE FROM maintenance_items")
            conn.execute("DELETE FROM settings")
            conn.execute("DELETE FROM vehicle")
            conn.execute(
                "INSERT INTO vehicle(id,name,model,notes,odometer_km,gpl_tank_litres,petrol_tank_litres,updated_at) VALUES(1,?,?,?,?,?,?,?)",
                (
                    vehicle["name"],
                    vehicle["model"],
                    vehicle["notes"],
                    vehicle["odometer_km"],
                    vehicle["gpl_tank_litres"],
                    vehicle["petrol_tank_litres"],
                    vehicle["updated_at"],
                ),
            )
            for it in obj.get("maintenance_items", []):
                conn.execute(
                    "INSERT INTO maintenance_items(id,name,category,interval_km,interval_months,notes,priority,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                    (
                        it["id"],
                        it["name"],
                        it["category"],
                        it["interval_km"],
                        it["interval_months"],
                        it["notes"],
                        it["priority"],
                        it["created_at"],
                        it["updated_at"],
                    ),
                )
            for svc in obj.get("services", []):
                vals = service_values(svc)
                conn.execute(
                    "INSERT INTO services(id,item_id,item_name,date,odometer_km,cost_eur,notes,external_id,needs_review,paperless_doc_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        svc["id"],
                        vals["item_id"],
                        vals["item_name"],
                        vals["date"],
                        vals["odometer_km"],
                        vals["cost_eur"],
                        vals["notes"],
                        vals["external_id"],
                        vals["needs_review"],
                        vals["paperless_doc_id"],
                        svc["created_at"],
                        svc["updated_at"],
                    ),
                )
            for f in obj.get("fuel", []):
                vals = fuel_values(f)
                conn.execute(
                    "INSERT INTO fuel(id,fuel_type,date,odometer_km,litres,total_eur,unit_price_eur,full_tank,notes,external_id,needs_review,paperless_doc_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        f["id"],
                        vals["fuel_type"],
                        vals["date"],
                        vals["odometer_km"],
                        vals["litres"],
                        vals["total_eur"],
                        vals["unit_price_eur"],
                        vals["full_tank"],
                        vals["notes"],
                        vals["external_id"],
                        vals["needs_review"],
                        vals["paperless_doc_id"],
                        f["created_at"],
                        f["updated_at"],
                    ),
                )
            for t in obj.get("telemetry", []):
                vals = telemetry_values(t)
                vals["raw_json"] = json.dumps(t.get("raw_json", {}))
                conn.execute(
                    "INSERT INTO telemetry(id,timestamp,odometer_km,trip_distance_km,ltft_pct,stft_pct,aux_battery_v,coolant_temp_c,hv_soc_pct,hv_temp_c,hv_soh_pct,active_dtcs,pending_dtcs,source,external_id,raw_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        t["id"],
                        vals["timestamp"],
                        vals["odometer_km"],
                        vals["trip_distance_km"],
                        vals["ltft_pct"],
                        vals["stft_pct"],
                        vals["aux_battery_v"],
                        vals["coolant_temp_c"],
                        vals["hv_soc_pct"],
                        vals["hv_temp_c"],
                        vals["hv_soh_pct"],
                        vals["active_dtcs"],
                        vals["pending_dtcs"],
                        vals["source"],
                        vals["external_id"],
                        vals["raw_json"],
                        t["created_at"],
                    ),
                )
            for k, v in (obj.get("settings") or {}).items():
                conn.execute(
                    "INSERT INTO settings(key,value) VALUES(?,?)", (k, json.dumps(v))
                )
            for ident, values in document_rows.items():
                conn.execute(
                    f"INSERT INTO documents(id,{','.join(values)}) VALUES(?,{','.join('?' for _ in values)})",
                    [ident, *values.values()],
                )
            return {"restored": True}, 200
        raise Problem(405, "method not allowed")

    def dashboard(self, data):
        vehicle = data["vehicle"]
        fuel = data["fuel"]
        services = data["services"]
        items = data["maintenance_items"]
        latest = data["telemetry"][0] if data["telemetry"] else None
        detail = analytics.dashboard_analytics(fuel, services, items, vehicle)
        return {
            **detail,
            "odometer_km": vehicle["odometer_km"],
            "latest_telemetry": latest,
            "dtc_alert": bool(
                latest and (latest.get("active_dtcs") or latest.get("pending_dtcs"))
            ),
            "fuel_count": len(fuel),
            "service_count": len(services),
            "maintenance_item_count": len(items),
        }


def load_openapi():
    path = os.environ.get("YARISU_OPENAPI_PATH", str(db.APP_DIR / "openapi.json"))
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        raise Problem(503, "OpenAPI specification is unavailable")


def main():
    db.initialize()
    host = os.environ.get("YARISU_HOST", os.environ.get("HOST", "127.0.0.1"))
    port = int(os.environ.get("YARISU_PORT", os.environ.get("PORT", "8080")))
    ThreadingHTTPServer((host, port), Handler).serve_forever()


if __name__ == "__main__":
    main()
