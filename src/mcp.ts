import { Problem } from "./errors";

export const LEGACY_VERSIONS = ["2025-03-26", "2025-06-18", "2025-11-25"] as const;
export const MODERN_VERSION = "2026-07-28";
export const SUPPORTED_VERSIONS = [...LEGACY_VERSIONS, MODERN_VERSION] as const;
export const SERVER_INFO = { name: "yarisu", version: "1.0.0" };

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
  securitySchemes: Array<{ type: string; scopes: string[] }>;
  _meta: { securitySchemes: Array<{ type: string; scopes: string[] }> };
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    openWorldHint: boolean;
  };
}

function makeTool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): ToolDefinition {
  const securitySchemes = [{ type: "oauth2", scopes: ["openid"] }];
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
    securitySchemes,
    _meta: { securitySchemes },
    annotations: {
      readOnlyHint: name.startsWith("get_") || name.startsWith("list_"),
      destructiveHint: false,
      openWorldHint: false,
    },
  };
}

export const TOOLS: ToolDefinition[] = [
  makeTool("get_vehicle", "Read the vehicle profile and current recorded odometer.", {}),
  makeTool("list_maintenance_items", "List maintenance categories and service intervals.", {}),
  makeTool("list_fuel_records", "Read fuel fill-ups, newest first.", {
    limit: { type: "integer", minimum: 1, maximum: 50 },
  }),
  makeTool("list_service_records", "Read maintenance service records, newest first.", {
    limit: { type: "integer", minimum: 1, maximum: 50 },
  }),
  makeTool(
    "submit_fuel_record",
    "Submit an extracted fuel receipt for human review. The caller must extract the photo locally and send only structured fields; Yarisu does not receive or store the photo. Provide at least two of litres, total_eur and unit_price_eur. Never infer unreadable values; do not call if the receipt is unclear. Set full_tank only when the receipt or user confirms it; otherwise ask the user before calling. Set external_id to a stable source ID to make retries idempotent.",
    {
      fuel_type: { type: "string", enum: ["GPL", "PETROL"] },
      date: { type: "string", format: "date" },
      odometer_km: { type: "integer", minimum: 0 },
      litres: { type: "number", exclusiveMinimum: 0 },
      total_eur: { type: "number", minimum: 0 },
      unit_price_eur: { type: "number", minimum: 0 },
      full_tank: { type: "boolean" },
      notes: { type: "string" },
      external_id: { type: "string", maxLength: 200 },
      paperless_doc_id: { type: "integer", minimum: 1 },
    },
    ["fuel_type", "date", "odometer_km", "full_tank"],
  ),
  makeTool(
    "submit_service_record",
    "Submit an extracted invoice/service entry for human review. The caller should extract the photo locally and send only structured fields; Yarisu does not receive or store the photo. Set external_id to a stable source ID to make retries idempotent.",
    {
      item_id: { type: "integer", minimum: 1 },
      item_name: { type: "string", maxLength: 200 },
      date: { type: "string", format: "date" },
      valid_from: { type: "string", format: "date" },
      valid_until: { type: "string", format: "date" },
      odometer_km: { type: "integer", minimum: 0 },
      cost_eur: { type: "number", minimum: 0 },
      notes: { type: "string" },
      external_id: { type: "string", maxLength: 200 },
      paperless_doc_id: { type: "integer", minimum: 1 },
    },
  ),
  makeTool(
    "record_odometer",
    "Record a user-provided odometer reading. The vehicle's stored odometer only moves forward to the larger reading.",
    { odometer_km: { type: "integer", minimum: 0 } },
    ["odometer_km"],
  ),
];

export type McpBackend = (action: string, args: unknown) => Promise<unknown>;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function rpcError(requestId: unknown, code: number, message: string, data?: unknown) {
  const error: Record<string, unknown> = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: "2.0", id: requestId ?? null, error };
}

function rpcResult(requestId: unknown, result: Record<string, unknown>, modern = false) {
  const body = modern
    ? {
        resultType: "complete",
        ...result,
        _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO },
      }
    : result;
  return { jsonrpc: "2.0", id: requestId ?? null, result: body };
}

function checkLimit(args: Record<string, unknown>) {
  const limit = args.limit === undefined ? 10 : args.limit;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new TypeError("limit must be an integer from 1 to 50");
  }
}

