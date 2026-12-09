/* Yarisu browser UI. All writes are same-origin requests so Authentik owns browser auth. */
(() => {
  "use strict";

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];

  const VALID_VIEWS = ["dashboard", "fuel", "maintenance", "documents", "telemetry", "settings"];

  const state = {
    data: null,
    view: "dashboard",
    maintTab: "items",
    fuelWindow: "90d",
    fuelTypeFilter: "ALL",
    fuelQuery: "",
    itemCategory: "ALL",
    itemStatus: "ALL",
    itemQuery: "",
    historyItemId: "",
    historyReviewOnly: false,
    historyQuery: "",
    docScope: "ALL",
    docKind: "",
    docReviewOnly: false,
    docDeadlinesOnly: false,
    docQuery: "",
    telemetryMetric: "aux_battery_v",
  };

  const ICONS = {
    plus: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    gauge: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 14l4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>',
    alert: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
    euro: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.2 7a6 7 0 1 0 0 10"/><path d="M5 10h9"/><path d="M5 14h8"/></svg>',
    fuel: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v14"/><path d="M2 20h15"/><path d="M15 10h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0v-6.5L19.5 8"/></svg>',
    activity: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>',
    edit: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    info: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    ext: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
    download: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    upload: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
  };

  const chartConfigs = new Map();
  if (!customElements.get("yarisu-chart")) {
    customElements.define(
      "yarisu-chart",
      class extends HTMLElement {
        mount(config) {
          const canvas = this.querySelector("canvas");
          if (canvas && window.Chart) {
            this.chart = new window.Chart(canvas, config);
          }
        }
        disconnectedCallback() {
          this.chart?.destroy();
        }
      },
    );
  }

  const escapeHtml = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );

  const num = (v) =>
    v === null || v === undefined || v === ""
      ? null
      : Number.isFinite(Number(v))
        ? Number(v)
        : null;

  const isPresent = (v) => num(v) !== null;

  const fmt = (v, digits = 0) =>
    num(v) === null
      ? "—"
      : Number(v).toLocaleString(undefined, {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        });

  const euro = (v, d = 2) => (num(v) === null ? "—" : `€${fmt(v, d)}`);

  const fmtTank = (v, fallback) => {
    const n = num(v ?? fallback);
    return n === null ? "—" : fmt(n, Number.isInteger(n) ? 0 : 1);
  };

  const todayISO = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  const localDatetimeInput = (d = new Date()) => {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const dateFmt = (v) => {
    if (!v) return "—";
    const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v + "T00:00:00" : v);
    return Number.isNaN(+d)
      ? String(v)
      : d.toLocaleDateString(undefined, {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
  };

  const dateTimeFmt = (v) => {
    if (!v) return "—";
    const d = new Date(v);
    if (Number.isNaN(+d)) return String(v);
    return d.toLocaleString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const data = () => state.data || {};
  const arr = (key) => (Array.isArray(data()[key]) ? data()[key] : []);
  const vehicle = () => data().vehicle || {};
  const dashboard = () => data().dashboard || {};
  const items = () => arr("maintenance_items").length ? arr("maintenance_items") : arr("items");
  const maintenance = () =>
    dashboard().maintenance ||
    items().map((i) => ({ ...i, status: "unknown", progress_pct: null }));
  const itemRecord = (id) => items().find((i) => String(i.id) === String(id));
  const statusItem = (id) =>
    maintenance().find((i) => String(i.id) === String(id)) || itemRecord(id) || {};
  const services = () => arr("services");
  const fuels = () => (arr("fuel").length ? arr("fuel") : arr("fuel_logs"));
  const telemetry = () => arr("telemetry");
  const documents = () => arr("documents");
  const itemName = (id) => itemRecord(id)?.name || "Service";

  const toast = (message, error = false) => {
    const t = document.createElement("div");
    t.className = "toast" + (error ? " error" : "");
    t.textContent = message;
    $("#toast-root").append(t);
    setTimeout(() => t.remove(), 3600);
  };

  async function request(path, opts = {}) {
    const r = await fetch(path, {
      ...opts,
      headers: {
        ...(!(opts.body instanceof FormData) && typeof opts.body !== "string"
          ? { "Content-Type": "application/json" }
          : typeof opts.body === "string" && !opts.headers?.["Content-Type"]
            ? { "Content-Type": "application/json" }
            : {}),
        ...(opts.headers || {}),
      },
    });
    if (r.status === 401) {
      const next = `${location.pathname}${location.search}${location.hash}`;
      location.assign(`/auth/oidc/login?${new URLSearchParams({ next })}`);
      throw new Error("Session expired, redirecting to sign in…");
    }
    if (!r.ok) {
      let msg = `Request failed (${r.status})`;
      try {
        const j = await r.json();
        msg = j.detail || j.error || j.message || msg;
      } catch {}
      throw new Error(msg);
    }
    if (r.status === 204) return null;
    const ct = r.headers.get("content-type") || "";
    return ct.includes("json") ? r.json() : r.text();
  }

  async function load(silent = false) {
    if (!silent) {
      $("#app-content").innerHTML =
        '<div class="loading"><span class="spinner"></span>Loading your garage…</div>';
    }
    try {
      state.data = await request("/ui/data");
      render();
    } catch (e) {
      $("#app-content").innerHTML =
        `<div class="card section-card"><div class="eyebrow">Connection issue</div><h2 style="margin:0 0 8px">Couldn’t load your garage</h2><p class="helper" style="margin-bottom:14px">${escapeHtml(e.message)}. Check the connection and try again.</p><button type="button" class="btn btn-primary" id="retry">↻ Try again</button></div>`;
      $("#retry")?.addEventListener("click", () => load());
    }
  }

  function parseHash(rawHash) {
    const raw = (rawHash || "").replace(/^#/, "");
    if (!raw) return { view: "dashboard" };
    if (raw === "garage") return { view: "maintenance", maintTab: "items" };
    if (raw === "maintenance/history") return { view: "maintenance", maintTab: "history" };
    if (VALID_VIEWS.includes(raw)) return { view: raw };
    return { view: "dashboard" };
  }

  function setView(view, opts = {}) {
    const normalized = view === "garage" ? "maintenance" : VALID_VIEWS.includes(view) ? view : "dashboard";
    state.view = normalized;
    if (normalized === "maintenance" && opts.maintTab) {
      state.maintTab = opts.maintTab;
    }
    const targetHash =
      normalized === "maintenance" && state.maintTab === "history"
        ? "maintenance/history"
        : normalized;
    if (location.hash.slice(1) !== targetHash) {
      location.hash = targetHash;
    }
    render();
    window.scrollTo(0, 0);
  }

  function paperlessUrl(id) {
    const base = data().settings?.paperless_base_url || "";
    return base ? `${base.replace(/\/$/, "")}/documents/${encodeURIComponent(id)}/details` : "";
  }

  function paperlessLink(id, variant = "icon", label = "") {
    if (!id) return "";
    const url = paperlessUrl(id);
    if (url) {
      if (variant === "button") {
        return `<a class="btn btn-sm" href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label || `Paperless #${id}`)} ${ICONS.ext}</a>`;
      }
      if (variant === "text") {
        return `<a class="link-button" href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(label || `Invoice #${id}`)} ${ICONS.ext}</a>`;
      }
      return `<a class="table-action" title="Open Paperless document #${escapeHtml(id)}" aria-label="Open Paperless document #${escapeHtml(id)}" href="${escapeHtml(url)}" target="_blank" rel="noopener">${ICONS.ext}</a>`;
    }
    return `<span class="paperless-muted" title="Set Paperless base URL in Vehicle & settings to open links">Doc #${escapeHtml(id)}</span>`;
  }

  function header(eyebrow, title, desc, buttons = "") {
    return `<div class="page-heading"><div><div class="eyebrow">${escapeHtml(eyebrow)}</div><h1>${escapeHtml(title)}</h1>${desc ? `<p>${escapeHtml(desc)}</p>` : ""}</div>${buttons ? `<div class="actions">${buttons}</div>` : ""}</div>`;
  }

  function btn(label, action, cls = "btn", icon = "", extra = "") {
    return `<button type="button" class="${cls}" data-action="${escapeHtml(action)}" ${extra}>${icon}${escapeHtml(label)}</button>`;
  }

  function metric(label, valueHtml, meta, iconHtml, color = "green", metaClass = "", attrs = "") {
    const tag = attrs ? "button" : "div";
    const typeAttr = attrs ? 'type="button"' : "";
    const cls = attrs ? "card metric-card clickable" : "card metric-card";
    return `<${tag} ${typeAttr} class="${cls}" ${attrs}><div class="metric-top"><span class="metric-label">${escapeHtml(label)}</span><span class="metric-icon ${color}" aria-hidden="true">${iconHtml}</span></div><div class="metric-value">${valueHtml}</div><div class="metric-meta ${metaClass}">${escapeHtml(meta)}</div></${tag}>`;
  }

  function statusFor(i) {
    const from = i.status || i.due_status || i.urgency;
    if (from) {
      const s = String(from).toLowerCase();
      if (s.includes("over")) return { status: "overdue", pct: num(i.progress_pct ?? i.percent_due) ?? 100 };
      if (s.includes("soon") || s.includes("due")) return { status: "soon", pct: num(i.progress_pct ?? i.percent_due) ?? 85 };
      if (s === "ok" || s.includes("good")) return { status: "ok", pct: num(i.progress_pct ?? i.percent_due) ?? 0 };
      return { status: "unknown", pct: 0 };
    }
    const p = num(i.progress_pct ?? i.percent_due ?? i.due_pct);
    if (p === null) return { status: "unknown", pct: 0 };
    return { status: p >= 100 ? "overdue" : p >= 80 ? "soon" : "ok", pct: p };
  }

  function statusCounts() {
    const ss = maintenance().map(statusFor);
    return {
      overdue: ss.filter((x) => x.status === "overdue").length,
      soon: ss.filter((x) => x.status === "soon").length,
      ok: ss.filter((x) => x.status === "ok").length,
      unknown: ss.filter((x) => x.status === "unknown").length,
    };
  }

  function priorityRank(item) {
    const p = num(item?.priority);
    return p === null ? 100 : p;
  }

  function priorityBadge(item) {
    const p = priorityRank(item);
    if (p <= 20) return '<span class="status-pill pill-neutral" style="font-size:10px;padding:1px 6px;font-weight:700">CRITICAL</span>';
    if (p <= 60) return '<span class="status-pill pill-neutral" style="font-size:10px;padding:1px 6px">HIGH</span>';
    return "";
  }

  function visualTone(item, s) {
    const p = priorityRank(item);
    if (s.status === "overdue") {
      if (p <= 20) return { fill: "over", text: "overdue", pill: "pill-red", label: "OVERDUE" };
      if (p <= 60) return { fill: "warn", text: "soon", pill: "pill-amber", label: "OVERDUE" };
      return { fill: "unknown", text: "unknown", pill: "pill-neutral", label: "DUE" };
    }
    if (s.status === "soon") {
      if (p <= 60) return { fill: "warn", text: "soon", pill: "pill-amber", label: "SOON" };
      return { fill: "unknown", text: "unknown", pill: "pill-neutral", label: "SOON" };
    }
    if (s.status === "ok") return { fill: "", text: "ok", pill: "pill-green", label: "OK" };
    return { fill: "unknown", text: "unknown", pill: "pill-neutral", label: "UNKNOWN" };
  }

  function estCostText(item) {
    const c = num(item?.estimated_cost_eur);
    if (c === null) return "";
    return c === 0 ? "€0" : `~${euro(c)}`;
  }

  function sortedMaintenance(list = maintenance()) {
    const rank = { overdue: 0, soon: 1, unknown: 2, ok: 3 };
    return [...list].sort((a, b) => {
      const sa = statusFor(a);
      const sb = statusFor(b);
      if (rank[sa.status] !== rank[sb.status]) return rank[sa.status] - rank[sb.status];
      const prioDiff = priorityRank(a) - priorityRank(b);
      if (prioDiff !== 0) return prioDiff;
      const pa = sa.status === "unknown" ? -1 : sa.pct;
      const pb = sb.status === "unknown" ? -1 : sb.pct;
      if (pb !== pa) return pb - pa;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
  }

  function dueText(i, s) {
    let km = num(i.remaining_km ?? i.km_remaining);
    let days = num(i.remaining_days ?? i.days_remaining);
    const ageKm = num(i.age_km);
    const ageMonths = num(i.age_months);
    const kmInterval = num(i.interval_km);
    const monthInterval = num(i.interval_months);
    if (km === null && ageKm !== null && kmInterval !== null) km = kmInterval - ageKm;
    if (days === null && ageMonths !== null && monthInterval !== null) days = (monthInterval - ageMonths) * 30.44;
    if (s.status === "unknown") return "History unknown";
    const kmPct = num(i.dimensions_pct?.km);
    const monthPct = num(i.dimensions_pct?.months);
    const useKm = km !== null && (monthPct === null || (kmPct ?? 0) >= monthPct);
    if (s.status === "overdue") {
      return useKm
        ? `${fmt(Math.abs(km))} km overdue`
        : days !== null
          ? `${fmt(Math.abs(days))} days overdue`
          : "Overdue";
    }
    if (useKm) return `${fmt(Math.max(0, km))} km left`;
    if (days !== null) return `${fmt(Math.max(0, days))} days left`;
    return s.status === "soon" ? "Due soon" : "On track";
  }

  function validityText(s) {
    if (!s) return "";
    if (s.valid_from && s.valid_until) return `${dateFmt(s.valid_from)} – ${dateFmt(s.valid_until)}`;
    if (s.valid_until) return `Until ${dateFmt(s.valid_until)}`;
    if (s.valid_from) return `From ${dateFmt(s.valid_from)}`;
    return "";
  }

  function progress(i, s) {
    const width = s.status === "unknown" ? 0 : Math.max(4, Math.min(100, s.pct));
    const fillCls = visualTone(i, s).fill;
    const rightText =
      i.age_km != null
        ? `${fmt(i.age_km)} km ago`
        : i.due_date || i.last_service?.valid_until
          ? `Due ${dateFmt(i.due_date || i.last_service.valid_until)}`
          : i.last_service?.date
            ? dateFmt(i.last_service.date)
            : "";
    return `<div><div class="progress-track"><div class="progress-fill ${fillCls}" style="width:${width}%"></div></div><div class="progress-caption"><span>${s.status === "unknown" ? "No baseline" : `${fmt(s.pct)}% interval`}</span><span>${escapeHtml(rightText)}</span></div></div>`;
  }

  /* Telemetry field helpers (DB uses aux_battery_v, hv_soc_pct, hv_temp_c, hv_soh_pct) */
  const tel12v = (t) => num(t?.aux_battery_v ?? t?.aux_battery_voltage_v ?? t?.battery_voltage_v ?? t?.voltage);
  const telCoolant = (t) => num(t?.coolant_temp_c ?? t?.engine_coolant_temp_c);
  const telLtft = (t) => num(t?.ltft_pct ?? t?.ltft);
  const telStft = (t) => num(t?.stft_pct ?? t?.stft);
  const telHvSoc = (t) => num(t?.hv_soc_pct ?? t?.hv_battery_soc_pct);
  const telHvTemp = (t) => num(t?.hv_temp_c ?? t?.hv_battery_temp_c);
  const telHvSoh = (t) => num(t?.hv_soh_pct ?? t?.hv_battery_soh_pct);

  function latestTelemetry() {
    return dashboard().latest_telemetry || dashboard().telemetry_latest || telemetry()[0] || null;
  }

  function dtcs(t) {
    const codes = [...(t?.active_dtcs || []), ...(t?.pending_dtcs || [])];
    return codes.map((x) => (typeof x === "string" ? x : x.code || x.id || JSON.stringify(x)));
  }

  function batteryHealthBadge(v) {
    if (v === null) return "";
    if (v < 12.1) return '<span class="badge-danger">Low</span>';
    if (v < 12.4) return '<span class="needs-review">Watch</span>';
    return "";
  }

  function ltftHealthBadge(v) {
    if (v === null) return "";
    if (Math.abs(v) > 10) return '<span class="needs-review">Trim high</span>';
    return "";
  }

  function snapshot(expanded = false) {
    const t = latestTelemetry();
    if (!t) {
      return `<div class="card section-card"><div class="section-title"><div><h2>Latest OBD snapshot</h2><p>Live picture from your last upload</p></div><span class="metric-icon blue" aria-hidden="true">${ICONS.activity}</span></div><div class="empty-state" style="padding:18px">No telemetry uploaded yet. Log a quick 12V check, add an OBD snapshot, or import a CSV.<div class="actions" style="justify-content:center;margin-top:12px">${btn("Log 12V check", "telemetry-12v", "btn btn-sm btn-primary", ICONS.plus)}${btn("Add OBD snapshot", "telemetry-add", "btn btn-sm", ICONS.plus)}</div></div></div>`;
    }
    const v12 = tel12v(t);
    const cool = telCoolant(t);
    const ltft = telLtft(t);
    const stft = telStft(t);
    const soc = telHvSoc(t);
    const hvt = telHvTemp(t);
    const soh = telHvSoh(t);
    const codes = dtcs(t);

    const cells = [
      ["12V BATTERY", v12 === null ? "—" : `${fmt(v12, 2)} V ${batteryHealthBadge(v12)}`],
      ["COOLANT", cool === null ? "—" : `${fmt(cool, 1)} °C`],
      ["LTFT", ltft === null ? "—" : `${fmt(ltft, 1)}% ${ltftHealthBadge(ltft)}`],
      ["HV SOC", soc === null ? "—" : `${fmt(soc, 0)}%`],
    ];
    if (expanded) {
      cells.push(
        ["STFT", stft === null ? "—" : `${fmt(stft, 1)}%`],
        ["HV TEMP", hvt === null ? "—" : `${fmt(hvt, 1)} °C`],
        ["HV SOH", soh === null ? "—" : `${fmt(soh, 0)}%`],
        ["DTCS", codes.length ? codes.map((c) => `<span class="badge-danger">${escapeHtml(c)}</span>`).join(" ") : '<span class="status-pill pill-green">None</span>'],
      );
    }

    return `<div class="card section-card">
      <div class="section-title">
        <div><h2>Latest OBD snapshot</h2><p>${escapeHtml(dateTimeFmt(t.timestamp || t.date))} · ${escapeHtml(t.source || "OBD upload")}</p></div>
        ${expanded ? "" : `<div class="actions"><button type="button" class="btn btn-sm" data-action="telemetry-12v">${ICONS.plus} 12V check</button><button type="button" class="link-button" data-view="telemetry">Telemetry log ↗</button></div>`}
      </div>
      <div class="snapshot-grid">${cells.map(([l, val]) => `<div class="snapshot-stat"><small>${l}</small><b>${val}</b></div>`).join("")}</div>
      <div class="snapshot-time">
        <span>${isPresent(t.odometer_km) ? `${fmt(t.odometer_km)} km odometer` : "Odometer not included"}${isPresent(t.trip_distance_km) ? ` · ${fmt(t.trip_distance_km, 1)} km trip` : ""}</span>
        ${!expanded && codes.length ? `<span class="badge-danger">${escapeHtml(codes.join(", "))}</span>` : ""}
      </div>
    </div>`;
  }

  /* Document Deadlines & Alerts */
  const dateOrdinal = (day) => Date.parse(day + "T00:00:00Z") / 86400000;
  function deadlineStatus(doc, deadline) {
    if (doc.vehicle_scope !== "tracked" || doc.needs_review || !deadline.tracked) return "";
    const now = new Date();
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
    const days = deadline.date ? dateOrdinal(deadline.date) - today : Infinity;
    const km = deadline.odometer_km == null ? Infinity : deadline.odometer_km - (vehicle().odometer_km ?? 0);
    if (days < 0 || km < 0) return "Overdue";
    if (days === 0 || km === 0) return "Due now";
    return days <= 30 || km <= 1000 ? "Due soon" : "Scheduled";
  }

  function deadlineTarget(deadline) {
    return [
      deadline.date && dateFmt(deadline.date),
      deadline.odometer_km != null && `${fmt(deadline.odometer_km)} km`,
    ]
      .filter(Boolean)
      .join(" or ");
  }

  function urgentDeadlines() {
    const order = ["Overdue", "Due now", "Due soon"];
    return documents()
      .flatMap((doc) =>
        (doc.deadlines || []).map((deadline) => ({
          doc,
          deadline,
          status: deadlineStatus(doc, deadline),
        })),
      )
      .filter(({ status }) => order.includes(status))
      .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  }

  function renderDashboardBanners() {
    const banners = [];
    const t = latestTelemetry();
    const codes = dtcs(t);
    if (codes.length) {
      banners.push(`<div class="alert-banner danger">
        <div class="alert-banner-main">
          <span class="alert-banner-icon" aria-hidden="true">!</span>
          <div class="alert-banner-text">
            <b>Diagnostic trouble codes detected</b>
            <span>${escapeHtml(codes.join(" · "))}${t?.pending_dtcs?.length ? " (includes pending)" : ""}</span>
          </div>
        </div>
        <div class="alert-banner-actions">
          <button type="button" class="btn btn-sm btn-danger" data-view="telemetry">Review snapshot ↗</button>
        </div>
      </div>`);
    }

    const fuelReview = fuels().filter((x) => x.needs_review).length;
    const svcReview = services().filter((x) => x.needs_review).length;
    const docReview = documents().filter((x) => x.needs_review).length;
    const totalReview = fuelReview + svcReview + docReview;
    if (totalReview > 0) {
      const parts = [];
      if (fuelReview) parts.push(`${fuelReview} fill-up${fuelReview > 1 ? "s" : ""}`);
      if (svcReview) parts.push(`${svcReview} service${svcReview > 1 ? "s" : ""}`);
      if (docReview) parts.push(`${docReview} document${docReview > 1 ? "s" : ""}`);
      banners.push(`<div class="alert-banner warning">
        <div class="alert-banner-main">
          <span class="alert-banner-icon" aria-hidden="true">?</span>
          <div class="alert-banner-text">
            <b>${totalReview} imported record${totalReview > 1 ? "s" : ""} waiting for review</b>
            <span>${escapeHtml(parts.join(" · "))} — confirm or edit details so totals stay accurate.</span>
          </div>
        </div>
        <div class="alert-banner-actions">
          ${fuelReview ? '<button type="button" class="btn btn-sm" data-action="jump-fuel-review">Review fuel</button>' : ""}
          ${svcReview ? '<button type="button" class="btn btn-sm" data-action="jump-service-review">Review services</button>' : ""}
          ${docReview ? '<button type="button" class="btn btn-sm" data-action="jump-doc-review">Review docs</button>' : ""}
        </div>
      </div>`);
    }

    const reminders = urgentDeadlines();
    if (reminders.length) {
      const hasOverdue = reminders.some((r) => r.status === "Overdue" || r.status === "Due now");
      banners.push(`<div class="alert-banner ${hasOverdue ? "danger" : "warning"}">
        <div class="alert-banner-main">
          <span class="alert-banner-icon" aria-hidden="true">⏰</span>
          <div class="alert-banner-text">
            <b>Document deadline${reminders.length > 1 ? "s" : ""} coming up</b>
            <ul class="deadline-list">${reminders.slice(0, 4).map(({ doc, deadline, status }) => `<li><strong>${escapeHtml(status)}</strong> · ${escapeHtml(deadline.label)} (${escapeHtml(doc.title)}) — ${escapeHtml(deadlineTarget(deadline))}</li>`).join("")}</ul>
          </div>
        </div>
        <div class="alert-banner-actions">
          <button type="button" class="btn btn-sm" data-action="jump-doc-deadlines">View in Documents ↗</button>
        </div>
      </div>`);
    }

    return banners.length ? `<div class="banner-stack">${banners.join("")}</div>` : "";
  }

  /* Charts */
  const dayMs = 86400000;
  const chartMonth = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
  const chartDay = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
  const periodLabel = (period) => chartMonth.format(new Date(period + "-01T00:00:00Z"));

  function chartBounds() {
    if (state.fuelWindow === "all") return {};
    const max = Date.parse((dashboard().as_of_date || todayISO()) + "T00:00:00Z") / dayMs;
    return { min: max - (state.fuelWindow === "30d" ? 30 : 90), max };
  }

  function chartColor(token) {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  }

  function chartMarkup(id, label, config, columns, rows) {
    chartConfigs.set(id, config);
    const headers = columns.map((column) => `<th scope="col">${escapeHtml(column)}</th>`).join("");
    const cells = rows
      .map(([date, ...values]) => `<tr><th scope="row">${escapeHtml(date)}</th>${values.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`)
      .join("");
    return `<yarisu-chart id="${id}"><canvas role="img" aria-label="${escapeHtml(label)}"></canvas></yarisu-chart>
      <details class="chart-data"><summary>View chart data</summary>
      <div class="table-wrap"><table class="data-table"><thead><tr>${headers}</tr></thead><tbody>${cells}</tbody></table></div></details>`;
  }

  function chartOptions(scales, plugins) {
    return {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      color: chartColor("--muted"),
      scales,
      plugins,
    };
  }

  function costData(windowKey = state.fuelWindow) {
    const costs = dashboard().blended_cost || {};
    const key = windowKey === "all" ? "all_time" : windowKey;
    return costs[key] || {};
  }

  function costValue(windowKey = state.fuelWindow) {
    return num(costData(windowKey).eur_per_100km);
  }

  function windowLabel(windowKey = state.fuelWindow) {
    return windowKey === "30d" ? "last 30 days" : windowKey === "90d" ? "last 90 days" : "all time";
  }

  function spendChart() {
    const key = state.fuelWindow === "all" ? "all_time" : state.fuelWindow;
    const series = dashboard().series?.monthly_spend_by_window?.[key] || [];
    if (!series.length) {
      return '<div class="empty-state" style="padding:24px 12px">No spending recorded in this period.</div>';
    }
    const bounds = chartBounds();
    const recorded = new Map(series.map((row) => [row.period, row]));
    const periods = [];
    const end = new Date(bounds.max == null ? series.at(-1).period + "-01T00:00:00Z" : bounds.max * dayMs);
    const start = new Date(bounds.min == null ? series[0].period + "-01T00:00:00Z" : bounds.min * dayMs);
    start.setUTCDate(1);
    for (const month = new Date(start); month <= end; month.setUTCMonth(month.getUTCMonth() + 1)) {
      periods.push(month.toISOString().slice(0, 7));
    }
    const months = periods.map(periodLabel);
    const fuel = periods.map((period) => recorded.get(period)?.fuel_eur ?? 0);
    const maint = periods.map((period) => recorded.get(period)?.maintenance_eur ?? 0);
    return chartMarkup(
      "monthly-spend-chart",
      "Monthly fuel and maintenance spending in euros",
      {
        type: "bar",
        data: {
          labels: months,
          datasets: [
            {
              label: "Fuel",
              data: fuel,
              backgroundColor: chartColor("--chart-fuel"),
              borderRadius: 4,
            },
            {
              label: "Maintenance",
              data: maint,
              backgroundColor: chartColor("--chart-maintenance"),
              borderRadius: 4,
            },
          ],
        },
        options: chartOptions(
          {
            x: { grid: { display: false }, ticks: { maxRotation: 0 } },
            y: {
              beginAtZero: true,
              grid: { color: chartColor("--chart-grid") },
              ticks: { callback: (value) => euro(value, Number.isInteger(value) ? 0 : 2) },
            },
          },
          {
            legend: { position: "bottom", labels: { boxWidth: 11, boxHeight: 11 } },
            tooltip: {
              mode: "index",
              intersect: false,
              callbacks: { label: ({ dataset, parsed }) => `${dataset.label}: ${euro(parsed.y)}` },
            },
          },
        ),
      },
      ["Month", "Fuel", "Maintenance"],
      months.map((month, i) => [month, euro(fuel[i]), euro(maint[i])]),
    );
  }

  function spendSummary() {
    const series = dashboard().series || {};
    const monthKey = (dashboard().as_of_date || todayISO()).slice(0, 7);
    const month = (series.monthly_spend || []).find((x) => x.period === monthKey) || {
      fuel_eur: 0,
      maintenance_eur: 0,
    };
    const year = (series.yearly_spend || []).find((x) => x.period === monthKey.slice(0, 4)) || {
      fuel_eur: 0,
      maintenance_eur: 0,
    };
    const cell = (label, row) => {
      const f = num(row.fuel_eur) || 0;
      const m = num(row.maintenance_eur) || 0;
      return `<div class="spend-cell"><small>${label}</small><b>${euro(f + m)}</b><span>Fuel ${euro(f)} · Service ${euro(m)}</span></div>`;
    };
    return `<div class="spend-summary">${cell("THIS MONTH", month)}${cell("THIS YEAR", year)}</div>`;
  }

  /* Page 1: Overview */
  function renderDashboard() {
    const v = vehicle();
    const c = statusCounts();
    const d = dashboard();
    const odo = v.odometer_km ?? d.odometer_km;
    const costInfo = costData(state.fuelWindow);
    const cost = num(costInfo.eur_per_100km);
    const lastGpl = d.consumption?.gpl?.latest;
    const sorted = sortedMaintenance();
    const focusItem = sorted.find((i) => {
      const st = statusFor(i).status;
      return st === "overdue" || st === "soon";
    });

    const buttons =
      btn("Log fill-up", "fuel-add", "btn btn-primary", ICONS.plus) +
      btn("Log service", "service-select", "btn", ICONS.plus) +
      btn("Update odometer", "odometer-edit", "btn hide-mobile", ICONS.gauge);

    const critOverdue = sorted.filter((i) => statusFor(i).status === "overdue" && priorityRank(i) <= 20).length;
    const otherDue = c.overdue - critOverdue + c.soon;
    const maintSub = critOverdue
      ? `${critOverdue} critical · ${otherDue} other due · ${c.ok} ok`
      : `${c.overdue} due · ${c.soon} soon · ${c.ok} ok`;
    const maintIconCls = critOverdue ? "red" : c.overdue || c.soon ? "amber" : "green";
    const kpis = `<div class="grid metric-grid">
      ${metric("ODOMETER", `${fmt(odo)} <span class="metric-unit">km</span>`, "Click to update reading", ICONS.gauge, "blue", "", 'data-action="odometer-edit"')}
      ${metric("MAINTENANCE", String(critOverdue || c.overdue + c.soon), maintSub, ICONS.alert, maintIconCls, critOverdue ? "alert" : "", 'data-view="maintenance"')}
      ${metric("FUEL COST / 100 KM", cost === null ? "—" : euro(cost), costInfo.distance_km ? `${fmt(costInfo.distance_km)} km · ${windowLabel()}` : `Blended · ${windowLabel()}`, ICONS.euro, "green", "", 'data-view="fuel"')}
      ${metric("LATEST GPL RUN", lastGpl ? `${fmt(lastGpl.l_per_100km, 1)} <span class="metric-unit">L/100 km</span>` : "—", lastGpl ? `${fmt(lastGpl.km_per_litre, 1)} km/L · ${dateFmt(lastGpl.end_date)}` : "Add full-tank fill-ups", ICONS.fuel, "amber", "", 'data-view="fuel"')}
    </div>`;

    const maintRows = sorted
      .slice(0, 7)
      .map((i) => {
        const s = statusFor(i);
        const tone = visualTone(i, s);
        return `<div class="maint-row">
          <div>
            <button type="button" class="maint-name-btn" data-action="item-details" data-id="${escapeHtml(i.id)}">${escapeHtml(i.name)}</button>
            <div class="maint-category" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">${escapeHtml(i.category || "MAINTENANCE")} ${priorityBadge(i)}${estCostText(i) ? `<span>· ${escapeHtml(estCostText(i))}</span>` : ""}</div>
          </div>
          ${progress(i, s)}
          <div class="due-status ${tone.text}">${escapeHtml(dueText(i, s))}</div>
          <button type="button" class="row-action" data-action="service" data-id="${escapeHtml(i.id)}">+ Log</button>
        </div>`;
      })
      .join("");

    let focusCard;
    if (focusItem) {
      const fs = statusFor(focusItem);
      const km = num(focusItem.last_service_odometer_km);
      const kmDate = focusItem.last_service_odometer_date;
      const lastDate = focusItem.last_service?.date;
      const note = (focusItem.notes || "").replace(/\s*Last done at [^.]+\.?/i, "").trim();
      const parts = [
        `${focusItem.name}: ${dueText(focusItem, fs).toLowerCase()}.`,
        km !== null ? `Last recorded at ${fmt(km)} km${kmDate ? ` (${dateFmt(kmDate)})` : ""}.` : "",
        lastDate && lastDate !== kmDate ? `Latest dated service: ${dateFmt(lastDate)}.` : "",
        note,
      ].filter(Boolean);
      focusCard = `<div class="card section-card alert-card ${fs.status === "overdue" && priorityRank(focusItem) <= 20 ? "critical" : ""}">
        <p class="alert-title">${fs.status === "overdue" ? "Current maintenance focus" : "Coming up next"}</p>
        <p class="alert-text">${escapeHtml(parts.join(" "))}</p>
        <button type="button" class="link-button" data-action="service" data-id="${escapeHtml(focusItem.id)}">Log ${escapeHtml(focusItem.name)} →</button>
      </div>`;
    } else {
      focusCard = `<div class="card section-card alert-card calm">
        <p class="alert-title">All tracked maintenance on schedule</p>
        <p class="alert-text">${c.unknown ? `${c.unknown} item${c.unknown > 1 ? "s" : ""} still have unknown service history. Log past or upcoming services to start tracking their intervals.` : "Every tracked maintenance interval is within schedule."}</p>
        <button type="button" class="link-button" data-action="service-select">Log a service →</button>
      </div>`;
    }

    const oil = maintenance().find((i) => /oil/i.test(i.name || ""));
    const oilAge = num(oil?.age_km);

    return `${header("VEHICLE OVERVIEW", "Overview", "A clear picture of your Yaris, from the next service to every litre.", buttons)}
      ${renderDashboardBanners()}
      ${kpis}
      <div class="grid overview-grid">
        <div class="card section-card">
          <div class="section-title">
            <div><h2>Maintenance priorities</h2><p>Next items ranked by urgency</p></div>
            <div class="status-pills">
              <span class="status-pill pill-red">${c.overdue} overdue</span>
              <span class="status-pill pill-amber">${c.soon} soon</span>
              <span class="status-pill pill-green">${c.ok} ok</span>
              ${c.unknown ? `<span class="status-pill pill-neutral">${c.unknown} unknown</span>` : ""}
            </div>
          </div>
          <div class="maintenance-list">${maintRows || '<div class="empty-state">No maintenance items yet.</div>'}</div>
          <div class="card-footer-link"><button type="button" class="link-button" data-view="maintenance">All ${items().length} maintenance items ↗</button></div>
        </div>

        <div class="right-column">
          <div class="card section-card fuel-summary">
            <div class="section-title">
              <div><h2>Running cost &amp; spend</h2><p>Monthly fuel and maintenance spend</p></div>
              <div class="cost-switch" role="group" aria-label="Time window">
                <button type="button" data-window="30d" aria-pressed="${state.fuelWindow === "30d"}" class="${state.fuelWindow === "30d" ? "active" : ""}">30D</button>
                <button type="button" data-window="90d" aria-pressed="${state.fuelWindow === "90d"}" class="${state.fuelWindow === "90d" ? "active" : ""}">90D</button>
                <button type="button" data-window="all" aria-pressed="${state.fuelWindow === "all"}" class="${state.fuelWindow === "all" ? "active" : ""}">ALL</button>
              </div>
            </div>
            <div class="cost-main">
              <div><span class="cost-value">${cost === null ? "—" : euro(cost)}</span><span class="cost-unit">/ 100 km</span></div>
              <span class="cost-window">${windowLabel()}</span>
            </div>
            ${spendChart()}
            ${spendSummary()}
            <div class="chart-links"><button type="button" class="link-button" data-view="fuel">Fuel &amp; efficiency details ↗</button></div>
          </div>
          ${focusCard}
        </div>
      </div>

      <div class="grid bottom-grid">
        <div class="card section-card">
          <div class="section-title">
            <div><h2>Vehicle at a glance</h2><p>${escapeHtml(v.name || "2021 Toyota Yaris Hybrid")}${v.model ? ` · ${escapeHtml(v.model)}` : ""}</p></div>
            <button type="button" class="link-button" data-view="settings">Edit vehicle ↗</button>
          </div>
          <div class="snapshot-grid">
            <div class="snapshot-stat"><small>ENGINE</small><b>1.5L M15A-FXE</b></div>
            <div class="snapshot-stat"><small>GPL TANK</small><b>${fmtTank(v.gpl_tank_litres, 38.4)} L</b></div>
            <div class="snapshot-stat"><small>PETROL TANK</small><b>${fmtTank(v.petrol_tank_litres, 36)} L</b></div>
            <div class="snapshot-stat"><small>OIL SERVICE AGE</small><b>${oilAge === null ? "Unknown" : `${fmt(oilAge)} km`}</b></div>
          </div>
        </div>
        ${snapshot(false)}
      </div>`;
  }

  /* Page 2: Fuel & Costs */
  function fuelCutoffISO() {
    if (state.fuelWindow === "all") return null;
    const base = new Date((dashboard().as_of_date || todayISO()) + "T00:00:00Z");
    base.setUTCDate(base.getUTCDate() - (state.fuelWindow === "30d" ? 30 : 90));
    return base.toISOString().slice(0, 10);
  }

  function fuelWindowStats() {
    const cutoff = fuelCutoffISO();
    const asOf = dashboard().as_of_date || todayISO();
    const dupIds = new Set(dashboard().duplicate_fuel_ids || []);
    let gplEur = 0;
    let gplL = 0;
    let petrolEur = 0;
    let petrolL = 0;
    for (const row of fuels()) {
      if (dupIds.has(row.id)) continue;
      if (!row.date || row.date > asOf) continue;
      if (cutoff && row.date < cutoff) continue;
      const isPetrol = /petrol|benzina/i.test(String(row.fuel_type || row.fuel || ""));
      const tot = num(row.total_eur) || 0;
      const lit = num(row.litres) || 0;
      if (isPetrol) {
        petrolEur += tot;
        petrolL += lit;
      } else {
        gplEur += tot;
        gplL += lit;
      }
    }
    return { gplEur, gplL, petrolEur, petrolL, totalEur: gplEur + petrolEur };
  }

  function fuelFiltered() {
    const q = state.fuelQuery.trim().toLowerCase();
    return [...fuels()]
      .filter((x) => {
        const isPetrol = /petrol|benzina/i.test(String(x.fuel_type || x.fuel || ""));
        if (state.fuelTypeFilter === "GPL" && isPetrol) return false;
        if (state.fuelTypeFilter === "PETROL" && !isPetrol) return false;
        if (state.fuelTypeFilter === "REVIEW" && !x.needs_review) return false;
        if (!q) return true;
        const hay = `${x.date || ""} ${x.fuel_type || x.fuel || ""} ${x.odometer_km ?? ""} ${x.notes || ""} ${x.paperless_doc_id || ""} ${x.external_id || ""}`.toLowerCase();
        return hay.includes(q);
      })
      .sort(
        (a, b) =>
          String(b.date || "").localeCompare(String(a.date || "")) ||
          (num(b.odometer_km) ?? -1) - (num(a.odometer_km) ?? -1) ||
          (num(b.id) ?? 0) - (num(a.id) ?? 0),
      );
  }

  function fuelRow(x, interval, duplicate) {
    const type = String(x.fuel_type || x.fuel || "GPL");
    const isPetrol = /petrol|benzina/i.test(type);
    const efficiency = interval
      ? `<div>${fmt(interval.l_per_100km, 1)} L/100 km</div><div class="cell-sub">${fmt(interval.km_per_litre, 1)} km/L · ${fmt(interval.distance_km)} km</div>`
      : "—";
    return `<tr>
      <td class="cell-date">${dateFmt(x.date)}</td>
      <td class="cell-fuel">
        <span class="fuel-type"><i class="fuel-dot ${isPetrol ? "petrol" : ""}"></i>${escapeHtml(type.toUpperCase())}</span>
        ${duplicate ? ' <span class="needs-review" title="Duplicate receipt excluded from analytics totals">Duplicate</span>' : x.needs_review ? ' <span class="needs-review">Review</span>' : ""}
      </td>
      <td class="cell-odo" data-label="Odometer">${fmt(x.odometer_km)} km</td>
      <td class="cell-qty" data-label="Quantity">${fmt(x.litres, 2)} L${x.full_tank ? ' <span class="status-pill pill-neutral">FULL</span>' : ' <span class="cell-sub" style="display:inline">partial</span>'}</td>
      <td class="cell-total">${euro(x.total_eur)}</td>
      <td class="cell-unit" data-label="Price">${euro(x.unit_price_eur, 3)}/L</td>
      <td class="cell-eff" data-label="Efficiency">${efficiency}</td>
      <td class="cell-actions">
        <div class="table-actions">
          ${x.needs_review ? `<button type="button" class="table-action approve" data-action="approve-fuel" data-id="${escapeHtml(x.id)}" title="Confirm entry" aria-label="Confirm entry">${ICONS.check}</button>` : ""}
          ${x.paperless_doc_id ? paperlessLink(x.paperless_doc_id, "icon") : ""}
          <button type="button" class="table-action" data-action="edit-fuel" data-id="${escapeHtml(x.id)}" title="Edit" aria-label="Edit fill-up">${ICONS.edit}</button>
          <button type="button" class="table-action danger" data-action="delete-fuel" data-id="${escapeHtml(x.id)}" title="Delete" aria-label="Delete fill-up">${ICONS.trash}</button>
        </div>
      </td>
    </tr>`;
  }

  function fuelTableBodyMarkup() {
    const list = fuelFiltered();
    const d = dashboard();
    const intervals = new Map(
      Object.values(d.consumption || {}).flatMap(({ intervals: runs }) =>
        (runs || []).map((run) => [run.end_record_id, run]),
      ),
    );
    const duplicates = new Set(d.duplicate_fuel_ids || []);
    return list.length
      ? list.map((row) => fuelRow(row, intervals.get(row.id), duplicates.has(row.id))).join("")
      : '<tr class="empty-row"><td colspan="8"><div class="empty-state">No fill-ups match this filter.</div></td></tr>';
  }

  function trendChart(id, title, rows = [], valueKey, dateKey, unit, gapDays, colorToken) {
    const bounds = chartBounds();
    const points = rows
      .map((row) => ({
        x: Date.parse(row[dateKey] + "T00:00:00Z") / dayMs,
        y: num(row[valueKey]),
        row,
      }))
      .filter(({ x }) => Number.isFinite(x) && x >= (bounds.min ?? -Infinity) && x <= (bounds.max ?? Infinity));
    const measured = points.filter(({ y }) => y !== null);
    const subtitle = id === "blended-cost-chart" ? `${unit} · rolling 30d` : unit;
    const head = `<div class="chart-panel-head"><h3>${escapeHtml(title)}</h3><span>${escapeHtml(subtitle)}</span></div>`;
    if (!measured.length) {
      return `<div class="chart-panel">${head}<div class="empty-state">No calculated values in this period.</div></div>`;
    }
    const first = measured[0];
    const latest = measured.at(-1);
    const span = (bounds.max ?? latest.x) - (bounds.min ?? first.x);
    const timeline = span > 120 ? chartMonth : chartDay;
    const pointsWithGaps = [];
    for (const point of points) {
      const previous = pointsWithGaps.at(-1);
      if (previous && point.x - previous.x > gapDays) {
        pointsWithGaps.push({ x: (previous.x + point.x) / 2, y: null });
      }
      pointsWithGaps.push({ x: point.x, y: point.y });
    }
    const lineColor = chartColor(colorToken);
    const settings = {
      type: "line",
      data: {
        datasets: [
          {
            label: title,
            data: pointsWithGaps,
            borderColor: lineColor,
            backgroundColor: lineColor + "22",
            fill: true,
            tension: 0.25,
            borderWidth: 2,
            pointRadius: 3.5,
            pointHoverRadius: 5.5,
            clip: 5,
            spanGaps: false,
          },
        ],
      },
      options: chartOptions(
        {
          x: {
            type: "linear",
            ...bounds,
            grid: { display: false },
            ticks: {
              maxTicksLimit: 5,
              maxRotation: 0,
              precision: 0,
              callback: (value) => timeline.format(value * dayMs),
            },
          },
          y: { beginAtZero: true, grid: { color: chartColor("--chart-grid") }, ticks: { maxTicksLimit: 5 } },
        },
        {
          legend: { display: false },
          tooltip: {
            mode: "nearest",
            axis: "x",
            intersect: false,
            callbacks: {
              title: ([item]) => dateFmt(new Date(item.parsed.x * dayMs).toISOString().slice(0, 10)),
              label: ({ parsed }) => {
                if (id === "gpl-consumption-chart" && parsed.y > 0) {
                  return `${fmt(parsed.y, 2)} ${unit} (${fmt(100 / parsed.y, 1)} km/L)`;
                }
                return `${fmt(parsed.y, 2)} ${unit}`;
              },
            },
          },
        },
      ),
    };
    const pointDate = (point) => dateFmt(new Date(point.x * dayMs).toISOString().slice(0, 10));
    const chart = chartMarkup(
      id,
      `${title} in ${unit}`,
      settings,
      ["Date", unit],
      measured.map((point) => [pointDate(point), fmt(point.y, 2)]),
    );
    return `<div class="chart-panel">${head}${chart}<div class="chart-latest">Latest: <b>${fmt(latest.y, 2)} ${escapeHtml(unit)}</b> on ${pointDate(latest)}</div></div>`;
  }

  function renderFuel() {
    const d = dashboard();
    const costInfo = costData(state.fuelWindow);
    const cost = num(costInfo.eur_per_100km);
    const stats = fuelWindowStats();
    const cutoff = fuelCutoffISO();
    const gplIntervals = (d.consumption?.gpl?.intervals || []).filter(
      (run) => !cutoff || (run.end_date && run.end_date >= cutoff),
    );
    const gplDist = gplIntervals.reduce((acc, r) => acc + (num(r.distance_km) || 0), 0);
    const gplLit = gplIntervals.reduce((acc, r) => acc + (num(r.litres) || 0), 0);
    const gplAvg = gplDist > 0 ? (gplLit / gplDist) * 100 : null;
    const gplLatest = gplIntervals.at(-1) || d.consumption?.gpl?.latest;
    const list = fuelFiltered();
    const duplicates = new Set(d.duplicate_fuel_ids || []);
    const reviewCount = fuels().filter((x) => x.needs_review).length;

    const switcher = `<div class="cost-switch" role="group" aria-label="Fuel date window">
      <button type="button" data-window="30d" aria-pressed="${state.fuelWindow === "30d"}" class="${state.fuelWindow === "30d" ? "active" : ""}">30D</button>
      <button type="button" data-window="90d" aria-pressed="${state.fuelWindow === "90d"}" class="${state.fuelWindow === "90d" ? "active" : ""}">90D</button>
      <button type="button" data-window="all" aria-pressed="${state.fuelWindow === "all"}" class="${state.fuelWindow === "all" ? "active" : ""}">ALL</button>
    </div>`;

    const kpis = `<div class="grid fuel-metrics">
      ${metric("BLENDED COST", cost === null ? "—" : euro(cost), costInfo.distance_km ? `${fmt(costInfo.distance_km)} km · ${windowLabel()}` : "Needs 2+ odometer readings", ICONS.euro, "green")}
      ${metric("FUEL SPEND", euro(stats.totalEur), `GPL ${euro(stats.gplEur)} · Petrol ${euro(stats.petrolEur)}`, ICONS.fuel, "blue")}
      ${metric("GPL EFFICIENCY", gplAvg === null ? "—" : `${fmt(gplAvg, 1)} <span class="metric-unit">L/100 km</span>`, gplLatest ? `Latest ${fmt(gplLatest.l_per_100km, 1)} L/100 km (${fmt(gplLatest.km_per_litre, 1)} km/L)` : "Add full-tank GPL fills", ICONS.activity, "amber")}
      ${metric("PETROL USAGE", `${fmt(stats.petrolL, 1)} <span class="metric-unit">L</span>`, `${euro(stats.petrolEur)} · ${windowLabel()}`, ICONS.gauge, "green")}
    </div>`;

    const chips = [
      ["ALL", "All fuels"],
      ["GPL", "GPL"],
      ["PETROL", "Petrol"],
      ...(reviewCount ? [["REVIEW", `Needs review (${reviewCount})`]] : []),
    ]
      .map(
        ([key, label]) =>
          `<button type="button" class="filter-chip ${state.fuelTypeFilter === key ? "active" : ""}" data-fuel-filter="${key}">${escapeHtml(label)}</button>`,
      )
      .join("");

    return `${header("FUEL & SPEND", "Fuel & costs", "Every fill-up in one place, with clear costs and real-world efficiency.", switcher + btn("Add fill-up", "fuel-add", "btn btn-primary", ICONS.plus))}
      ${kpis}
      <div class="card section-card" style="margin-bottom:16px">
        <div class="section-title">
          <div><h2>Efficiency &amp; running cost</h2><p>Compare blended cost and GPL tank efficiency (${windowLabel()})</p></div>
        </div>
        <div class="grid split-grid trend-pair">
          ${trendChart("blended-cost-chart", "Blended cost", d.series?.blended_cost, "eur_per_100km", "date", "€/100 km", 30, "--chart-cost")}
          ${trendChart("gpl-consumption-chart", "GPL consumption", d.series?.gpl_consumption, "l_per_100km", "end_date", "L/100 km", 90, "--chart-fuel")}
        </div>
      </div>
      <div class="card table-card fuel-history">
        <div class="table-toolbar">
          <div>
            <h2 style="margin:0;font-size:15px">Fill-up history</h2>
            <p id="fuel-count-label" class="helper" style="margin:2px 0 0">${list.length} record${list.length === 1 ? "" : "s"} · newest first${duplicates.size ? " · duplicate receipts excluded from totals" : ""}</p>
          </div>
          <div class="actions">
            <div class="filter-row">${chips}</div>
            <input id="fuel-search" class="search-field" type="search" placeholder="Search fill-ups…" value="${escapeHtml(state.fuelQuery)}" aria-label="Search fill-ups">
            <button type="button" class="btn btn-sm" data-action="fuel-export">${ICONS.download} Export CSV</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table responsive-table fuel-table">
            <thead><tr><th>Date</th><th>Fuel</th><th>Odometer</th><th>Quantity</th><th>Total</th><th>Unit price</th><th title="Measured between consecutive full tanks of the same fuel">Consumption</th><th></th></tr></thead>
            <tbody id="fuel-tbody">${fuelTableBodyMarkup()}</tbody>
          </table>
        </div>
      </div>`;
  }

  /* Page 3: Maintenance (Schedule & Items + Service History) */
  function filteredItems() {
    const q = state.itemQuery.trim().toLowerCase();
    return sortedMaintenance().filter((i) => {
      const cat = String(i.category || "OTHER").toUpperCase();
      if (state.itemCategory !== "ALL" && cat !== state.itemCategory) return false;
      if (state.itemStatus !== "ALL" && statusFor(i).status !== state.itemStatus) return false;
      if (!q) return true;
      return `${i.name || ""} ${i.category || ""} ${i.notes || ""}`.toLowerCase().includes(q);
    });
  }

  function lastCompleted(item) {
    const km = num(item.last_service_odometer_km);
    const date = item.last_service?.date;
    const validity = validityText(item.last_service);
    if (km === null) {
      if (!date && !validity) return '<span class="muted">Unknown</span>';
      return `${date ? dateFmt(date) : '<span class="muted">Paid</span>'}${validity ? `<div class="cell-sub">${escapeHtml(validity)}</div>` : ""}`;
    }
    const sameService = date && date === item.last_service_odometer_date;
    return `${fmt(km)} km${date ? `<div class="cell-sub">${sameService ? "" : "Latest dated "}${dateFmt(date)}</div>` : ""}`;
  }

  function itemsTableBodyMarkup() {
    const list = filteredItems();
    if (!list.length) {
      return '<tr class="empty-row"><td colspan="8"><div class="empty-state">No maintenance items match this filter.</div></td></tr>';
    }
    return list
      .map((i) => {
        const s = statusFor(i);
        const tone = visualTone(i, s);
        const intervalTxt =
          [i.interval_km ? `${fmt(i.interval_km)} km` : "", i.interval_months ? `${fmt(i.interval_months)} mo` : ""]
            .filter(Boolean)
            .join(" · ") || "—";
        return `<tr>
          <td class="cell-name">
            <button type="button" class="maint-name-btn" data-action="item-details" data-id="${escapeHtml(i.id)}">${escapeHtml(i.name)}</button>
            ${i.notes ? `<div class="item-note-preview">${escapeHtml(i.notes)}</div>` : ""}
          </td>
          <td class="cell-cat"><div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap"><span class="status-pill pill-neutral">${escapeHtml(i.category || "OTHER")}</span>${priorityBadge(i)}</div></td>
          <td class="cell-interval" data-label="Interval">${escapeHtml(intervalTxt)}</td>
          <td class="cell-est" data-label="Est. cost">${estCostText(i) || '<span class="muted">—</span>'}</td>
          <td class="cell-last" data-label="Last done">${lastCompleted(i)}</td>
          <td class="cell-progress" style="min-width:150px">${progress(i, s)}<div class="due-status ${tone.text}" style="text-align:left;margin-top:3px">${escapeHtml(dueText(i, s))}</div></td>
          <td class="cell-status"><span class="status-pill ${tone.pill}">${tone.label}</span></td>
          <td class="cell-actions">
            <div class="table-actions">
              <button type="button" class="table-action" data-action="item-details" data-id="${escapeHtml(i.id)}" title="Details &amp; history" aria-label="Details and history">${ICONS.info}</button>
              <button type="button" class="table-action" data-action="service" data-id="${escapeHtml(i.id)}" title="Log service" aria-label="Log service">${ICONS.plus}</button>
              <button type="button" class="table-action" data-action="edit-item" data-id="${escapeHtml(i.id)}" title="Edit item" aria-label="Edit item">${ICONS.edit}</button>
              <button type="button" class="table-action danger" data-action="delete-item" data-id="${escapeHtml(i.id)}" title="Delete item" aria-label="Delete item">${ICONS.trash}</button>
            </div>
          </td>
        </tr>`;
      })
      .join("");
  }

  function renderMaintItems() {
    const c = statusCounts();
    const cats = ["ALL", ...new Set(items().map((i) => String(i.category || "OTHER").toUpperCase()))];
    const statusChips = [
      ["ALL", `All (${items().length})`, "pill-neutral"],
      ["overdue", `${c.overdue} overdue`, "pill-red"],
      ["soon", `${c.soon} soon`, "pill-amber"],
      ["ok", `${c.ok} ok`, "pill-green"],
      ["unknown", `${c.unknown} unknown`, "pill-neutral"],
    ];
    const allMaint = maintenance();
    const sumEst = (fn) =>
      allMaint.filter(fn).reduce((acc, i) => acc + (num(i.estimated_cost_eur) || 0), 0);
    const overdueEst = sumEst((i) => statusFor(i).status === "overdue");
    const criticalOverdueEst = sumEst((i) => statusFor(i).status === "overdue" && priorityRank(i) <= 20);
    const soonEst = sumEst((i) => statusFor(i).status === "soon");
    const hasAnyEst = allMaint.some((i) => num(i.estimated_cost_eur) !== null);
    return `${
      hasAnyEst
        ? `<div class="summary-strip">
      <div class="summary-chip"><small>CRITICAL OVERDUE EST.</small><b>~${euro(criticalOverdueEst)}</b></div>
      <div class="summary-chip"><small>ALL OVERDUE EST.</small><b>~${euro(overdueEst)}</b></div>
      <div class="summary-chip"><small>DUE SOON EST.</small><b>~${euro(soonEst)}</b></div>
    </div>`
        : ""
    }<div class="card toolbar-card">
      <div class="filter-row">
        ${statusChips.map(([k, lbl, cls]) => `<button type="button" class="status-pill ${cls} ${state.itemStatus === k ? "active" : ""}" data-item-status="${k}">${escapeHtml(lbl)}</button>`).join("")}
      </div>
      <div class="actions">
        <div class="filter-row">${cats.map((cat) => `<button type="button" class="filter-chip ${state.itemCategory === cat ? "active" : ""}" data-category="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`).join("")}</div>
        <input class="search-field" id="items-search" type="search" placeholder="Find an item…" value="${escapeHtml(state.itemQuery)}" aria-label="Search maintenance items">
      </div>
    </div>
    <div class="card table-card">
      <div class="table-wrap">
        <table class="data-table responsive-table items-table">
          <thead><tr><th>Maintenance item</th><th>Category</th><th>Interval</th><th>Est. cost</th><th>Last completed</th><th>Progress &amp; due</th><th>Status</th><th></th></tr></thead>
          <tbody id="items-tbody">${itemsTableBodyMarkup()}</tbody>
        </table>
      </div>
    </div>`;
  }

  function filteredHistory() {
    const q = state.historyQuery.trim().toLowerCase();
    return [...services()]
      .filter((x) => {
        if (state.historyItemId && String(x.item_id) !== String(state.historyItemId)) return false;
        if (state.historyReviewOnly && !x.needs_review) return false;
        if (!q) return true;
        return `${x.item_name || itemName(x.item_id)} ${x.date || ""} ${x.odometer_km ?? ""} ${x.notes || ""} ${x.paperless_doc_id || ""} ${x.external_id || ""}`
          .toLowerCase()
          .includes(q);
      })
      .sort(
        (a, b) =>
          String(b.date || "").localeCompare(String(a.date || "")) ||
          (num(b.odometer_km) ?? -1) - (num(a.odometer_km) ?? -1) ||
          (num(b.id) ?? 0) - (num(a.id) ?? 0),
      );
  }

  function historyTableBodyMarkup() {
    const list = filteredHistory();
    if (!list.length) {
      return '<tr class="empty-row"><td colspan="7"><div class="empty-state">No service records match this filter.</div></td></tr>';
    }
    return list
      .map((x) => {
        const sourceHtml = x.paperless_doc_id
          ? paperlessLink(x.paperless_doc_id, "text")
          : x.external_id
            ? '<span class="status-pill pill-blue">Imported</span>'
            : '<span class="muted">Manual</span>';
        const validity = validityText(x);
        return `<tr>
          <td class="cell-date">${x.date ? dateFmt(x.date) : '<span class="muted">Date unknown</span>'}${x.needs_review ? ' <span class="needs-review">Review</span>' : ""}${validity ? `<div class="cell-sub">${escapeHtml(validity)}</div>` : ""}</td>
          <td class="cell-service">${escapeHtml(x.item_name || itemName(x.item_id))}</td>
          <td class="cell-odo">${isPresent(x.odometer_km) ? `${fmt(x.odometer_km)} km` : "—"}</td>
          <td class="cell-cost">${euro(x.total_eur ?? x.cost_eur)}</td>
          <td class="cell-notes" style="max-width:300px">${escapeHtml(x.notes || "—")}</td>
          <td class="cell-source">${sourceHtml}</td>
          <td class="cell-actions">
            <div class="table-actions">
              ${x.needs_review ? `<button type="button" class="table-action approve" data-action="approve-service" data-id="${escapeHtml(x.id)}" title="Confirm entry" aria-label="Confirm entry">${ICONS.check}</button>` : ""}
              <button type="button" class="table-action" data-action="edit-service" data-id="${escapeHtml(x.id)}" title="Edit" aria-label="Edit service">${ICONS.edit}</button>
              <button type="button" class="table-action danger" data-action="delete-service" data-id="${escapeHtml(x.id)}" title="Delete" aria-label="Delete service">${ICONS.trash}</button>
            </div>
          </td>
        </tr>`;
      })
      .join("");
  }

  function renderHistory() {
    const all = services();
    const list = filteredHistory();
    const totalSpend = all.reduce((acc, s) => acc + (num(s.total_eur ?? s.cost_eur) || 0), 0);
    const currentYear = (dashboard().as_of_date || todayISO()).slice(0, 4);
    const yearSpend = all
      .filter((s) => String(s.date || "").startsWith(currentYear))
      .reduce((acc, s) => acc + (num(s.total_eur ?? s.cost_eur) || 0), 0);
    const reviewCount = all.filter((s) => s.needs_review).length;

    return `<div class="summary-strip">
        <div class="summary-chip"><small>TOTAL SERVICES</small><b>${all.length}</b></div>
        <div class="summary-chip"><small>THIS YEAR (${escapeHtml(currentYear)})</small><b>${euro(yearSpend)}</b></div>
        <div class="summary-chip"><small>ALL-TIME SERVICE SPEND</small><b>${euro(totalSpend)}</b></div>
        <div class="summary-chip"><small>NEEDS REVIEW</small><b>${reviewCount}</b></div>
      </div>
      <div class="card table-card">
        <div class="table-toolbar">
          <div>
            <h2 style="margin:0;font-size:15px">Service history</h2>
            <p id="history-count-label" class="helper" style="margin:2px 0 0">${list.length} record${list.length === 1 ? "" : "s"} · newest first</p>
          </div>
          <div class="actions">
            <select id="history-item-filter" class="select-small" aria-label="Filter by maintenance item">
              <option value="">All items</option>
              ${items().map((i) => `<option value="${escapeHtml(i.id)}" ${String(state.historyItemId) === String(i.id) ? "selected" : ""}>${escapeHtml(i.name)}</option>`).join("")}
            </select>
            ${reviewCount ? `<button type="button" class="filter-chip ${state.historyReviewOnly ? "active" : ""}" data-history-review>Needs review (${reviewCount})</button>` : ""}
            <input id="history-search" class="search-field" type="search" placeholder="Search history…" value="${escapeHtml(state.historyQuery)}" aria-label="Search service history">
            <button type="button" class="btn btn-sm" data-action="history-export">${ICONS.download} Export CSV</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table responsive-table history-table">
            <thead><tr><th>Date</th><th>Service</th><th>Odometer</th><th>Cost</th><th>Notes</th><th>Source</th><th></th></tr></thead>
            <tbody id="history-tbody">${historyTableBodyMarkup()}</tbody>
          </table>
        </div>
      </div>`;
  }

  function renderMaintenance() {
    const svcReview = services().filter((x) => x.needs_review).length;
    const buttons =
      btn("Log service", "service-select", "btn btn-primary", ICONS.plus) +
      btn("New item", "item-add", "btn", ICONS.plus);
    return `${header("MAINTENANCE JOURNAL", "Maintenance", "Track service intervals, inspect specifications, and review completed work.", buttons)}
      <div class="subnav" role="tablist">
        <button type="button" role="tab" aria-selected="${state.maintTab === "items"}" class="tab ${state.maintTab === "items" ? "active" : ""}" data-maint-tab="items">Schedule &amp; items <span class="tab-count">${items().length}</span></button>
        <button type="button" role="tab" aria-selected="${state.maintTab === "history"}" class="tab ${state.maintTab === "history" ? "active" : ""}" data-maint-tab="history">Service history <span class="tab-count">${services().length}${svcReview ? ` · ${svcReview} review` : ""}</span></button>
      </div>
      ${state.maintTab === "items" ? renderMaintItems() : renderHistory()}`;
  }

  /* Page 4: Documents */
  const documentScopes = [
    ["unverified", "Vehicle unverified"],
    ["tracked", "Tracked Yaris"],
    ["reference", "Reference / other vehicle"],
  ];
  const documentKinds = () => Object.entries(data().document_kinds || {});
  const documentGroups = {
    details: {
      title: "Document details",
      add: "Add detail",
      fields: [
        ["label", "Label", "text", "required maxlength=120"],
        ["value", "Value", "textarea", "required maxlength=4000"],
      ],
    },
    line_items: {
      title: "Line items",
      add: "Add line item",
      fields: [
        ["description", "Description", "text", "required maxlength=500"],
        ["code", "Part or operation code", "text", "maxlength=100"],
        ["quantity", "Quantity", "number", "step=any"],
        ["unit", "Unit", "text", "maxlength=100"],
        ["unit_price", "Unit price", "number", "step=any"],
        ["discount_pct", "Discount (%)", "number", "step=any"],
        ["vat_pct", "VAT (%)", "number", "step=any"],
        ["amount", "Line amount", "number", "step=any"],
      ],
    },
    deadlines: {
      title: "Deadlines",
      add: "Add deadline",
      fields: [
        ["label", "Label", "text", "required maxlength=120"],
        ["date", "Due date", "date"],
        ["odometer_km", "Due odometer (km)", "number", "min=0 step=1"],
        ["tracked", "Track on overview", "checkbox"],
      ],
    },
  };

  function renderDocument(doc) {
    const scope = documentScopes.find(([value]) => value === doc.vehicle_scope)?.[1] || doc.vehicle_scope;
    const scopeCls =
      doc.vehicle_scope === "tracked" ? "pill-green" : doc.vehicle_scope === "reference" ? "pill-blue" : "pill-neutral";
    const kind = data().document_kinds?.[doc.kind] || doc.kind;
    const money = (value) => (value == null ? "" : `${fmt(value, 2)} ${doc.currency || ""}`.trim());
    const facts = [
      ["Issuer", doc.issuer],
      ["Reference", doc.reference],
      ["Issued", doc.date && dateFmt(doc.date)],
      ["Valid from", doc.valid_from && dateFmt(doc.valid_from)],
      ["Valid until", doc.valid_until && dateFmt(doc.valid_until)],
      ["Odometer", doc.odometer_km != null && `${fmt(doc.odometer_km)} km`],
      ["Subtotal", money(doc.subtotal)],
      ["Tax", money(doc.tax)],
      ["Total", money(doc.total)],
      ["Paid", money(doc.paid_amount)],
      ...(doc.details || []).map(({ label, value }) => [label, value]),
    ].filter(([, value]) => value);

    const lineItems = (doc.line_items || []).length
      ? `<h3 class="doc-subhead">Line items</h3>
         <div class="table-wrap"><table class="data-table">
           <thead><tr><th>Description</th><th>Code</th><th>Qty</th><th>Unit price</th><th>Disc.</th><th>VAT</th><th>Amount</th></tr></thead>
           <tbody>${doc.line_items
             .map(
               (row) =>
                 `<tr><td>${escapeHtml(row.description)}</td><td>${escapeHtml(row.code || "—")}</td><td>${row.quantity ?? "—"} ${escapeHtml(row.unit || "")}</td><td>${escapeHtml(money(row.unit_price) || "—")}</td><td>${row.discount_pct == null ? "—" : `${row.discount_pct}%`}</td><td>${row.vat_pct == null ? "—" : `${row.vat_pct}%`}</td><td>${escapeHtml(money(row.amount) || "—")}</td></tr>`,
             )
             .join("")}</tbody>
         </table></div>`
      : "";

    const deadlines = (doc.deadlines || []).length
      ? `<h3 class="doc-subhead">Deadlines</h3>
         <ul class="doc-deadlines">${doc.deadlines
           .map((entry) => {
             const st = deadlineStatus(doc, entry);
             const badgeCls =
               st === "Overdue" || st === "Due now"
                 ? "pill-red"
                 : st === "Due soon"
                   ? "pill-amber"
                   : st === "Scheduled"
                     ? "pill-green"
                     : "pill-neutral";
             const stLabel = st || (entry.tracked ? "Tracking paused" : "Reference");
             return `<li><strong>${escapeHtml(entry.label)}</strong> · ${escapeHtml(deadlineTarget(entry))} <span class="status-pill ${badgeCls}">${escapeHtml(stLabel)}</span></li>`;
           })
           .join("")}</ul>`
      : "";

    const topDeadline = (doc.deadlines || [])
      .map((entry) => deadlineStatus(doc, entry))
      .find((st) => ["Overdue", "Due now", "Due soon"].includes(st));

    const subtitleParts = [
      kind,
      doc.issuer || "",
      doc.date ? dateFmt(doc.date) : "",
      doc.reference ? `Ref ${doc.reference}` : "",
    ].filter(Boolean);

    return `<details class="doc-card">
      <summary class="doc-summary">
        <div class="doc-summary-left">
          <div class="doc-title">${escapeHtml(doc.title)}</div>
          <div class="doc-subtitle">${escapeHtml(subtitleParts.join(" · "))}</div>
        </div>
        <div class="doc-badges">
          <span class="status-pill ${scopeCls}">${escapeHtml(scope)}</span>
          ${topDeadline ? `<span class="status-pill ${topDeadline === "Due soon" ? "pill-amber" : "pill-red"}">${escapeHtml(topDeadline)}</span>` : ""}
          ${doc.needs_review ? '<span class="needs-review">Needs review</span>' : ""}
          ${doc.total != null ? `<span class="doc-amount">${escapeHtml(money(doc.total))}</span>` : ""}
          <span class="doc-chevron" aria-hidden="true">${ICONS.chevron}</span>
        </div>
      </summary>
      <div class="doc-body">
        ${facts.length ? `<dl class="doc-meta-grid">${facts.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>` : ""}
        ${lineItems}
        ${deadlines}
        ${doc.notes ? `<p class="document-notes">${escapeHtml(doc.notes)}</p>` : ""}
        <div class="doc-footer-actions">
          ${doc.needs_review ? `<button type="button" class="btn btn-sm btn-primary" data-action="approve-document" data-id="${doc.id}">${ICONS.check} Mark reviewed</button>` : ""}
          ${doc.paperless_doc_id ? paperlessLink(doc.paperless_doc_id, "button") : ""}
          <button type="button" class="btn btn-sm" data-action="edit-document" data-id="${doc.id}">${ICONS.edit} Edit</button>
          <button type="button" class="btn btn-sm btn-danger" data-action="delete-document" data-id="${doc.id}">${ICONS.trash} Delete</button>
        </div>
      </div>
    </details>`;
  }

  function filteredDocuments() {
    const q = state.docQuery.trim().toLowerCase();
    return [...documents()].filter((doc) => {
      if (state.docScope !== "ALL" && doc.vehicle_scope !== state.docScope) return false;
      if (state.docKind && doc.kind !== state.docKind) return false;
      if (state.docReviewOnly && !doc.needs_review) return false;
      if (state.docDeadlinesOnly && !(doc.deadlines || []).length) return false;
      if (!q) return true;
      const hay = [
        doc.title,
        doc.kind,
        data().document_kinds?.[doc.kind],
        doc.issuer,
        doc.reference,
        doc.notes,
        doc.paperless_doc_id,
        doc.external_id,
        ...(doc.details || []).map((d) => `${d.label} ${d.value}`),
        ...(doc.line_items || []).map((l) => `${l.description} ${l.code}`),
        ...(doc.deadlines || []).map((d) => d.label),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  function documentsListMarkup() {
    const list = filteredDocuments();
    return list.length ? list.map(renderDocument).join("") : "";
  }

  function renderDocuments() {
    const all = documents();
    const listHtml = documentsListMarkup();
    const reviewCount = all.filter((d) => d.needs_review).length;
    const kinds = [["", "All types"], ...documentKinds()];
    const scopeChips = [
      ["ALL", `All (${all.length})`],
      ["tracked", "Tracked Yaris"],
      ["reference", "Reference"],
      ["unverified", "Unverified"],
    ];
    return `${header("PAPERWORK & INVOICES", "Documents", "Registration, insurance, warranties, diagnostics, and Paperless-linked records.", btn("Add document", "document-add", "btn btn-primary", ICONS.plus))}
      <section class="card section-card">
        <div class="document-toolbar">
          <div class="filter-row">
            ${scopeChips.map(([k, lbl]) => `<button type="button" class="filter-chip ${state.docScope === k ? "active" : ""}" data-doc-scope="${k}">${escapeHtml(lbl)}</button>`).join("")}
            <button type="button" class="filter-chip ${state.docDeadlinesOnly ? "active" : ""}" data-doc-deadlines>Has deadlines</button>
            ${reviewCount ? `<button type="button" class="filter-chip ${state.docReviewOnly ? "active" : ""}" data-doc-review>Needs review (${reviewCount})</button>` : ""}
          </div>
          <div class="document-filters">
            <label>Document type
              <select id="document-kind">${kinds.map(([key, label]) => `<option value="${escapeHtml(key)}"${key === state.docKind ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select>
            </label>
            <label>Search
              <input id="document-search" type="search" value="${escapeHtml(state.docQuery)}" placeholder="Title, issuer, reference, line item…">
            </label>
          </div>
        </div>
        <div id="documents-list" class="document-list">${listHtml}</div>
        <p id="document-empty" class="empty-state" ${listHtml ? "hidden" : ""}>${all.length ? "No documents match these filters." : "No vehicle documents yet. Add one or import via Paperless/API."}</p>
      </section>`;
  }

  /* Page 5: Telemetry */
  const TELEMETRY_CHARTS = {
    aux_battery_v: { label: "12V Aux Battery", unit: "V", extract: tel12v, color: "--chart-cost" },
    ltft_pct: { label: "Long-Term Fuel Trim", unit: "%", extract: telLtft, color: "--chart-fuel" },
    coolant_temp_c: { label: "Coolant Temperature", unit: "°C", extract: telCoolant, color: "--chart-maintenance" },
    hv_soc_pct: { label: "HV Battery SoC", unit: "%", extract: telHvSoc, color: "--chart-fuel" },
    hv_temp_c: { label: "HV Battery Temperature", unit: "°C", extract: telHvTemp, color: "--chart-petrol" },
  };

  function renderTelemetryChart(sortedAsc) {
    const cfg = TELEMETRY_CHARTS[state.telemetryMetric] || TELEMETRY_CHARTS.aux_battery_v;
    const pts = sortedAsc
      .map((row) => ({
        ts: row.timestamp || row.date,
        y: cfg.extract(row),
      }))
      .filter((p) => p.ts && p.y !== null);
    if (pts.length < 2) return "";

    const labels = pts.map((p) => dateTimeFmt(p.ts));
    const color = chartColor(cfg.color);
    const markup = chartMarkup(
      "telemetry-trend-chart",
      `${cfg.label} trend in ${cfg.unit}`,
      {
        type: "line",
        data: {
          labels,
          datasets: [
            {
              label: `${cfg.label} (${cfg.unit})`,
              data: pts.map((p) => p.y),
              borderColor: color,
              backgroundColor: color + "20",
              fill: true,
              tension: 0.25,
              borderWidth: 2,
              pointRadius: 3.5,
              pointHoverRadius: 5.5,
            },
          ],
        },
        options: chartOptions(
          {
            x: { grid: { display: false }, ticks: { maxTicksLimit: 6, maxRotation: 0 } },
            y: { grid: { color: chartColor("--chart-grid") }, ticks: { maxTicksLimit: 5 } },
          },
          {
            legend: { display: false },
            tooltip: {
              callbacks: { label: ({ parsed }) => `${fmt(parsed.y, 2)} ${cfg.unit}` },
            },
          },
        ),
      },
      ["Time", `${cfg.label} (${cfg.unit})`],
      pts.map((p) => [dateTimeFmt(p.ts), fmt(p.y, 2)]),
    );

    const tabs = Object.entries(TELEMETRY_CHARTS)
      .map(
        ([k, info]) =>
          `<button type="button" class="filter-chip ${state.telemetryMetric === k ? "active" : ""}" data-tel-metric="${k}">${escapeHtml(info.label)}</button>`,
      )
      .join("");

    return `<div class="card section-card" style="margin-bottom:16px">
      <div class="section-title">
        <div><h2>OBD signal trend</h2><p>${escapeHtml(cfg.label)} (${escapeHtml(cfg.unit)}) over ${pts.length} snapshots</p></div>
        <div class="filter-row">${tabs}</div>
      </div>
      ${markup}
    </div>`;
  }

  function renderTelemetry() {
    const desc = [...telemetry()].sort((a, b) =>
      String(b.recorded_at || b.timestamp || b.date || "").localeCompare(
        String(a.recorded_at || a.timestamp || a.date || ""),
      ),
    );
    const asc = [...desc].reverse();

    const rowsHtml = desc
      .map((x) => {
        const v12 = tel12v(x);
        const cool = telCoolant(x);
        const ltft = telLtft(x);
        const stft = telStft(x);
        const soc = telHvSoc(x);
        const hvt = telHvTemp(x);
        const codes = dtcs(x);
        const trimText =
          ltft === null && stft === null
            ? "—"
            : `${ltft === null ? "—" : `${fmt(ltft, 1)}%`}${stft !== null ? ` / ${fmt(stft, 1)}%` : ""}`;
        const hvText =
          soc === null && hvt === null
            ? "—"
            : `${soc === null ? "—" : `${fmt(soc, 0)}%`}${hvt !== null ? ` · ${fmt(hvt, 1)}°C` : ""}`;
        return `<tr>
          <td class="cell-time">${dateTimeFmt(x.timestamp || x.date)}</td>
          <td class="cell-odo" data-label="Odometer">${isPresent(x.odometer_km) ? `${fmt(x.odometer_km)} km` : "—"}</td>
          <td class="cell-v12" data-label="12V">${v12 === null ? "—" : `${fmt(v12, 2)} V ${batteryHealthBadge(v12)}`}</td>
          <td class="cell-coolant" data-label="Coolant">${cool === null ? "—" : `${fmt(cool, 1)} °C`}</td>
          <td class="cell-trim" data-label="LTFT / STFT">${trimText} ${ltftHealthBadge(ltft)}</td>
          <td class="cell-hv" data-label="HV Battery">${hvText}</td>
          <td class="cell-dtcs" data-label="DTCs">${codes.length ? codes.map((c) => `<span class="badge-danger">${escapeHtml(c)}</span>`).join(" ") : "—"}</td>
          <td class="cell-source" data-label="Source">${escapeHtml(x.source || "OBD")}</td>
          <td class="cell-actions"><div class="table-actions"><button type="button" class="table-action danger" data-action="delete-telemetry" data-id="${escapeHtml(x.id)}" title="Delete snapshot" aria-label="Delete snapshot">${ICONS.trash}</button></div></td>
        </tr>`;
      })
      .join("");

    return `${header("DIAGNOSTICS & OBD2", "Telemetry", "Monitor 12V battery voltage, fuel trims, coolant, hybrid battery, and trouble codes.", btn("Log 12V check", "telemetry-12v", "btn btn-primary", ICONS.plus) + btn("Add OBD snapshot", "telemetry-add", "btn", ICONS.plus))}
      <div class="grid split-grid" style="margin-bottom:16px">
        ${snapshot(true)}
        <div class="card section-card">
          <div class="section-title">
            <div><h2>Import OBD CSV</h2><p>Torque Pro or wide timestamped OBD exports</p></div>
            <span class="metric-icon blue" aria-hidden="true">${ICONS.upload}</span>
          </div>
          <div id="telemetry-dropzone" class="dropzone">
            <p>Drop a CSV file here or select a file from your device. Columns like Device Time, 12V voltage, LTFT, STFT, coolant, and HV battery readings are auto-mapped.</p>
            <label class="btn btn-primary" for="telemetry-csv">${ICONS.upload} Choose CSV file</label>
            <input id="telemetry-csv" type="file" accept=".csv,text/csv" hidden>
            <div id="csv-file-name" class="helper" style="margin-top:10px"></div>
          </div>
        </div>
      </div>
      ${renderTelemetryChart(asc)}
      <div class="card table-card">
        <div class="table-toolbar">
          <div>
            <h2 style="margin:0;font-size:15px">Telemetry history</h2>
            <p class="helper" style="margin:2px 0 0">${desc.length} snapshot${desc.length === 1 ? "" : "s"} · newest first</p>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table responsive-table telemetry-table">
            <thead><tr><th>Time</th><th>Odometer</th><th>12V</th><th>Coolant</th><th>LTFT / STFT</th><th>HV Battery</th><th>DTCs</th><th>Source</th><th></th></tr></thead>
            <tbody>${rowsHtml || '<tr class="empty-row"><td colspan="9"><div class="empty-state">No snapshots yet. Import a CSV or add a reading manually.</div></td></tr>'}</tbody>
          </table>
        </div>
      </div>`;
  }

  /* Page 6: Vehicle & Settings */
  function renderNotesCards(notesText) {
    const lines = String(notesText || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) {
      return '<div class="empty-state" style="padding:18px">No vehicle reference notes saved yet. Edit them in the Vehicle profile form.</div>';
    }
    return `<div class="spec-lines">${lines
      .map((line) => {
        const idx = line.indexOf(":");
        if (idx > 0 && idx < 42) {
          const head = line.slice(0, idx + 1);
          const rest = line.slice(idx + 1).trim();
          return `<div class="spec-line"><b>${escapeHtml(head)}</b> ${escapeHtml(rest)}</div>`;
        }
        return `<div class="spec-line">${escapeHtml(line)}</div>`;
      })
      .join("")}</div>`;
  }

  function renderSettings() {
    const s = data().settings || {};
    const v = vehicle();
    const basePreview = s.paperless_base_url
      ? `Example link: ${s.paperless_base_url.replace(/\/$/, "")}/documents/412/details`
      : "Set this to your Paperless-ngx origin to make invoice badges clickable.";

    return `${header("CONFIGURATION & DATA", "Vehicle & settings", "Manage your Yaris profile, Paperless integration, API reference, and JSON backups.")}
      <div class="settings-layout">
        <div class="card settings-card">
          <h2>Vehicle profile</h2>
          <p>Update vehicle details, tank capacities, odometer, and technical reference notes.</p>
          <form id="vehicle-form">
            <div class="form-grid">
              <div class="field wide"><label for="v-name">Vehicle name</label><input id="v-name" name="name" maxlength="200" value="${escapeHtml(v.name || "")}" required></div>
              <div class="field wide"><label for="v-model">Model / trim</label><input id="v-model" name="model" maxlength="200" value="${escapeHtml(v.model || "")}"></div>
              <div class="field"><label for="v-odo">Odometer (km)</label><input id="v-odo" type="number" min="0" step="1" name="odometer_km" value="${escapeHtml(v.odometer_km ?? 0)}" required></div>
              <div class="field"><label for="v-gpl">GPL usable tank (L)</label><input id="v-gpl" type="number" min="0.1" step="any" name="gpl_tank_litres" value="${escapeHtml(v.gpl_tank_litres ?? 38.4)}" required></div>
              <div class="field"><label for="v-petrol">Petrol tank (L)</label><input id="v-petrol" type="number" min="0.1" step="any" name="petrol_tank_litres" value="${escapeHtml(v.petrol_tank_litres ?? 36)}" required></div>
              <div class="field wide"><label for="v-notes">Vehicle &amp; engine reference notes</label><textarea id="v-notes" name="notes" maxlength="4000" style="min-height:140px">${escapeHtml(v.notes || "")}</textarea></div>
            </div>
            <div class="form-footer"><button type="submit" class="btn btn-primary">Save vehicle</button></div>
          </form>
        </div>

        <div class="right-column">
          <div class="card settings-card">
            <h2>Integrations &amp; API</h2>
            <p>Connect Paperless-ngx document links and inspect the Bearer-authenticated OpenAPI schema.</p>
            <form id="settings-form">
              <div class="field">
                <label for="s-paperless">Paperless-ngx base URL</label>
                <input id="s-paperless" type="url" name="paperless_base_url" value="${escapeHtml(s.paperless_base_url || "")}" placeholder="https://paperless.example.com">
                <span class="field-hint">${escapeHtml(basePreview)}</span>
              </div>
              <div class="form-footer" style="justify-content:space-between;align-items:center">
                <a class="btn" href="/ui/openapi.json" target="_blank" rel="noopener">OpenAPI spec ${ICONS.ext}</a>
                <button type="submit" class="btn btn-primary">Save integration</button>
              </div>
            </form>
          </div>

          <div class="card settings-card">
            <h2>Backup &amp; restore</h2>
            <p>Export a complete JSON snapshot or restore into this database.</p>
            <div class="backup-counts">
              <span class="status-pill pill-neutral">${fuels().length} fill-ups</span>
              <span class="status-pill pill-neutral">${services().length} services</span>
              <span class="status-pill pill-neutral">${items().length} items</span>
              <span class="status-pill pill-neutral">${documents().length} documents</span>
              <span class="status-pill pill-neutral">${telemetry().length} telemetry</span>
            </div>
            <div class="backup-row">
              <button type="button" class="btn btn-primary" data-action="backup-download">${ICONS.download} Download JSON backup</button>
              <button type="button" class="btn" data-action="backup-restore">${ICONS.upload} Restore backup</button>
            </div>
            <p class="helper" style="margin:12px 0 0">Restoring replaces all current vehicle records. Download a backup first if you want a safety copy.</p>
          </div>

          <div class="card settings-card">
            <h2>Reference sheet</h2>
            <p>Formatted view of your saved vehicle notes.</p>
            ${renderNotesCards(v.notes)}
          </div>
        </div>
      </div>`;
  }

  /* Chrome & Navigation Badges */
  function updateChrome() {
    const v = vehicle();
    const odo = v.odometer_km;
    if ($("#sidebar-vehicle-name")) {
      $("#sidebar-vehicle-name").textContent = v.name || "Toyota Yaris Hybrid";
    }
    if ($("#sidebar-vehicle-sub")) {
      $("#sidebar-vehicle-sub").textContent = v.model || "2021 XP210 · M15A-FXE";
    }
    if ($("#sidebar-vehicle-odo")) {
      $("#sidebar-vehicle-odo").textContent = odo != null ? `${fmt(odo)} km` : "—";
    }
    if ($("#topbar-odo-pill")) {
      $("#topbar-odo-pill").textContent = odo != null ? `${fmt(odo)} km` : "— km";
    }

    const c = statusCounts();
    const fuelReview = fuels().filter((x) => x.needs_review).length;
    const svcReview = services().filter((x) => x.needs_review).length;
    const docReview = documents().filter((x) => dIsReviewOrUrgent(x)).length;
    const telAlert = dtcs(latestTelemetry()).length;

    setBadge("#nav-badge-fuel", fuelReview, fuelReview ? "warn" : "");
    setBadge("#nav-badge-maintenance", c.overdue + c.soon + svcReview, c.overdue ? "alert" : c.soon || svcReview ? "warn" : "");
    setBadge("#nav-badge-documents", docReview, docReview ? "warn" : "");
    setBadge("#nav-badge-telemetry", telAlert, telAlert ? "alert" : "");

    setBadge("#mobile-badge-fuel", fuelReview, fuelReview ? "warn" : "");
    setBadge("#mobile-badge-maintenance", c.overdue + c.soon + svcReview, c.overdue ? "alert" : c.soon || svcReview ? "warn" : "");
    setBadge("#mobile-badge-documents", docReview, docReview ? "warn" : "");
    setBadge("#mobile-badge-telemetry", telAlert, telAlert ? "alert" : "");

    $$("[data-view]").forEach((el) => {
      if (
        el.classList.contains("nav-link") ||
        el.classList.contains("mobile-nav-link") ||
        el.id === "mobile-settings-btn"
      ) {
        const active = el.dataset.view === state.view;
        el.classList.toggle("active", active);
        if (active) el.setAttribute("aria-current", "page");
        else el.removeAttribute("aria-current");
      }
    });

    const viewLabel =
      {
        dashboard: "Overview",
        fuel: "Fuel & costs",
        maintenance: state.maintTab === "history" ? "Maintenance · History" : "Maintenance",
        documents: "Documents",
        telemetry: "Telemetry",
        settings: "Vehicle & settings",
      }[state.view] || "Overview";

    $("#crumb-current").textContent = viewLabel;
    if ($("#mobile-view-title")) {
      $("#mobile-view-title").textContent =
        state.view === "settings" ? "Settings" : state.view === "maintenance" ? "Maintenance" : viewLabel;
    }

    $("#today-label").textContent = new Date().toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }

  function dIsReviewOrUrgent(doc) {
    if (doc.needs_review) return true;
    return (doc.deadlines || []).some((dl) => ["Overdue", "Due now", "Due soon"].includes(deadlineStatus(doc, dl)));
  }

  function setBadge(selector, count, tone) {
    const el = $(selector);
    if (!el) return;
    const base = el.classList.contains("mobile-nav-badge") ? "mobile-nav-badge" : "nav-badge";
    if (!count) {
      el.hidden = true;
      el.textContent = "";
      el.className = base;
      return;
    }
    el.hidden = false;
    el.textContent = count > 99 ? "99+" : String(count);
    el.className = `${base}${tone ? " " + tone : ""}`;
  }

  function render() {
    if (!state.data) return;
    updateChrome();
    const c = $("#app-content");
    chartConfigs.clear();
    const renderers = {
      dashboard: renderDashboard,
      fuel: renderFuel,
      maintenance: renderMaintenance,
      documents: renderDocuments,
      telemetry: renderTelemetry,
      settings: renderSettings,
    };
    c.innerHTML = (renderers[state.view] || renderDashboard)();
    for (const [id, config] of chartConfigs) {
      const chart = document.getElementById(id);
      if (!chart) continue;
      if (window.Chart) chart.mount(config);
      else chart.innerHTML = '<div class="empty-state">Couldn’t load the chart. The data is available below.</div>';
    }
    chartConfigs.clear();
    bindDynamicInputs();
  }

  /* Modals */
  let modalEscHandler = null;
  function modal(title, body, opts = {}) {
    const { submitLabel = "Save", wide = false, footerHtml = null } =
      typeof opts === "string" ? { submitLabel: opts } : opts;
    closeModal();
    const root = $("#modal-root");
    const footer =
      footerHtml !== null
        ? `<div class="form-footer">${footerHtml}</div>`
        : `<div class="form-footer"><button type="button" class="btn modal-cancel">Cancel</button><button class="btn btn-primary" type="submit">${escapeHtml(submitLabel)}</button></div>`;
    root.innerHTML = `<div class="modal-backdrop"><div class="modal${wide ? " modal-wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="sheet-handle" aria-hidden="true"></div><div class="modal-head"><h2 id="modal-title">${escapeHtml(title)}</h2><button type="button" class="modal-close" aria-label="Close">×</button></div><form id="modal-form"><div class="modal-body">${body}</div>${footer}</form></div></div>`;
    document.body.classList.add("modal-open");
    root.querySelector(".modal-close").onclick = closeModal;
    root.querySelector(".modal-cancel")?.addEventListener("click", closeModal);
    root.querySelector(".modal-backdrop").addEventListener("click", (e) => {
      if (e.target.classList.contains("modal-backdrop")) closeModal();
    });
    modalEscHandler = (e) => {
      if (e.key === "Escape") closeModal();
    };
    document.addEventListener("keydown", modalEscHandler);
    return root.querySelector("#modal-form");
  }

  function closeModal() {
    if (modalEscHandler) {
      document.removeEventListener("keydown", modalEscHandler);
      modalEscHandler = null;
    }
    document.body.classList.remove("modal-open");
    $("#modal-root").innerHTML = "";
  }

  let fieldUid = 0;
  const field = (label, name, value = "", type = "text", extra = "", wrapAttrs = "", wrapCls = "") => {
    const id = `f-${++fieldUid}`;
    return `<div class="field${wrapCls ? ` ${wrapCls}` : ""}" ${wrapAttrs}><label for="${id}">${escapeHtml(label)}</label><input id="${id}" name="${escapeHtml(name)}" type="${type}" value="${escapeHtml(value ?? "")}" ${extra}></div>`;
  };
  const textarea = (label, name, value = "", extra = "", wrapAttrs = "") => {
    const id = `f-${++fieldUid}`;
    return `<div class="field wide" ${wrapAttrs}><label for="${id}">${escapeHtml(label)}</label><textarea id="${id}" name="${escapeHtml(name)}" ${extra}>${escapeHtml(value ?? "")}</textarea></div>`;
  };
  const selectField = (label, name, options, value, extra = "", wrapAttrs = "", wrapCls = "") => {
    const id = `f-${++fieldUid}`;
    return `<div class="field${wrapCls ? ` ${wrapCls}` : ""}" ${wrapAttrs}><label for="${id}">${escapeHtml(label)}</label><select id="${id}" name="${escapeHtml(name)}" ${extra}>${options.map(([v, l]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? "selected" : ""}>${escapeHtml(l)}</option>`).join("")}</select></div>`;
  };
  const moreOptions = (title, bodyHtml, open = false, attrs = "") =>
    `<details class="form-more" ${open ? "open" : ""} ${attrs}><summary><span class="form-more-title"><span class="form-more-chevron" aria-hidden="true">${ICONS.chevron}</span><span>${escapeHtml(title)}</span></span><span class="form-more-count" hidden></span></summary><div class="form-more-body">${bodyHtml}</div></details>`;

  function setMoreCount(detailsEl, count) {
    if (!detailsEl) return;
    const badge = detailsEl.querySelector(".form-more-count");
    if (!badge) return;
    badge.hidden = !count;
    badge.textContent = count ? `${count} filled` : "";
  }

  const NUMERIC_FIELDS = new Set([
    "odometer_km",
    "litres",
    "total_eur",
    "unit_price_eur",
    "cost_eur",
    "interval_km",
    "interval_months",
    "priority",
    "estimated_cost_eur",
    "gpl_tank_litres",
    "petrol_tank_litres",
    "paperless_doc_id",
    "aux_battery_v",
    "coolant_temp_c",
    "ltft_pct",
    "stft_pct",
    "hv_soc_pct",
    "hv_temp_c",
    "hv_soh_pct",
    "trip_distance_km",
  ]);

  async function submitForm(form, path, method = "POST", after = load) {
    const payload = Object.fromEntries(new FormData(form).entries());
    for (const k of Object.keys(payload)) {
      if (payload[k] === "") payload[k] = null;
      else if (NUMERIC_FIELDS.has(k)) payload[k] = Number(payload[k]);
    }
    if (form.elements.full_tank) payload.full_tank = form.elements.full_tank.checked;
    if (form.elements.needs_review) payload.needs_review = form.elements.needs_review.checked;
    await saveForm(path, method, payload, after);
  }

  async function saveForm(path, method, payload, after = load) {
    try {
      await request(path, { method, body: JSON.stringify(payload) });
      closeModal();
      toast("Saved successfully");
      await after(true);
    } catch (e) {
      toast(e.message, true);
    }
  }

  function odometerModal() {
    const v = vehicle();
    const form = modal(
      "Update odometer",
      `<div class="form-grid">
        ${field("Current odometer (km)", "odometer_km", v.odometer_km ?? 0, "number", 'min="0" step="1" required')}
        <div class="field wide"><span class="field-hint">Previous reading: ${fmt(v.odometer_km)} km. Updating recalculates km-based maintenance progress.</span></div>
      </div>`,
      "Update",
    );
    form.elements.odometer_km.focus();
    form.elements.odometer_km.select();
    form.onsubmit = (e) => {
      e.preventDefault();
      submitForm(form, "/ui/vehicle", "PATCH");
    };
  }

  function fuelModal(record) {
    const x = record || {};
    const v = vehicle();
    const isPetrol = String(x.fuel_type || x.fuel || "GPL").toUpperCase().includes("PETROL");
    const hasMore = Boolean(x.paperless_doc_id || x.external_id || x.needs_review);
    const form = modal(
      record ? "Edit fill-up" : "Add fill-up",
      `<div class="form-grid">
        ${selectField("Fuel type", "fuel_type", [["GPL", "GPL"], ["PETROL", "Petrol"]], isPetrol ? "PETROL" : "GPL")}
        ${field("Date", "date", x.date || todayISO(), "date", "required")}
        ${field("Odometer (km)", "odometer_km", x.odometer_km ?? v.odometer_km, "number", 'min="0" step="1" required')}
        ${field("Litres", "litres", x.litres, "number", 'min="0.01" step="0.01" placeholder="e.g. 30.50"')}
        ${field("Total (€)", "total_eur", x.total_eur, "number", 'min="0" step="0.01" placeholder="e.g. 21.35"')}
        ${field("Price per litre (€)", "unit_price_eur", x.unit_price_eur, "number", 'min="0" step="0.001" placeholder="e.g. 0.699"')}
        <div class="field wide">
          <span class="field-hint" id="fuel-tank-hint">Type any two of litres, total, and unit price — the third fills in automatically.</span>
        </div>
        <div class="field wide">
          <label class="checkbox-line"><input type="checkbox" name="full_tank" ${x.full_tank !== false ? "checked" : ""}> This was a full tank</label>
          <span class="field-hint">Efficiency (L/100 km) is computed between consecutive full tanks of the same fuel.</span>
        </div>
        ${textarea("Notes", "notes", x.notes || "", "maxlength=4000")}
      </div>
      ${moreOptions(
        "Import & Paperless details",
        `<div class="form-grid" data-fuel-more>
          ${field("Paperless document ID", "paperless_doc_id", x.paperless_doc_id, "text", 'inputmode="numeric" pattern="[1-9][0-9]{0,18}" placeholder="Optional integer ID"')}
          ${field("External ID (optional)", "external_id", x.external_id, "text", "maxlength=200")}
          <div class="field wide">
            <label class="checkbox-line"><input type="checkbox" name="needs_review" ${x.needs_review ? "checked" : ""}> Needs review</label>
          </div>
        </div>`,
        hasMore,
        "data-fuel-more-wrap",
      )}`,
    );

    const fuelMoreWrap = $("[data-fuel-more-wrap]", form);
    const fuelMoreBox = $("[data-fuel-more]", form);
    const updateFuelMoreBadge = () => {
      let filled = 0;
      if (form.elements.paperless_doc_id.value.trim() !== "") filled += 1;
      if (form.elements.external_id.value.trim() !== "") filled += 1;
      if (form.elements.needs_review.checked) filled += 1;
      setMoreCount(fuelMoreWrap, filled);
    };
    updateFuelMoreBadge();
    fuelMoreBox.addEventListener("input", updateFuelMoreBadge);
    fuelMoreBox.addEventListener("change", updateFuelMoreBadge);

    const updateTankHint = () => {
      const sel = form.elements.fuel_type.value;
      const cap = sel === "PETROL" ? fmtTank(v.petrol_tank_litres, 36) : fmtTank(v.gpl_tank_litres, 38.4);
      $("#fuel-tank-hint", form).textContent =
        `${sel === "PETROL" ? "Petrol" : "GPL"} tank capacity: ${cap} L · Type any two of litres, total, and price/L.`;
    };
    updateTankHint();
    form.elements.fuel_type.addEventListener("change", updateTankHint);

    // Predictable LRU 2-of-3 calculator that never overwrites the field currently being edited.
    const names = ["litres", "total_eur", "unit_price_eur"];
    let mru = names.filter((n) => form.elements[n].value !== "");
    for (const name of names) {
      form.elements[name].addEventListener("input", () => {
        const val = form.elements[name].value;
        mru = mru.filter((n) => n !== name);
        if (val !== "" && Number.isFinite(Number(val))) {
          mru.push(name);
        }
        const active = mru.filter((n) => form.elements[n].value !== "");
        if (active.length < 2) return;
        const keep = active.slice(-2);
        const target = names.find((n) => !keep.includes(n));
        if (!target || target === name) return;
        const l = Number(form.elements.litres.value);
        const t = Number(form.elements.total_eur.value);
        const p = Number(form.elements.unit_price_eur.value);
        let result = null;
        if (target === "total_eur" && l > 0 && p >= 0) result = l * p;
        else if (target === "unit_price_eur" && l > 0 && t >= 0) result = t / l;
        else if (target === "litres" && p > 0 && t > 0) result = t / p;
        if (result !== null && Number.isFinite(result) && result >= 0) {
          form.elements[target].value = result.toFixed(target === "unit_price_eur" ? 3 : 2);
        }
      });
    }

    form.onsubmit = (e) => {
      e.preventDefault();
      submitForm(form, record ? `/ui/fuel/${record.id}` : "/ui/fuel", record ? "PATCH" : "POST");
    };
  }

  const SERVICE_NOTES_PLACEHOLDERS = {
    INSPECTION: "e.g. Levels OK, no leaks or warnings",
    LEGAL: "Policy number, office, receipt details…",
    FLUID: "e.g. 3.5 L 0W-16, workshop or DIY",
    GPL: "e.g. Gas & liquid filters, installer",
    CONSUMABLE: "e.g. Brand, part number, workshop",
    OTHER: "Details, workshop, or parts used",
  };

  function serviceModal(itemId, record) {
    const x = record || {};
    const sel = itemId || x.item_id || items()[0]?.id || "";
    const opts = items().map((i) => [String(i.id), i.name]);
    const form = modal(
      record ? "Edit service" : "Log service",
      `<div class="form-grid" data-service-top>
        ${selectField("Maintenance item", "item_id", opts, String(sel), "required", "", "wide")}
        <div class="form-context-note" data-service-context></div>
      </div>
      <div class="form-grid" data-service-primary></div>
      ${moreOptions("More options", '<div class="form-grid" data-service-more></div>', false, "data-service-more-wrap")}
      <div hidden data-service-pool>
        ${field("Date", "date", x.date || (record ? "" : todayISO()), "date", "", 'data-svc-field="date"')}
        ${field("Odometer (km)", "odometer_km", record ? x.odometer_km : "", "number", 'min="0" step="1" placeholder="Optional"', 'data-svc-field="odometer_km"')}
        ${field("Total cost (€)", "cost_eur", x.cost_eur, "number", 'min="0" step="0.01" placeholder="Optional"', 'data-svc-field="cost_eur"')}
        ${field("Valid from", "valid_from", x.valid_from || "", "date", "", 'data-svc-field="valid_from"')}
        ${field("Valid until (due date)", "valid_until", x.valid_until || "", "date", "", 'data-svc-field="valid_until"')}
        <div class="field wide" data-svc-field="validity_hint">
          <span class="field-hint">When <b>Valid until</b> is set, Yarisu uses it as the exact due date instead of adding interval months.</span>
        </div>
        ${textarea("Notes", "notes", x.notes || "", "maxlength=4000", 'data-svc-field="notes"')}
        ${field("Paperless document ID", "paperless_doc_id", x.paperless_doc_id, "text", 'inputmode="numeric" pattern="[1-9][0-9]{0,18}" placeholder="Optional integer ID"', 'data-svc-field="paperless_doc_id"')}
        ${field("External ID (optional)", "external_id", x.external_id, "text", "maxlength=200", 'data-svc-field="external_id"')}
        <div class="field wide" data-svc-field="needs_review">
          <label class="checkbox-line"><input type="checkbox" name="needs_review" ${x.needs_review ? "checked" : ""}> Needs review</label>
        </div>
      </div>`,
      record ? "Save changes" : "Log service",
    );

    const itemSelect = form.elements.item_id;
    const contextEl = $("[data-service-context]", form);
    const primaryBox = $("[data-service-primary]", form);
    const moreWrap = $("[data-service-more-wrap]", form);
    const moreBox = $("[data-service-more]", form);
    const pool = $("[data-service-pool]", form);
    const submitBtn = form.querySelector('.form-footer button[type="submit"]');
    const dateLabel = form.elements.date.closest(".field").querySelector("label");
    const notesLabel = form.elements.notes.closest(".field").querySelector("label");
    const fieldMap = new Map($$("[data-svc-field]", form).map((el) => [el.dataset.svcField, el]));

    let odoTouched = Boolean(record);
    form.elements.odometer_km.addEventListener("input", () => {
      odoTouched = true;
      updateMoreBadge();
    });

    function updateMoreBadge() {
      let filled = 0;
      for (const el of moreBox.children) {
        const key = el.dataset.svcField;
        if (key === "validity_hint") continue;
        if (key === "needs_review") {
          if (form.elements.needs_review.checked) filled += 1;
        } else if (form.elements[key] && form.elements[key].value.trim() !== "") {
          filled += 1;
        }
      }
      setMoreCount(moreWrap, filled);
      return filled;
    }

    function syncItemMode(initial = false) {
      const selected = itemRecord(itemSelect.value);
      const cat = String(selected?.category || "OTHER").toUpperCase();
      const usesKm = num(selected?.interval_km) !== null;
      const hasMonths = num(selected?.interval_months) !== null;

      if (!odoTouched) {
        form.elements.odometer_km.value =
          usesKm && vehicle().odometer_km != null ? String(vehicle().odometer_km) : "";
      }

      const intervalParts = [
        usesKm ? `${fmt(selected.interval_km)} km` : "",
        hasMonths ? `${fmt(selected.interval_months)} ${selected.interval_months === 1 ? "month" : "months"}` : "",
      ].filter(Boolean);
      const intervalSummary = intervalParts.length
        ? `Every ${intervalParts.join(" or ")}`
        : "No fixed interval";
      const show12vTip = !record && cat === "CONSUMABLE" && /12\s*v/i.test(selected?.name || "");
      contextEl.innerHTML = `<span><strong>${escapeHtml(cat)}</strong> · ${escapeHtml(intervalSummary)}${
        show12vTip ? " · Records a battery replacement (resets the interval). Just checking voltage?" : ""
      }</span>${
        show12vTip
          ? '<button type="button" class="link-button" data-action="telemetry-12v">Log a 12V check →</button>'
          : ""
      }`;

      for (const el of fieldMap.values()) pool.append(el);

      let primaryKeys;
      let moreKeys;
      if (cat === "INSPECTION") {
        dateLabel.textContent = "Check date";
        notesLabel.textContent = "Findings & notes";
        primaryKeys = ["date", ...(usesKm ? ["odometer_km"] : []), "notes"];
        moreKeys = [
          ...(!usesKm ? ["odometer_km"] : []),
          "cost_eur",
          "valid_from",
          "valid_until",
          "validity_hint",
          "paperless_doc_id",
          "external_id",
          "needs_review",
        ];
        if (!record && submitBtn) submitBtn.textContent = "Log check";
      } else if (cat === "LEGAL") {
        dateLabel.textContent = "Payment / done date";
        notesLabel.textContent = "Notes";
        primaryKeys = [
          "date",
          ...(usesKm ? ["odometer_km"] : []),
          "cost_eur",
          "valid_from",
          "valid_until",
          "validity_hint",
          "notes",
        ];
        moreKeys = [
          ...(!usesKm ? ["odometer_km"] : []),
          "paperless_doc_id",
          "external_id",
          "needs_review",
        ];
        if (!record && submitBtn) submitBtn.textContent = "Log renewal";
      } else {
        dateLabel.textContent = "Service date";
        notesLabel.textContent = "Notes";
        primaryKeys = ["date", ...(usesKm ? ["odometer_km"] : []), "cost_eur", "notes"];
        moreKeys = [
          ...(!usesKm ? ["odometer_km"] : []),
          "valid_from",
          "valid_until",
          "validity_hint",
          "paperless_doc_id",
          "external_id",
          "needs_review",
        ];
        if (!record && submitBtn) submitBtn.textContent = "Log service";
      }

      form.elements.notes.placeholder =
        SERVICE_NOTES_PLACEHOLDERS[cat] || SERVICE_NOTES_PLACEHOLDERS.OTHER;
      const est = num(selected?.estimated_cost_eur);
      form.elements.cost_eur.placeholder = est !== null ? `Est. ~${fmt(est, 2)}` : "Optional";

      for (const k of primaryKeys) {
        const el = fieldMap.get(k);
        if (el) primaryBox.append(el);
      }
      for (const k of moreKeys) {
        const el = fieldMap.get(k);
        if (el) moreBox.append(el);
      }

      const filled = updateMoreBadge();
      if (initial && record && filled > 0) {
        moreWrap.open = true;
      }
    }

    moreBox.addEventListener("input", updateMoreBadge);
    moreBox.addEventListener("change", updateMoreBadge);
    itemSelect.addEventListener("change", () => syncItemMode(false));
    syncItemMode(true);

    form.onsubmit = (e) => {
      e.preventDefault();
      const vf = form.elements.valid_from.value;
      const vu = form.elements.valid_until.value;
      if (vf && vu && vu < vf) {
        toast("Valid until must be on or after Valid from", true);
        return;
      }
      if (!form.elements.date.value && !vu && !form.elements.odometer_km.value) {
        toast("Enter a date, validity date, or odometer reading", true);
        return;
      }
      submitForm(form, record ? `/ui/services/${record.id}` : "/ui/services", record ? "PATCH" : "POST");
    };
  }

  function itemDetails(id) {
    const item = itemRecord(id);
    if (!item) return;
    const statusRow = statusItem(id);
    const s = statusFor(statusRow);
    const rows = services()
      .filter((x) => String(x.item_id) === String(id) || x.item_name === item.name)
      .sort(
        (a, b) =>
          String(b.date || "").localeCompare(String(a.date || "")) ||
          (num(b.odometer_km) ?? -1) - (num(a.odometer_km) ?? -1),
      );
    const intervalTxt =
      [item.interval_km ? `${fmt(item.interval_km)} km` : "", item.interval_months ? `${fmt(item.interval_months)} months` : ""]
        .filter(Boolean)
        .join(" · ") || "No interval configured";
    const pillCls = visualTone(item, s).pill;

    const body = `<div class="detail-spec">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
          <span class="status-pill pill-neutral">${escapeHtml(item.category || "OTHER")}</span>
          ${priorityBadge(item)}
          <span class="status-pill ${pillCls}">${escapeHtml(dueText(statusRow, s))}</span>
          ${estCostText(item) ? `<span class="helper">Est. ${escapeHtml(estCostText(item))}</span>` : ""}
          <span class="helper">${escapeHtml(intervalTxt)}</span>
        </div>
        ${progress(statusRow, s)}
        <p>${escapeHtml(item.notes || "No specification notes yet.")}</p>
      </div>
      <h3 class="detail-subtitle">Service history (${rows.length})</h3>
      ${
        rows.length
          ? `<div class="item-history">${rows
              .map(
                (x) => {
                  const meta = [];
                  const validity = validityText(x);
                  if (validity) meta.push(`Valid ${validity}`);
                  if (isPresent(x.odometer_km)) meta.push(`${fmt(x.odometer_km)} km`);
                  else if (num(item.interval_km) !== null) meta.push("Odometer unknown");
                  meta.push(euro(x.cost_eur));
                  return `<div class="item-history-row">
                    <div>
                      <b>${x.date ? dateFmt(x.date) : "Date unknown"}</b>
                      <small>${escapeHtml(meta.join(" · "))}</small>
                      ${x.notes ? `<p>${escapeHtml(x.notes)}</p>` : ""}
                    </div>
                    <div class="actions">${x.paperless_doc_id ? paperlessLink(x.paperless_doc_id, "text") : ""}</div>
                  </div>`;
                },
              )
              .join("")}</div>`
          : '<div class="empty-state" style="padding:20px">No service history recorded for this item yet.</div>'
      }`;

    const footerHtml = `<button type="button" class="btn modal-cancel">Close</button>
      <button type="button" class="btn" data-action="edit-item" data-id="${escapeHtml(item.id)}">${ICONS.edit} Edit item</button>
      <button type="button" class="btn btn-primary" data-action="service" data-id="${escapeHtml(item.id)}">${ICONS.plus} Log service</button>`;
    const form = modal(item.name, body, { footerHtml });
    form.onsubmit = (e) => {
      e.preventDefault();
      closeModal();
    };
  }

  function itemModal(record) {
    const x = record || {};
    const currentPrio = priorityRank(x);
    const prioVal = currentPrio <= 20 ? "10" : currentPrio <= 60 ? "50" : "100";
    const form = modal(
      record ? "Edit maintenance item" : "Add maintenance item",
      `<div class="form-grid">
        ${field("Item name", "name", x.name, "text", "required maxlength=200")}
        ${selectField(
          "Category",
          "category",
          [
            ["FLUID", "Fluid"],
            ["INSPECTION", "Inspection"],
            ["GPL", "GPL"],
            ["CONSUMABLE", "Consumable"],
            ["LEGAL", "Legal"],
            ["OTHER", "Other"],
          ],
          String(x.category || "CONSUMABLE").toUpperCase(),
        )}
        ${selectField(
          "Importance",
          "priority",
          [
            ["10", "Critical"],
            ["50", "High"],
            ["100", "Standard"],
          ],
          prioVal,
        )}
        ${field("Interval (km)", "interval_km", x.interval_km, "number", 'min="1" step="1" placeholder="Optional"')}
        ${field("Interval (months)", "interval_months", x.interval_months, "number", 'min="1" step="1" placeholder="Optional"')}
        ${field("Estimated cost (€)", "estimated_cost_eur", x.estimated_cost_eur, "number", 'min="0" step="0.01" placeholder="Optional"')}
        ${textarea("Specifications & notes", "notes", x.notes || "", "maxlength=4000")}
      </div>`,
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      submitForm(form, record ? `/ui/items/${record.id}` : "/ui/items", record ? "PATCH" : "POST");
    };
  }

  const DOCUMENT_PROFILES = {
    "": {
      fields: ["date", "notes"],
      groups: [],
      titlePlaceholder: "e.g. 2026 Hybrid health check",
    },
    diagnostic: {
      fields: ["date", "odometer_km", "issuer", "notes"],
      groups: ["details"],
      labels: { date: "Check / test date", issuer: "Workshop / tester", notes: "Findings & notes" },
      legends: { details: "Test readings & results" },
      titlePlaceholder: "e.g. 12V battery or Hybrid Health Check",
    },
    alignment: {
      fields: ["date", "odometer_km", "issuer", "notes"],
      groups: ["details"],
      labels: { date: "Check / test date", issuer: "Workshop / tester", notes: "Findings & notes" },
      legends: { details: "Test readings & results" },
      titlePlaceholder: "e.g. 4-wheel alignment report",
    },
    inspection: {
      fields: ["date", "valid_until", "odometer_km", "issuer", "reference", "notes"],
      groups: ["details", "deadlines"],
      labels: {
        date: "Inspection / approval date",
        valid_until: "Valid until / next due",
        issuer: "Inspection centre / installer",
        reference: "Certificate / approval number",
      },
      titlePlaceholder: "e.g. Revisione periodica 2025",
    },
    lpg: {
      fields: ["date", "valid_until", "odometer_km", "issuer", "reference", "notes"],
      groups: ["details", "deadlines"],
      labels: {
        date: "Inspection / approval date",
        valid_until: "Valid until / next due",
        issuer: "Inspection centre / installer",
        reference: "Certificate / approval number",
      },
      titlePlaceholder: "e.g. Landi Renzo LPG tank approval",
    },
    registration: {
      fields: ["date", "reference", "issuer", "notes"],
      groups: ["details"],
      labels: {
        date: "Issue / registration date",
        reference: "Document / approval number",
        issuer: "Issuing authority",
      },
      titlePlaceholder: "e.g. Carta di circolazione",
    },
    type_approval: {
      fields: ["date", "reference", "issuer", "notes"],
      groups: ["details"],
      labels: {
        date: "Issue / registration date",
        reference: "Document / approval number",
        issuer: "Issuing authority",
      },
      titlePlaceholder: "e.g. Certificate of Conformity",
    },
    ownership: {
      fields: ["date", "issuer", "reference", "odometer_km", "total", "notes"],
      groups: ["details"],
      labels: {
        date: "Purchase / transfer date",
        issuer: "Seller / dealer",
        reference: "Contract / deed number",
        total: "Price",
      },
      titlePlaceholder: "e.g. Vehicle purchase contract",
    },
    insurance_policy: {
      fields: ["issuer", "reference", "date", "valid_from", "valid_until", "total", "paid_amount", "notes"],
      groups: ["deadlines", "details"],
      labels: {
        issuer: "Insurer / provider",
        reference: "Policy / certificate number",
        date: "Issue date",
        total: "Premium / total",
      },
      titlePlaceholder: "e.g. Allianz Direct RCA 2026–2027",
    },
    warranty: {
      fields: ["issuer", "reference", "date", "valid_from", "valid_until", "total", "paid_amount", "notes"],
      groups: ["deadlines", "details"],
      labels: {
        issuer: "Insurer / provider",
        reference: "Policy / certificate number",
        date: "Issue date",
        total: "Premium / total",
      },
      titlePlaceholder: "e.g. Toyota Relax Plus warranty",
    },
    tax: {
      fields: ["date", "valid_from", "valid_until", "total", "paid_amount", "issuer", "reference", "notes"],
      groups: ["deadlines"],
      labels: {
        date: "Payment date",
        valid_from: "Covers from",
        valid_until: "Covers until",
        issuer: "Region / insurer",
        reference: "Receipt / payment reference",
      },
      titlePlaceholder: "e.g. Bollo Auto 2026",
    },
    insurance_receipt: {
      fields: ["date", "valid_from", "valid_until", "total", "paid_amount", "issuer", "reference", "notes"],
      groups: ["deadlines"],
      labels: {
        date: "Payment date",
        valid_from: "Covers from",
        valid_until: "Covers until",
        issuer: "Region / insurer",
        reference: "Receipt / payment reference",
      },
      titlePlaceholder: "e.g. RCA payment receipt",
    },
    insurance_quote: {
      fields: ["issuer", "reference", "date", "valid_until", "total", "notes"],
      groups: ["details"],
      labels: {
        issuer: "Insurer",
        reference: "Quote number",
        date: "Quote date",
        valid_until: "Quote valid until",
        total: "Quoted total",
      },
      titlePlaceholder: "e.g. RCA renewal quote",
    },
    insurance_risk: {
      fields: ["issuer", "reference", "date", "notes"],
      groups: ["details"],
      labels: { issuer: "Insurer / provider", reference: "Document reference" },
      titlePlaceholder: "e.g. Attestato di rischio",
    },
    warranty_terms: {
      fields: ["issuer", "reference", "date", "notes"],
      groups: ["details"],
      labels: { issuer: "Insurer / provider", reference: "Document reference" },
      titlePlaceholder: "e.g. Toyota Battery Care terms",
    },
    service_invoice: {
      fields: ["date", "issuer", "reference", "odometer_km", "total", "notes"],
      groups: ["line_items"],
      labels: {
        date: "Invoice / order date",
        issuer: "Workshop",
        reference: "Invoice / order number",
      },
      legends: { line_items: "Parts & labour line items" },
      titlePlaceholder: "e.g. 161,209 km oil & filter service",
    },
    work_order: {
      fields: ["date", "issuer", "reference", "odometer_km", "total", "notes"],
      groups: ["line_items"],
      labels: {
        date: "Invoice / order date",
        issuer: "Workshop",
        reference: "Invoice / order number",
      },
      legends: { line_items: "Parts & labour line items" },
      titlePlaceholder: "e.g. Workshop estimate #104",
    },
    parts_purchase: {
      fields: ["date", "issuer", "reference", "total", "notes"],
      groups: ["line_items"],
      labels: {
        date: "Purchase date",
        issuer: "Supplier / shop",
        reference: "Order / invoice number",
      },
      legends: { line_items: "Purchased items" },
      titlePlaceholder: "e.g. 0W-16 oil & filters order",
    },
    fuel_receipt: {
      fields: ["date", "odometer_km", "issuer", "total", "notes"],
      groups: [],
      labels: { date: "Receipt date", issuer: "Station" },
      titlePlaceholder: "e.g. GPL fill-up receipt",
    },
    manual: {
      fields: ["issuer", "date", "notes"],
      groups: ["details"],
      labels: { issuer: "Publisher / manufacturer", date: "Date / edition" },
      titlePlaceholder: "e.g. Yaris XP210 owner's manual",
    },
    other: {
      fields: ["date", "issuer", "reference", "notes"],
      groups: ["details"],
      titlePlaceholder: "Document title",
    },
  };

  const DOC_DEFAULT_LABELS = {
    issuer: "Issuer / workshop",
    reference: "Document number / reference",
    date: "Document date",
    valid_from: "Valid from",
    valid_until: "Valid until",
    total: "Total",
    notes: "Notes",
  };

  const DOC_ALL_FIELDS = [
    "vehicle_scope",
    "paperless_doc_id",
    "issuer",
    "reference",
    "date",
    "valid_from",
    "valid_until",
    "odometer_km",
    "currency",
    "subtotal",
    "tax",
    "total",
    "paid_amount",
    "notes",
    "needs_review",
  ];

  function documentModal(doc = {}) {
    const groupsHtml = Object.entries(documentGroups)
      .map(
        ([key, group]) =>
          `<fieldset class="document-group" data-doc-group-wrap="${key}"><legend>${escapeHtml(group.title)}</legend><div data-document-group="${key}"></div><button type="button" class="btn btn-sm" data-add-document-row="${key}">＋ ${escapeHtml(group.add)}</button></fieldset>`,
      )
      .join("");

    const form = modal(
      doc.id ? "Edit vehicle document" : "Add vehicle document",
      `<div class="form-grid" data-document-top>
        ${selectField("Document type", "kind", [["", "Choose a type"], ...documentKinds()], doc.kind || "", "required", "", "wide")}
        ${field("Title", "title", doc.title, "text", "required maxlength=200", "", "wide")}
        <div class="form-context-note" data-document-context>Pick a document type to show the relevant fields.</div>
      </div>
      <div class="form-grid" data-document-primary></div>
      <div data-document-primary-groups></div>
      ${moreOptions(
        "More fields & sections",
        '<div class="form-grid" data-document-more></div><div data-document-more-groups></div>',
        false,
        "data-document-more-wrap",
      )}
      <div hidden data-document-pool>
        ${selectField("Vehicle", "vehicle_scope", documentScopes, doc.vehicle_scope || "tracked", "", 'data-doc-field="vehicle_scope"')}
        ${field("Paperless document ID", "paperless_doc_id", doc.paperless_doc_id, "text", 'inputmode="numeric" pattern="[1-9][0-9]{0,18}" placeholder="Optional integer ID"', 'data-doc-field="paperless_doc_id"')}
        ${field("Issuer / workshop", "issuer", doc.issuer, "text", "maxlength=200", 'data-doc-field="issuer"')}
        ${field("Document number / reference", "reference", doc.reference, "text", "maxlength=200", 'data-doc-field="reference"')}
        ${field("Document date", "date", doc.date, "date", "", 'data-doc-field="date"')}
        ${field("Valid from", "valid_from", doc.valid_from, "date", "", 'data-doc-field="valid_from"')}
        ${field("Valid until", "valid_until", doc.valid_until, "date", "", 'data-doc-field="valid_until"')}
        ${field("Odometer (km)", "odometer_km", doc.odometer_km, "number", "min=0 step=1", 'data-doc-field="odometer_km"')}
        ${field("Currency code (e.g. EUR)", "currency", doc.currency, "text", 'maxlength=3 pattern="[A-Za-z]{3}" placeholder="EUR"', 'data-doc-field="currency"')}
        ${field("Subtotal", "subtotal", doc.subtotal, "number", "step=any", 'data-doc-field="subtotal"')}
        ${field("Tax", "tax", doc.tax, "number", "step=any", 'data-doc-field="tax"')}
        ${field("Total", "total", doc.total, "number", "step=any", 'data-doc-field="total"')}
        ${field("Amount paid", "paid_amount", doc.paid_amount, "number", "step=any", 'data-doc-field="paid_amount"')}
        ${textarea("Notes", "notes", doc.notes, "maxlength=4000", 'data-doc-field="notes"')}
        <div class="field wide" data-doc-field="needs_review"><label class="checkbox-line"><input type="checkbox" name="needs_review" ${doc.needs_review ? "checked" : ""}> Needs review</label></div>
        ${groupsHtml}
      </div>`,
      { wide: true },
    );

    const topBox = $("[data-document-top]", form);
    const contextNote = $("[data-document-context]", form);
    const primaryBox = $("[data-document-primary]", form);
    const primaryGroups = $("[data-document-primary-groups]", form);
    const moreWrap = $("[data-document-more-wrap]", form);
    const moreBox = $("[data-document-more]", form);
    const moreGroups = $("[data-document-more-groups]", form);
    const pool = $("[data-document-pool]", form);
    const kindSelect = form.elements.kind;
    const titleInput = form.elements.title;

    const fieldMap = new Map($$("[data-doc-field]", form).map((el) => [el.dataset.docField, el]));
    const groupMap = new Map(
      $$("[data-doc-group-wrap]", form).map((el) => [el.dataset.docGroupWrap, el]),
    );

    function updateMoreBadge() {
      let filled = 0;
      for (const el of moreBox.children) {
        const key = el.dataset.docField;
        const ctrl = el.querySelector("input, select, textarea");
        if (!ctrl) continue;
        if (key === "vehicle_scope") {
          if (ctrl.value !== "tracked") filled += 1;
        } else if (key === "needs_review") {
          if (ctrl.checked) filled += 1;
        } else if (key === "currency") {
          const val = ctrl.value.trim().toUpperCase();
          if (val && val !== "EUR") filled += 1;
        } else if (ctrl.value.trim() !== "") {
          filled += 1;
        }
      }
      for (const wrap of moreGroups.children) {
        filled += wrap.querySelectorAll(".document-form-row").length;
      }
      setMoreCount(moreWrap, filled);
      return filled;
    }

    const append = (key, values = {}, focus = false) => {
      const { fields } = documentGroups[key];
      const row = document.createElement("div");
      row.className = "document-form-row";
      row.innerHTML = `<div class="form-grid">${fields
        .map(([name, label, type, rules]) => {
          if (type === "textarea") return textarea(label, name, values[name], rules || "");
          if (type === "checkbox") {
            return `<div class="field wide"><label class="checkbox-line"><input type="checkbox" name="${name}" ${values[name] ? "checked" : ""}> ${label}</label></div>`;
          }
          return field(label, name, values[name], type, rules || "");
        })
        .join("")}</div><button type="button" class="btn btn-sm btn-danger">Remove entry</button>`;
      $("button", row).onclick = () => {
        row.remove();
        updateMoreBadge();
      };
      $(`[data-document-group="${key}"]`, form).append(row);
      updateMoreBadge();
      if (focus) $("input, textarea", row)?.focus();
    };

    for (const key of Object.keys(documentGroups)) {
      for (const row of doc[key] || []) append(key, row);
      $(`[data-add-document-row="${key}"]`, form).onclick = () => append(key, {}, true);
    }

    function syncDocumentKind(initial = false) {
      const kind = kindSelect.value;
      const profile = DOCUMENT_PROFILES[kind] || DOCUMENT_PROFILES.other;
      contextNote.hidden = Boolean(kind);
      titleInput.placeholder = profile.titlePlaceholder || "Document title";

      for (const [key, defaultLabel] of Object.entries(DOC_DEFAULT_LABELS)) {
        const el = fieldMap.get(key);
        const lbl = el?.querySelector("label");
        if (lbl) lbl.textContent = profile.labels?.[key] || defaultLabel;
      }
      for (const [key, group] of Object.entries(documentGroups)) {
        const wrap = groupMap.get(key);
        const legend = wrap?.querySelector("legend");
        if (legend) legend.textContent = profile.legends?.[key] || group.title;
      }

      for (const el of fieldMap.values()) pool.append(el);
      for (const el of groupMap.values()) pool.append(el);

      const primarySet = new Set(profile.fields);
      for (const key of profile.fields) {
        const el = fieldMap.get(key);
        if (el) primaryBox.append(el);
      }
      for (const key of DOC_ALL_FIELDS) {
        if (primarySet.has(key)) continue;
        const el = fieldMap.get(key);
        if (el) moreBox.append(el);
      }

      const primaryGroupSet = new Set(profile.groups);
      for (const key of profile.groups) {
        const wrap = groupMap.get(key);
        if (wrap) primaryGroups.append(wrap);
      }
      for (const key of Object.keys(documentGroups)) {
        if (primaryGroupSet.has(key)) continue;
        const wrap = groupMap.get(key);
        if (wrap) moreGroups.append(wrap);
      }

      const filled = updateMoreBadge();
      if (initial && doc.id && (filled > 0 || (doc.currency && String(doc.currency).toUpperCase() !== "EUR"))) {
        moreWrap.open = true;
      }
    }

    kindSelect.addEventListener("change", () => syncDocumentKind(false));
    moreBox.addEventListener("input", updateMoreBadge);
    moreBox.addEventListener("change", updateMoreBadge);
    syncDocumentKind(true);

    const collect = (root) =>
      Object.fromEntries(
        $$("input, select, textarea", root).map((input) => [
          input.name,
          input.type === "checkbox"
            ? input.checked
            : input.value === ""
              ? null
              : input.type === "number"
                ? input.valueAsNumber
                : input.value,
        ]),
      );

    form.onsubmit = (event) => {
      event.preventDefault();
      const payload = {
        ...collect(topBox),
        ...collect(primaryBox),
        ...collect(moreBox),
      };
      for (const key of Object.keys(documentGroups)) {
        payload[key] = $$(`[data-document-group="${key}"] .document-form-row`, form).map(collect);
      }
      const hasMoney =
        ["subtotal", "tax", "total", "paid_amount"].some((k) => payload[k] != null) ||
        (payload.line_items || []).some((l) => l.unit_price != null || l.amount != null);
      if (hasMoney && !payload.currency) {
        payload.currency = "EUR";
      }
      saveForm(doc.id ? `/ui/documents/${doc.id}` : "/ui/documents", doc.id ? "PATCH" : "POST", payload);
    };
    (doc.id ? titleInput : kindSelect).focus();
  }

  const TELEMETRY_MODES = {
    "12v": {
      label: "12V battery",
      title: "Log 12V check",
      source: "12V check",
      submit: "Save 12V check",
      moreTitle: "Time & odometer",
      primary: ["aux_battery_v"],
      more: ["timestamp", "odometer_km"],
      focus: "aux_battery_v",
    },
    dtc: {
      label: "Trouble codes",
      title: "Log trouble codes",
      source: "DTC check",
      submit: "Save DTC check",
      moreTitle: "Time & trip",
      primary: ["active_dtcs", "pending_dtcs", "odometer_km"],
      more: ["timestamp", "trip_distance_km"],
      focus: "active_dtcs",
    },
    hybrid: {
      label: "Hybrid & trims",
      title: "Log hybrid & trims",
      source: "OBD check",
      submit: "Save OBD check",
      moreTitle: "Time, odometer & DTCs",
      primary: [
        "aux_battery_v",
        "coolant_temp_c",
        "ltft_pct",
        "stft_pct",
        "hv_soc_pct",
        "hv_temp_c",
        "hv_soh_pct",
      ],
      more: ["timestamp", "odometer_km", "trip_distance_km", "active_dtcs", "pending_dtcs"],
      focus: "aux_battery_v",
    },
    full: {
      label: "Full snapshot",
      title: "Add telemetry snapshot",
      source: "manual",
      submit: "Save snapshot",
      moreTitle: "",
      sections: [
        ["Basics", ["timestamp", "odometer_km", "trip_distance_km"]],
        ["Engine & trims", ["coolant_temp_c", "ltft_pct", "stft_pct"]],
        ["Batteries", ["aux_battery_v", "hv_soc_pct", "hv_temp_c", "hv_soh_pct"]],
        ["Trouble codes", ["active_dtcs", "pending_dtcs"]],
      ],
      primary: [
        "timestamp",
        "odometer_km",
        "trip_distance_km",
        "coolant_temp_c",
        "ltft_pct",
        "stft_pct",
        "aux_battery_v",
        "hv_soc_pct",
        "hv_temp_c",
        "hv_soh_pct",
        "active_dtcs",
        "pending_dtcs",
      ],
      more: [],
      focus: "aux_battery_v",
    },
  };

  const TELEMETRY_NUM_KEYS = [
    "odometer_km",
    "trip_distance_km",
    "aux_battery_v",
    "coolant_temp_c",
    "ltft_pct",
    "stft_pct",
    "hv_soc_pct",
    "hv_temp_c",
    "hv_soh_pct",
  ];

  function telemetryModal(initialMode = "12v") {
    let mode = TELEMETRY_MODES[initialMode] ? initialMode : "12v";
    const initialTs = localDatetimeInput();
    const odoDefault = vehicle().odometer_km;
    const odoPlaceholder = odoDefault != null ? `e.g. ${fmt(odoDefault)} (optional)` : "Optional";

    const auxId = `f-${++fieldUid}`;
    const auxFieldHtml = `<div class="field wide" data-tel-field="aux_battery_v">
      <label for="${auxId}">12V battery (V)</label>
      <input id="${auxId}" name="aux_battery_v" type="number" min="0" max="24" step="0.01" inputmode="decimal" placeholder="e.g. 12.4">
      <div class="voltage-feedback" data-voltage-feedback>Enter resting 12V voltage (e.g. 12.4 V) — updates Overview &amp; 12V chart.</div>
    </div>`;

    const tabsHtml = `<div class="form-mode-tabs" role="tablist" aria-label="Telemetry check type">
      ${Object.entries(TELEMETRY_MODES)
        .map(
          ([key, cfg]) =>
            `<button type="button" role="tab" aria-selected="${key === mode}" class="form-mode-tab ${key === mode ? "active" : ""}" data-tel-mode="${key}">${escapeHtml(cfg.label)}</button>`,
        )
        .join("")}
    </div>`;

    const allFieldsHtml = `<div hidden data-tel-pool>
      ${auxFieldHtml}
      ${field("Recorded at (local time)", "timestamp", initialTs, "datetime-local", "", 'data-tel-field="timestamp"')}
      ${field("Odometer (km)", "odometer_km", "", "number", `min="0" step="1" placeholder="${escapeHtml(odoPlaceholder)}"`, 'data-tel-field="odometer_km"')}
      ${field("Trip distance (km)", "trip_distance_km", "", "number", 'min="0" step="0.1" placeholder="Optional"', 'data-tel-field="trip_distance_km"')}
      ${field("Coolant temp (°C)", "coolant_temp_c", "", "number", 'step="0.1" placeholder="e.g. 88"', 'data-tel-field="coolant_temp_c"')}
      ${field("LTFT (%)", "ltft_pct", "", "number", 'step="0.1" placeholder="e.g. -1.5"', 'data-tel-field="ltft_pct"')}
      ${field("STFT (%)", "stft_pct", "", "number", 'step="0.1" placeholder="e.g. 0.5"', 'data-tel-field="stft_pct"')}
      ${field("HV battery SoC (%)", "hv_soc_pct", "", "number", 'min="0" max="100" step="1" placeholder="0–100"', 'data-tel-field="hv_soc_pct"')}
      ${field("HV battery temp (°C)", "hv_temp_c", "", "number", 'step="0.1" placeholder="e.g. 26"', 'data-tel-field="hv_temp_c"')}
      ${field("HV battery SoH (%)", "hv_soh_pct", "", "number", 'min="0" max="100" step="0.1" placeholder="0–100"', 'data-tel-field="hv_soh_pct"')}
      ${textarea("Active DTCs (comma separated)", "active_dtcs", "", 'placeholder="e.g. P0420, U0100 — leave blank if none"', 'data-tel-field="active_dtcs"')}
      ${textarea("Pending DTCs (comma separated)", "pending_dtcs", "", 'placeholder="Optional"', 'data-tel-field="pending_dtcs"')}
    </div>`;

    const form = modal(
      "Log telemetry",
      `${tabsHtml}
      <div class="form-grid" data-tel-primary></div>
      ${moreOptions("More options", '<div class="form-grid" data-tel-more></div>', false, "data-tel-more-wrap")}
      ${allFieldsHtml}`,
      TELEMETRY_MODES[mode].submit,
    );

    const primaryBox = $("[data-tel-primary]", form);
    const moreWrap = $("[data-tel-more-wrap]", form);
    const moreBox = $("[data-tel-more]", form);
    const moreTitleEl = moreWrap.querySelector(".form-more-title > span:last-child");
    const submitBtn = form.querySelector('.form-footer button[type="submit"]');
    const modalTitle = $("#modal-title");
    const voltageFeedback = $("[data-voltage-feedback]", form);

    const fieldMap = new Map(
      $$("[data-tel-field]", form).map((el) => [el.dataset.telField, el]),
    );

    let odoTouched = false;
    let tsTouched = false;
    form.elements.odometer_km.addEventListener("input", () => {
      odoTouched = true;
      updateMoreBadge();
    });
    form.elements.timestamp.addEventListener("input", () => {
      tsTouched = form.elements.timestamp.value !== initialTs;
      updateMoreBadge();
    });

    function updateVoltageFeedback() {
      const raw = form.elements.aux_battery_v.value;
      if (raw === "") {
        voltageFeedback.className = "voltage-feedback";
        voltageFeedback.textContent = "Enter resting 12V voltage (e.g. 12.4 V) — updates Overview & 12V chart.";
        return;
      }
      const v = Number(raw);
      if (!Number.isFinite(v) || v <= 0 || v > 24) {
        voltageFeedback.className = "voltage-feedback danger";
        voltageFeedback.textContent = "Enter a valid voltage between 0 and 24 V.";
      } else if (v < 12.1) {
        voltageFeedback.className = "voltage-feedback danger";
        voltageFeedback.textContent = "Low (< 12.1 V) — recharge or inspect 12V battery";
      } else if (v < 12.4) {
        voltageFeedback.className = "voltage-feedback warn";
        voltageFeedback.textContent = "Watch (12.1–12.39 V) — resting AGM is getting low";
      } else if (v < 12.9) {
        voltageFeedback.className = "voltage-feedback good";
        voltageFeedback.textContent = "Healthy resting 12V (12.4–12.89 V)";
      } else {
        voltageFeedback.className = "voltage-feedback info";
        voltageFeedback.textContent = "Charging / READY mode (≥ 12.9 V)";
      }
    }

    function updateMoreBadge() {
      const cfg = TELEMETRY_MODES[mode];
      let filled = 0;
      for (const name of cfg.more) {
        if (name === "timestamp") {
          if (tsTouched && form.elements.timestamp.value) filled += 1;
        } else if (form.elements[name] && form.elements[name].value.trim() !== "") {
          filled += 1;
        }
      }
      setMoreCount(moreWrap, filled);
    }

    function syncTelemetryMode(shouldFocus = false) {
      const cfg = TELEMETRY_MODES[mode];
      $$("[data-tel-mode]", form).forEach((tab) => {
        const active = tab.dataset.telMode === mode;
        tab.classList.toggle("active", active);
        tab.setAttribute("aria-selected", String(active));
      });
      if (modalTitle) {
        modalTitle.textContent = cfg.title;
      }
      if (submitBtn) submitBtn.textContent = cfg.submit;

      const pool = $("[data-tel-pool]", form);
      for (const el of fieldMap.values()) pool.append(el);
      primaryBox.querySelectorAll(".form-section-label").forEach((el) => el.remove());

      const auxWrap = fieldMap.get("aux_battery_v");
      auxWrap.classList.toggle("wide", mode === "12v");
      form.elements.aux_battery_v.required = mode === "12v";

      if (!odoTouched) {
        form.elements.odometer_km.value =
          mode !== "12v" && odoDefault != null ? String(odoDefault) : "";
      }

      if (cfg.sections) {
        for (const [heading, keys] of cfg.sections) {
          const lbl = document.createElement("div");
          lbl.className = "form-section-label";
          lbl.textContent = heading;
          primaryBox.append(lbl);
          for (const k of keys) {
            const el = fieldMap.get(k);
            if (el) primaryBox.append(el);
          }
        }
      } else {
        for (const k of cfg.primary) {
          const el = fieldMap.get(k);
          if (el) primaryBox.append(el);
        }
      }

      for (const k of cfg.more) {
        const el = fieldMap.get(k);
        if (el) moreBox.append(el);
      }

      moreWrap.hidden = cfg.more.length === 0;
      if (moreTitleEl) moreTitleEl.textContent = cfg.moreTitle || "More options";
      updateVoltageFeedback();
      updateMoreBadge();

      if (shouldFocus && cfg.focus && form.elements[cfg.focus]) {
        form.elements[cfg.focus].focus();
      }
    }

    form.elements.aux_battery_v.addEventListener("input", updateVoltageFeedback);
    moreBox.addEventListener("input", updateMoreBadge);
    $$("[data-tel-mode]", form).forEach((tab) => {
      tab.addEventListener("click", () => {
        if (tab.dataset.telMode === mode) return;
        mode = tab.dataset.telMode;
        syncTelemetryMode(true);
      });
    });

    syncTelemetryMode(true);

    form.onsubmit = (e) => {
      e.preventDefault();
      const cfg = TELEMETRY_MODES[mode];
      const activeFields = new Set(cfg.primary);
      for (const k of cfg.more) {
        if (k === "timestamp" || (form.elements[k] && form.elements[k].value.trim() !== "")) {
          activeFields.add(k);
        }
      }

      const rawTs = activeFields.has("timestamp") ? form.elements.timestamp.value : "";
      let timestamp = new Date().toISOString();
      if (rawTs) {
        const parsed = new Date(rawTs);
        timestamp = Number.isNaN(+parsed) ? rawTs : parsed.toISOString();
      }

      const payload = {
        source: cfg.source,
        timestamp,
        active_dtcs: [],
        pending_dtcs: [],
      };
      for (const k of TELEMETRY_NUM_KEYS) {
        const raw = activeFields.has(k) ? form.elements[k]?.value : "";
        payload[k] = raw !== "" && raw !== undefined ? Number(raw) : null;
      }
      for (const k of ["active_dtcs", "pending_dtcs"]) {
        const raw = activeFields.has(k) ? form.elements[k]?.value || "" : "";
        payload[k] = raw
          .split(/[\s,;]+/)
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
      }

      if (mode === "12v") {
        if (payload.aux_battery_v === null || !Number.isFinite(payload.aux_battery_v) || payload.aux_battery_v <= 0 || payload.aux_battery_v > 24) {
          toast("Enter a valid 12V battery voltage (0–24 V)", true);
          form.elements.aux_battery_v.focus();
          return;
        }
      } else if (mode === "hybrid" || mode === "full") {
        const hasMetric = TELEMETRY_NUM_KEYS.some((k) => k !== "odometer_km" && k !== "trip_distance_km" && payload[k] !== null);
        const hasDtcs = payload.active_dtcs.length > 0 || payload.pending_dtcs.length > 0;
        if (!hasMetric && !hasDtcs && payload.odometer_km === null && payload.trip_distance_km === null) {
          toast("Enter at least one reading or trouble code", true);
          return;
        }
      }

      saveForm("/ui/telemetry", "POST", payload);
    };
  }

  /* In-place filtering & CSV helpers */
  function updateFuelTableInPlace() {
    const tbody = $("#fuel-tbody");
    if (!tbody) return;
    tbody.innerHTML = fuelTableBodyMarkup();
    const list = fuelFiltered();
    const dups = (dashboard().duplicate_fuel_ids || []).length;
    const lbl = $("#fuel-count-label");
    if (lbl) {
      lbl.textContent = `${list.length} record${list.length === 1 ? "" : "s"} · newest first${dups ? " · duplicate receipts excluded from totals" : ""}`;
    }
  }

  function updateItemsTableInPlace() {
    const tbody = $("#items-tbody");
    if (tbody) tbody.innerHTML = itemsTableBodyMarkup();
  }

  function updateHistoryTableInPlace() {
    const tbody = $("#history-tbody");
    if (!tbody) return;
    tbody.innerHTML = historyTableBodyMarkup();
    const list = filteredHistory();
    const lbl = $("#history-count-label");
    if (lbl) lbl.textContent = `${list.length} record${list.length === 1 ? "" : "s"} · newest first`;
  }

  function updateDocumentsInPlace() {
    const box = $("#documents-list");
    const empty = $("#document-empty");
    if (!box) return;
    const html = documentsListMarkup();
    box.innerHTML = html;
    if (empty) {
      empty.hidden = Boolean(html);
      empty.textContent = documents().length
        ? "No documents match these filters."
        : "No vehicle documents yet. Add one or import via Paperless/API.";
    }
  }

  function uploadTelemetryCsv(file) {
    if (!file) return;
    const label = $("#csv-file-name");
    if (label) label.textContent = `Uploading ${file.name}…`;
    file
      .text()
      .then((text) =>
        request("/ui/telemetry/csv", {
          method: "POST",
          headers: { "Content-Type": "text/csv" },
          body: text,
        }),
      )
      .then((r) => {
        toast(`Imported ${r?.count ?? r?.imported ?? "CSV"} snapshot(s)`);
        load(true);
      })
      .catch((err) => {
        if (label) label.textContent = "";
        toast(err.message, true);
      });
  }

  function bindDynamicInputs() {
    const fuelSearch = $("#fuel-search");
    if (fuelSearch) {
      fuelSearch.oninput = () => {
        state.fuelQuery = fuelSearch.value;
        updateFuelTableInPlace();
      };
    }

    const itemsSearch = $("#items-search");
    if (itemsSearch) {
      itemsSearch.oninput = () => {
        state.itemQuery = itemsSearch.value;
        updateItemsTableInPlace();
      };
    }

    const histSearch = $("#history-search");
    if (histSearch) {
      histSearch.oninput = () => {
        state.historyQuery = histSearch.value;
        updateHistoryTableInPlace();
      };
    }

    const histFilter = $("#history-item-filter");
    if (histFilter) {
      histFilter.onchange = () => {
        state.historyItemId = histFilter.value;
        updateHistoryTableInPlace();
      };
    }

    const docSearch = $("#document-search");
    const docKind = $("#document-kind");
    if (docSearch && docKind) {
      docSearch.oninput = () => {
        state.docQuery = docSearch.value;
        updateDocumentsInPlace();
      };
      docKind.onchange = () => {
        state.docKind = docKind.value;
        updateDocumentsInPlace();
      };
    }

    const csvInput = $("#telemetry-csv");
    if (csvInput) {
      csvInput.onchange = (e) => uploadTelemetryCsv(e.target.files[0]);
    }
    const dropzone = $("#telemetry-dropzone");
    if (dropzone) {
      dropzone.ondragover = (e) => {
        e.preventDefault();
        dropzone.classList.add("dragover");
      };
      dropzone.ondragleave = () => dropzone.classList.remove("dragover");
      dropzone.ondrop = (e) => {
        e.preventDefault();
        dropzone.classList.remove("dragover");
        const f = e.dataTransfer?.files?.[0];
        if (f) uploadTelemetryCsv(f);
      };
    }

    $("#vehicle-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      submitForm(e.currentTarget, "/ui/vehicle", "PATCH");
    });

    $("#settings-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      submitForm(e.currentTarget, "/ui/settings", "PATCH");
    });
  }

  async function action(act, id) {
    switch (act) {
      case "odometer-edit":
        odometerModal();
        break;
      case "document-add":
        documentModal();
        break;
      case "edit-document":
        documentModal(documents().find((doc) => String(doc.id) === String(id)));
        break;
      case "fuel-add":
        fuelModal();
        break;
      case "service-select":
        serviceModal();
        break;
      case "service":
        serviceModal(id);
        break;
      case "item-add":
        itemModal();
        break;
      case "telemetry-12v":
        telemetryModal("12v");
        break;
      case "telemetry-add":
        telemetryModal("full");
        break;
      case "edit-fuel":
        fuelModal(fuels().find((x) => String(x.id) === String(id)));
        break;
      case "edit-item":
        itemModal(items().find((x) => String(x.id) === String(id)));
        break;
      case "item-details":
        itemDetails(id);
        break;
      case "edit-service":
        serviceModal(null, services().find((x) => String(x.id) === String(id)));
        break;
      case "jump-fuel-review":
        state.fuelTypeFilter = "REVIEW";
        setView("fuel");
        break;
      case "jump-service-review":
        state.historyReviewOnly = true;
        setView("maintenance", { maintTab: "history" });
        break;
      case "jump-doc-review":
        state.docReviewOnly = true;
        setView("documents");
        break;
      case "jump-doc-deadlines":
        state.docDeadlinesOnly = true;
        setView("documents");
        break;
      case "approve-fuel":
      case "approve-service":
      case "approve-document": {
        const collection = {
          "approve-fuel": "fuel",
          "approve-service": "services",
          "approve-document": "documents",
        }[act];
        try {
          await request(`/ui/${collection}/${id}`, {
            method: "PATCH",
            body: JSON.stringify({ needs_review: false }),
          });
          toast("Entry confirmed");
          await load(true);
        } catch (e) {
          toast(e.message, true);
        }
        break;
      }
      case "delete-fuel":
      case "delete-item":
      case "delete-document":
      case "delete-service":
      case "delete-telemetry": {
        const [collection, label] = {
          "delete-fuel": ["fuel", "fill-up"],
          "delete-item": ["items", "maintenance item"],
          "delete-service": ["services", "service record"],
          "delete-document": ["documents", "document entry"],
          "delete-telemetry": ["telemetry", "telemetry snapshot"],
        }[act];
        if (!confirm(`Delete this ${label}? This cannot be undone.`)) return;
        try {
          await request(`/ui/${collection}/${id}`, { method: "DELETE" });
          toast(`${label[0].toUpperCase() + label.slice(1)} deleted`);
          await load(true);
        } catch (e) {
          toast(e.message, true);
        }
        break;
      }
      case "backup-download":
        try {
          const b = await request("/ui/backup");
          const blob = new Blob([JSON.stringify(b, null, 2)], { type: "application/json" });
          download(blob, `yarisu-backup-${todayISO()}.json`);
          toast("Backup downloaded");
        } catch (e) {
          toast(e.message, true);
        }
        break;
      case "backup-restore":
        $("#restore-file").click();
        break;
      case "fuel-export":
        download(new Blob([fuelCsv()], { type: "text/csv" }), `yarisu-fuel-${todayISO()}.csv`);
        break;
      case "history-export":
        download(new Blob([historyCsv()], { type: "text/csv" }), `yarisu-services-${todayISO()}.csv`);
        break;
    }
  }

  function download(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function csvCell(v) {
    return `"${String(v ?? "").replaceAll('"', '""')}"`;
  }

  function fuelCsv() {
    return [
      "date,fuel_type,odometer_km,litres,total_eur,unit_price_eur,full_tank,paperless_doc_id,notes",
      ...fuelFiltered().map((x) =>
        [
          x.date,
          x.fuel_type || x.fuel,
          x.odometer_km,
          x.litres,
          x.total_eur,
          x.unit_price_eur,
          x.full_tank,
          x.paperless_doc_id,
          x.notes,
        ]
          .map(csvCell)
          .join(","),
      ),
    ].join("\n");
  }

  function historyCsv() {
    return [
      "date,valid_from,valid_until,item_name,odometer_km,cost_eur,paperless_doc_id,needs_review,notes",
      ...filteredHistory().map((x) =>
        [
          x.date,
          x.valid_from,
          x.valid_until,
          x.item_name || itemName(x.item_id),
          x.odometer_km,
          x.total_eur ?? x.cost_eur,
          x.paperless_doc_id,
          x.needs_review,
          x.notes,
        ]
          .map(csvCell)
          .join(","),
      ),
    ].join("\n");
  }

  function wire() {
    document.addEventListener("click", (e) => {
      const actEl = e.target.closest("[data-action]");
      if (actEl) {
        e.preventDefault();
        action(actEl.dataset.action, actEl.dataset.id);
        return;
      }
      const viewEl = e.target.closest("[data-view]");
      if (viewEl) {
        e.preventDefault();
        setView(viewEl.dataset.view);
        return;
      }
      const maintTabEl = e.target.closest("[data-maint-tab]");
      if (maintTabEl) {
        setView("maintenance", { maintTab: maintTabEl.dataset.maintTab });
        return;
      }
      const winEl = e.target.closest("[data-window]");
      if (winEl) {
        state.fuelWindow = winEl.dataset.window;
        render();
        return;
      }
      const fuelFilterEl = e.target.closest("[data-fuel-filter]");
      if (fuelFilterEl) {
        state.fuelTypeFilter = fuelFilterEl.dataset.fuelFilter;
        $$("[data-fuel-filter]").forEach((b) =>
          b.classList.toggle("active", b.dataset.fuelFilter === state.fuelTypeFilter),
        );
        updateFuelTableInPlace();
        return;
      }
      const catEl = e.target.closest("[data-category]");
      if (catEl) {
        state.itemCategory = catEl.dataset.category;
        $$("[data-category]").forEach((b) =>
          b.classList.toggle("active", b.dataset.category === state.itemCategory),
        );
        updateItemsTableInPlace();
        return;
      }
      const itemStatusEl = e.target.closest("[data-item-status]");
      if (itemStatusEl) {
        state.itemStatus = itemStatusEl.dataset.itemStatus;
        $$("[data-item-status]").forEach((b) =>
          b.classList.toggle("active", b.dataset.itemStatus === state.itemStatus),
        );
        updateItemsTableInPlace();
        return;
      }
      const histReviewEl = e.target.closest("[data-history-review]");
      if (histReviewEl) {
        state.historyReviewOnly = !state.historyReviewOnly;
        histReviewEl.classList.toggle("active", state.historyReviewOnly);
        updateHistoryTableInPlace();
        return;
      }
      const docScopeEl = e.target.closest("[data-doc-scope]");
      if (docScopeEl) {
        state.docScope = docScopeEl.dataset.docScope;
        $$("[data-doc-scope]").forEach((b) =>
          b.classList.toggle("active", b.dataset.docScope === state.docScope),
        );
        updateDocumentsInPlace();
        return;
      }
      const docReviewEl = e.target.closest("[data-doc-review]");
      if (docReviewEl) {
        state.docReviewOnly = !state.docReviewOnly;
        docReviewEl.classList.toggle("active", state.docReviewOnly);
        updateDocumentsInPlace();
        return;
      }
      const docDeadlinesEl = e.target.closest("[data-doc-deadlines]");
      if (docDeadlinesEl) {
        state.docDeadlinesOnly = !state.docDeadlinesOnly;
        docDeadlinesEl.classList.toggle("active", state.docDeadlinesOnly);
        updateDocumentsInPlace();
        return;
      }
      const telMetricEl = e.target.closest("[data-tel-metric]");
      if (telMetricEl) {
        state.telemetryMetric = telMetricEl.dataset.telMetric;
        render();
      }
    });

    $("#refresh-btn").onclick = () => load();

    $("#restore-file").onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const payload = JSON.parse(await f.text());
        if (!confirm("Restore this backup? Current vehicle data will be replaced.")) return;
        await request("/ui/backup", { method: "POST", body: JSON.stringify(payload) });
        toast("Backup restored");
        await load(true);
      } catch (err) {
        toast(`Restore failed: ${err.message}`, true);
      } finally {
        e.target.value = "";
      }
    };

    window.addEventListener("hashchange", () => {
      const parsed = parseHash(location.hash);
      if (parsed.view !== state.view || (parsed.maintTab && parsed.maintTab !== state.maintTab)) {
        setView(parsed.view, parsed.maintTab ? { maintTab: parsed.maintTab } : {});
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    wire();
    const initial = parseHash(location.hash);
    state.view = initial.view;
    if (initial.maintTab) state.maintTab = initial.maintTab;
    load();
  });
})();
