"""Stateless MCP JSON-RPC endpoint helpers for Yarisu.

Call ``handle(request, backend)`` after authenticating the HTTP request. It returns
``(http_status, response_or_none)``; ``None`` means a notification with no body.
``backend(action, arguments)`` delegates domain operations to the authenticated
application and must reuse its validators and transactions.
"""

from __future__ import annotations

import json
from typing import Any

LEGACY_VERSIONS = ("2025-03-26", "2025-06-18", "2025-11-25")
MODERN_VERSION = "2026-07-28"
SUPPORTED_VERSIONS = (*LEGACY_VERSIONS, MODERN_VERSION)
SERVER_INFO = {"name": "yarisu", "version": "1.0.0"}


def _tool(name: str, description: str, properties: dict, required=()):
    return {
        "name": name,
        "description": description,
        "inputSchema": {
            "type": "object",
            "properties": properties,
            "required": list(required),
            "additionalProperties": False,
        },
    }


TOOLS = [
    _tool("get_vehicle", "Read the vehicle profile and current recorded odometer.", {}),
    _tool(
        "list_maintenance_items",
        "List maintenance categories and service intervals.",
        {},
    ),
    _tool(
        "list_fuel_records",
        "Read fuel fill-ups, newest first.",
        {"limit": {"type": "integer", "minimum": 1, "maximum": 50}},
    ),
    _tool(
        "list_service_records",
        "Read maintenance service records, newest first.",
        {"limit": {"type": "integer", "minimum": 1, "maximum": 50}},
    ),
    _tool(
        "submit_fuel_record",
        "Submit an extracted fuel receipt for human review. The caller must extract the photo locally and send only structured fields; Yarisu does not receive or store the photo. Provide at least two of litres, total_eur and unit_price_eur. Never infer unreadable values; do not call if the receipt is unclear. Set full_tank only when the receipt or user confirms it; otherwise ask the user before calling. Set external_id to a stable source ID to make retries idempotent.",
        {
            "fuel_type": {"type": "string", "enum": ["GPL", "PETROL"]},
            "date": {"type": "string", "format": "date"},
            "odometer_km": {"type": "integer", "minimum": 0},
            "litres": {"type": "number", "exclusiveMinimum": 0},
            "total_eur": {"type": "number", "minimum": 0},
            "unit_price_eur": {"type": "number", "minimum": 0},
            "full_tank": {"type": "boolean"},
            "notes": {"type": "string"},
            "external_id": {"type": "string", "maxLength": 200},
            "paperless_doc_id": {"type": "integer", "minimum": 1},
        },
        ("fuel_type", "date", "odometer_km", "full_tank"),
    ),
    _tool(
        "submit_service_record",
        "Submit an extracted invoice/service entry for human review. The caller should extract the photo locally and send only structured fields; Yarisu does not receive or store the photo. Set external_id to a stable source ID to make retries idempotent.",
        {
            "item_id": {"type": "integer", "minimum": 1},
            "item_name": {"type": "string", "maxLength": 200},
            "date": {"type": "string", "format": "date"},
            "odometer_km": {"type": "integer", "minimum": 0},
            "cost_eur": {"type": "number", "minimum": 0},
            "notes": {"type": "string"},
            "external_id": {"type": "string", "maxLength": 200},
            "paperless_doc_id": {"type": "integer", "minimum": 1},
        },
    ),
    _tool(
        "record_odometer",
        "Record a user-provided odometer reading. The vehicle's stored odometer only moves forward to the larger reading.",
        {
            "odometer_km": {"type": "integer", "minimum": 0},
        },
        ("odometer_km",),
    ),
]

# OpenAI-connected apps use this metadata to describe the user-authorized OAuth
# connection. Keep the conventional field and MCP's extension metadata aligned.
for _definition in TOOLS:
    _definition["securitySchemes"] = [{"type": "oauth2", "scopes": ["openid"]}]
    _definition["_meta"] = {"securitySchemes": _definition["securitySchemes"]}
    _read_only = _definition["name"].startswith(("get_", "list_"))
    _definition["annotations"] = {
        "readOnlyHint": _read_only,
        "destructiveHint": False,
        "openWorldHint": False,
    }


def _rpc_error(request_id, code, message, data=None):
    error = {"code": code, "message": message}
    if data is not None:
        error["data"] = data
    return {"jsonrpc": "2.0", "id": request_id, "error": error}


def _result(request_id, result, modern=False):
    if modern:
        result = {"resultType": "complete", **result}
        result["_meta"] = {"io.modelcontextprotocol/serverInfo": SERVER_INFO}
    return {"jsonrpc": "2.0", "id": request_id, "result": result}


def _text_result(value):
    return {
        "content": [{"type": "text", "text": json.dumps(value, ensure_ascii=False)}],
        "isError": False,
    }