async function callTool(backend: McpBackend, name: unknown, args: unknown): Promise<unknown> {
  if (!isPlainObject(args)) {
    throw new TypeError("arguments must be an object");
  }
  if (name === "get_vehicle") {
    return backend("get_vehicle", {});
  }
  if (name === "list_maintenance_items") {
    return backend("list_items", {});
  }
  if (name === "list_fuel_records") {
    checkLimit(args);
    return backend("list_fuel_records", args);
  }
  if (name === "list_service_records") {
    checkLimit(args);
    return backend("list_service_records", args);
  }
  if (name === "submit_fuel_record") {
    const allowed = new Set(Object.keys(TOOLS[4]!.inputSchema.properties));
    for (const k of Object.keys(args)) {
      if (!allowed.has(k)) throw new TypeError("unsupported fuel record fields");
    }
    const priceKeys = ["litres", "total_eur", "unit_price_eur"].filter((k) => k in args).length;
    if (priceKeys < 2) {
      throw new TypeError(
        "provide at least two of litres, total_eur and unit_price_eur; do not infer unreadable values",
      );
    }
    return backend("submit_fuel", { ...args, needs_review: true });
  }
  if (name === "submit_service_record") {
    const allowed = new Set(Object.keys(TOOLS[5]!.inputSchema.properties));
    for (const k of Object.keys(args)) {
      if (!allowed.has(k)) throw new TypeError("unsupported service record fields");
    }
    if (!args.item_id && !args.item_name) {
      throw new TypeError("provide item_id or item_name");
    }
    return backend("submit_services", [{ ...args, needs_review: true }]);
  }
  if (name === "record_odometer") {
    for (const k of Object.keys(args)) {
      if (k !== "odometer_km") throw new TypeError("unsupported odometer fields");
    }
    if (!("odometer_km" in args)) {
      throw new TypeError("odometer_km is required");
    }
    return backend("record_odometer", args);
  }
  throw new RangeError("unknown tool");
}

export async function handleMcpRequest(
  request: unknown,
  backend: McpBackend,
): Promise<[number, Record<string, unknown> | null]> {
  if (!isPlainObject(request)) {
    return [400, rpcError(null, -32600, "Invalid Request")];
  }
  const requestId = request.id;
  const isNotification = !("id" in request);
  if (request.jsonrpc !== "2.0" || typeof request.method !== "string") {
    return [400, rpcError(requestId, -32600, "Invalid Request")];
  }
  const method = request.method;
  const params = request.params === undefined ? {} : request.params;
  if (!isPlainObject(params)) {
    return [200, rpcError(requestId, -32602, "Invalid params")];
  }

  if (method === "server/discover") {
    if (!isNotification) {
      return [
        200,
        rpcResult(
          requestId,
          {
            supportedVersions: [...SUPPORTED_VERSIONS],
            capabilities: { tools: { listChanged: false } },
            instructions:
              "Use read tools for vehicle context. Photo extraction stays in the connected AI app; submit only structured fields. Record writes are marked for review.",
          },
          true,
        ),
      ];
    }
    return [202, null];
  }

  if (method === "initialize") {
    const version = params.protocolVersion;
    if (typeof version !== "string" || !(LEGACY_VERSIONS as readonly string[]).includes(version)) {
      return [
        200,
        rpcError(requestId, -32602, "unsupported protocol version", {
          supported: [...LEGACY_VERSIONS],
        }),
      ];
    }
    return [
      200,
      rpcResult(requestId, {
        protocolVersion: version,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions:
          "Photos are processed by the connected AI app; send Yarisu only the extracted structured fields.",
      }),
    ];
  }

  if (method === "notifications/initialized") {
    return [202, null];
  }

  const meta = isPlainObject(params._meta)
    ? params._meta
    : isPlainObject(request._meta)
      ? request._meta
      : {};
  const modernVersion = meta["io.modelcontextprotocol/protocolVersion"];
  const modern = modernVersion === MODERN_VERSION;
  if (modern && !("io.modelcontextprotocol/clientCapabilities" in meta)) {
    return [400, rpcError(requestId, -32602, "Missing required MCP client capabilities")];
  }
  if (modernVersion !== undefined && modernVersion !== null) {
    if (modernVersion !== MODERN_VERSION) {
      return [
        400,
        rpcError(requestId, -32022, "Unsupported protocol version", {
          supported: [...SUPPORTED_VERSIONS],
          requested: modernVersion,
        }),
      ];
    }
  }

  if (method === "ping") {
    return isNotification ? [202, null] : [200, rpcResult(requestId, {}, modern)];
  }
  if (method === "tools/list") {
    return [200, rpcResult(requestId, { tools: TOOLS }, modern)];
  }
  if (method === "tools/call") {
    let result: Record<string, unknown>;
    try {
      const output = await callTool(backend, params.name, params.arguments ?? {});
      result = {
        content: [{ type: "text", text: JSON.stringify(output) }],
        isError: false,
      };
    } catch (err) {
      if (err instanceof RangeError || err instanceof TypeError) {
        return [200, rpcError(requestId, -32602, err.message)];
      }
      if (err instanceof Problem) {
        result = {
          content: [{ type: "text", text: err.message }],
          isError: true,
        };
      } else {
        throw err;
      }
    }
    return isNotification ? [202, null] : [200, rpcResult(requestId, result, modern)];
  }

  if (method.startsWith("notifications/") || method === "$/cancelRequest") {
    return [202, null];
  }
  if (isNotification) {
    return [202, null];
  }
  return [200, rpcError(requestId, -32601, "Method not found")];
}