def _call_tool(backend, name, args):
    if not isinstance(args, dict):
        raise ValueError("arguments must be an object")
    if name == "get_vehicle":
        return backend("get_vehicle", {})
    if name == "list_maintenance_items":
        return backend("list_items", {})
    if name == "list_fuel_records":
        _check_limit(args)
        return backend("list_fuel_records", args)
    if name == "list_service_records":
        _check_limit(args)
        return backend("list_service_records", args)
    if name == "submit_fuel_record":
        allowed = set(TOOLS[4]["inputSchema"]["properties"])
        if set(args) - allowed:
            raise ValueError("unsupported fuel record fields")
        if sum(key in args for key in ("litres", "total_eur", "unit_price_eur")) < 2:
            raise ValueError(
                "provide at least two of litres, total_eur and unit_price_eur; do not infer unreadable values"
            )
        payload = dict(args)
        payload["needs_review"] = True
        return backend("submit_fuel", payload)
    if name == "submit_service_record":
        allowed = set(TOOLS[5]["inputSchema"]["properties"])
        if set(args) - allowed:
            raise ValueError("unsupported service record fields")
        if not (args.get("item_id") or args.get("item_name")):
            raise ValueError("provide item_id or item_name")
        payload = dict(args)
        payload["needs_review"] = True
        return backend("submit_services", [payload])
    if name == "record_odometer":
        if set(args) - {"odometer_km"}:
            raise ValueError("unsupported odometer fields")
        if "odometer_km" not in args:
            raise ValueError("odometer_km is required")
        return backend("record_odometer", args)
    raise LookupError("unknown tool")


def _check_limit(args):
    limit = args.get("limit", 10)
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 50:
        raise ValueError("limit must be an integer from 1 to 50")


def _initialize(params):
    if not isinstance(params, dict):
        return None, "initialize params must be an object"
    version = params.get("protocolVersion")
    if version not in LEGACY_VERSIONS:
        return None, "unsupported protocol version"
    return {
        "protocolVersion": version,
        "capabilities": {"tools": {}},
        "serverInfo": SERVER_INFO,
        "instructions": "Photos are processed by the connected AI app; send Yarisu only the extracted structured fields.",
    }, None


def handle(request: Any, backend):
    """Handle one stateless Streamable HTTP JSON-RPC POST payload.

    Returns ``(status, JSON body)``. Batch requests are rejected as required by
    supported MCP revisions. Transport headers/session policy stay in server.py.
    """
    if not isinstance(request, dict):
        return 400, _rpc_error(None, -32600, "Invalid Request")
    request_id = request.get("id")
    is_notification = "id" not in request
    if request.get("jsonrpc") != "2.0" or not isinstance(request.get("method"), str):
        return 400, _rpc_error(request_id, -32600, "Invalid Request")
    method = request["method"]
    params = request.get("params", {})
    if not isinstance(params, dict):
        return 200, _rpc_error(request_id, -32602, "Invalid params")

    # Current protocol (2026-07-28) is stateless and carries protocol identity in
    # _meta on every request. Legacy revisions negotiate with initialize.
    if method == "server/discover":
        if not is_notification:
            return 200, _result(
                request_id,
                {
                    "supportedVersions": list(SUPPORTED_VERSIONS),
                    "capabilities": {"tools": {"listChanged": False}},
                    "instructions": "Use read tools for vehicle context. Photo extraction stays in the connected AI app; submit only structured fields. Record writes are marked for review.",
                },
                modern=True,
            )
        return 202, None
    if method == "initialize":
        result, error = _initialize(params)
        if error:
            return 200, _rpc_error(
                request_id, -32602, error, {"supported": list(LEGACY_VERSIONS)}
            )
        return 200, _result(request_id, result)
    if method == "notifications/initialized":
        return 202, None

    meta = params.get("_meta", request.get("_meta", {}))
    modern_version = (
        meta.get("io.modelcontextprotocol/protocolVersion")
        if isinstance(meta, dict)
        else None
    )
    modern = modern_version == MODERN_VERSION
    if modern and "io.modelcontextprotocol/clientCapabilities" not in meta:
        return 400, _rpc_error(
            request_id, -32602, "Missing required MCP client capabilities"
        )
    if modern_version is not None:
        if modern_version != MODERN_VERSION:
            return 400, _rpc_error(
                request_id,
                -32022,
                "Unsupported protocol version",
                {"supported": list(SUPPORTED_VERSIONS), "requested": modern_version},
            )
    elif method not in ("ping",) and not is_notification:
        # Legacy versions are statelessly accepted after initialize; the caller
        # owns session behavior and may choose not to issue session IDs.
        pass

    if method == "ping":
        return (
            (202, None)
            if is_notification
            else (200, _result(request_id, {}, modern=modern))
        )
    if method == "tools/list":
        return 200, _result(request_id, {"tools": TOOLS}, modern=modern)
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments", {})
        try:
            output = _call_tool(backend, name, args)
            result = _text_result(output)
        except LookupError as exc:
            return 200, _rpc_error(request_id, -32602, str(exc))
        except (ValueError, TypeError) as exc:
            return 200, _rpc_error(request_id, -32602, str(exc))
        except Exception as exc:
            # Surface application validation as a tool error. Preserve unknown
            # failures as generic errors, without returning internals to the model.
            if hasattr(exc, "message"):
                result = {
                    "content": [
                        {
                            "type": "text",
                            "text": str(getattr(exc, "message", "invalid record")),
                        }
                    ],
                    "isError": True,
                }
            else:
                raise
        return (
            (202, None)
            if is_notification
            else (200, _result(request_id, result, modern=modern))
        )
    if method.startswith("notifications/") or method == "$/cancelRequest":
        return 202, None
    if is_notification:
        return 202, None
    return 200, _rpc_error(request_id, -32601, "Method not found")
