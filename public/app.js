/* Yarisu browser UI. All writes are same-origin requests so Authentik owns browser auth. */
(() => {
  "use strict";
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const state = {
    data: null,
    view: location.hash.slice(1) || "dashboard",
    garageTab: "items",
    fuelWindow: "90d",
    category: "ALL",
    query: "",
  };
  const chartConfigs = new Map();
  customElements.define("yarisu-chart", class extends HTMLElement {
    mount(config) {
      this.chart = new window.Chart(this.querySelector("canvas"), config);
    }

    disconnectedCallback() {
      this.chart?.destroy();
    }
  });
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
  const fmt = (v, digits = 0) =>
    num(v) === null
      ? "—"
      : Number(v).toLocaleString(undefined, {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        });
  const euro = (v, d = 2) => (num(v) === null ? "—" : `€${fmt(v, d)}`);
  const todayISO = () => new Date().toISOString().slice(0, 10);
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
  const data = () => state.data || {};
  const arr = (key) => (Array.isArray(data()[key]) ? data()[key] : []);
  const vehicle = () => data().vehicle || {};
  const dashboard = () => data().dashboard || {};
  const items = () => data().maintenance_items || data().items || [];
  const maintenance = () =>
    dashboard().maintenance ||
    items().map((i) => ({ ...i, status: "unknown", progress_pct: null }));
  const itemRecord = (id) => items().find((i) => String(i.id) === String(id));
  const statusItem = (id) =>
    maintenance().find((i) => String(i.id) === String(id)) ||
    itemRecord(id) ||
    {};
  const services = () => data().services || [];
  const fuels = () => data().fuel || data().fuel_logs || [];
  const telemetry = () => data().telemetry || [];
  const itemName = (id) =>
    items().find((i) => String(i.id) === String(id))?.name || "Service";
  const toast = (message, error = false) => {
    const t = document.createElement("div");
    t.className = "toast" + (error ? " error" : "");
    t.textContent = message;
    $("#toast-root").append(t);
    setTimeout(() => t.remove(), 3400);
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
    if (!silent)
      $("#app-content").innerHTML =
        '<div class="loading"><span class="spinner"></span>Loading your garage…</div>';
    try {
      state.data = await request("/ui/data");
      render();
    } catch (e) {
      $("#app-content").innerHTML =
        `<div class="card section-card"><div class="eyebrow">Connection issue</div><h2 style="margin:0 0 7px">Couldn’t load your garage</h2><p class="helper">${escapeHtml(e.message)}. Check the connection and try again.</p><button class="btn btn-primary" id="retry">↻ Try again</button></div>`;
      $("#retry")?.addEventListener("click", () => load());
    }
  }
  function setView(view, tab) {
    state.view = view;
    if (view === "garage" && tab) state.garageTab = tab;
    location.hash = view;
    $$(".nav-link").forEach((b) =>
      b.classList.toggle("active", b.dataset.view === view),
    );
    $("#crumb-current").textContent =
      { dashboard: "Overview", fuel: "Fuel log", garage: "Items & history" }[
        view
      ] || "Overview";
    render();
    window.scrollTo(0, 0);
  }
  function header(title, desc, buttons = "") {
    return `<div class="page-heading"><div><div class="eyebrow">${title === "Overview" ? "VEHICLE OVERVIEW" : title === "Fuel log" ? "FUEL & SPEND" : "MAINTENANCE JOURNAL"}</div><h1>${title}</h1><p>${desc}</p></div><div class="actions">${buttons}</div></div>`;
  }
  function btn(label, action, cls = "btn", icon = "") {
    return `<button class="${cls}" data-action="${action}">${icon ? `<span>${icon}</span>` : ""}${label}</button>`;
  }
  function metric(label, value, meta, icon, color = "green", metaClass = "") {
    return `<div class="card metric-card"><div class="metric-top"><span class="metric-label">${label}</span><span class="metric-icon ${color}">${icon}</span></div><div class="metric-value">${value}</div><div class="metric-meta ${metaClass}">${meta}</div></div>`;
  }
  function statusCounts() {
    const a = dashboard().status_counts || dashboard().counts || {};
    if (Object.keys(a).length)
      return {
        overdue: a.overdue || 0,
        soon: a.soon || 0,
        ok: a.ok || 0,
        unknown: a.unknown || 0,
      };
    const ss = maintenance().map(statusFor);
    return {
      overdue: ss.filter((x) => x.status === "overdue").length,
      soon: ss.filter((x) => x.status === "soon").length,
      ok: ss.filter((x) => x.status === "ok").length,
      unknown: ss.filter((x) => x.status === "unknown").length,
    };
  }
  function statusFor(i) {
    const from = i.status || i.due_status || i.urgency;
    if (from) {
      let s = String(from).toLowerCase();
      if (s.includes("over"))
        return {
          status: "overdue",
          pct: num(i.progress_pct ?? i.percent_due) ?? 100,
        };
      if (s.includes("soon") || s.includes("due"))
        return {
          status: "soon",
          pct: num(i.progress_pct ?? i.percent_due) ?? 85,
        };
      if (s === "ok" || s.includes("good"))
        return { status: "ok", pct: num(i.progress_pct ?? i.percent_due) ?? 0 };
      return { status: "unknown", pct: 0 };
    }
    const p = num(i.progress_pct ?? i.percent_due ?? i.due_pct);
    if (p === null) return { status: "unknown", pct: 0 };
    return { status: p >= 100 ? "overdue" : p >= 80 ? "soon" : "ok", pct: p };
  }
  function dueText(i, s) {
    let km = num(i.remaining_km ?? i.km_remaining),
      days = num(i.remaining_days ?? i.days_remaining);
    const ageKm = num(i.age_km),
      ageMonths = num(i.age_months);
    const kmInterval = num(i.interval_km),
      monthInterval = num(i.interval_months);
    if (km === null && ageKm !== null && kmInterval !== null)
      km = kmInterval - ageKm;
    if (days === null && ageMonths !== null && monthInterval !== null)
      days = (monthInterval - ageMonths) * 30.44;
    if (s.status === "unknown") return "History unknown";
    const kmPct = num(i.dimensions_pct?.km),
      monthPct = num(i.dimensions_pct?.months);
    const useKm =
      km !== null && (monthPct === null || (kmPct ?? 0) >= monthPct);
    if (s.status === "overdue")
      return useKm
        ? `${fmt(Math.abs(km))} km overdue`
        : days !== null
          ? `${fmt(Math.abs(days))} days overdue`
          : "Overdue";
    if (useKm) return `${fmt(Math.max(0, km))} km left`;
    if (days !== null) return `${fmt(Math.max(0, days))} days left`;
    return s.status === "soon" ? "Due soon" : "On track";
  }
  function progress(i, s) {
    return `<div><div class="progress-track"><div class="progress-fill ${s.status === "overdue" ? "over" : s.status === "soon" ? "warn" : s.status === "unknown" ? "unknown" : ""}" style="width:${Math.max(3, Math.min(100, s.pct))}%"></div></div><div class="progress-caption"><span>${s.status === "unknown" ? "No baseline" : `${fmt(s.pct)}% interval`}</span><span>${i.age_km != null ? `${fmt(i.age_km)} km ago` : i.last_service?.date ? dateFmt(i.last_service.date) : ""}</span></div></div>`;
  }
  function maintenanceRows(list = maintenance(), limit = 6) {
    const sorted = [...list]
      .sort((a, b) => {
        const rank = { overdue: 0, soon: 1, unknown: 2, ok: 3 };
        return (
          rank[statusFor(a).status] - rank[statusFor(b).status] ||
          String(a.name).localeCompare(String(b.name))
        );
      })
      .slice(0, limit);
    if (!sorted.length)
      return '<div class="empty-state">No maintenance items yet. Add an item to start tracking service.</div>';
    return sorted
      .map((i) => {
        const s = statusFor(i);
        return `<div class="maint-row"><div><div class="maint-name">${escapeHtml(i.name)}</div><div class="maint-category">${escapeHtml(i.category || "MAINTENANCE")}</div></div>${progress(i, s)}<div class="due-status ${s.status}">${escapeHtml(dueText(i, s))}</div><button class="row-action" data-action="service" data-id="${escapeHtml(i.id)}">+ Log</button></div>`;
      })
      .join("");
  }
  function latestTelemetry() {
    const d = dashboard().latest_telemetry || dashboard().telemetry_latest;
    return d || telemetry()[0] || null;
  }
  function dtcs(t) {
    const codes = [...(t?.active_dtcs || []), ...(t?.pending_dtcs || [])];
    return codes.map((x) =>
      typeof x === "string" ? x : x.code || x.id || JSON.stringify(x),
    );
  }
  function snapshot() {
    const t = latestTelemetry();
    if (!t)
      return `<div class="card section-card"><div class="section-title"><div><h2>Latest OBD snapshot</h2><p>Live picture from your last upload</p></div><span class="metric-icon blue">⌁</span></div><div class="empty-state" style="padding:16px">No telemetry uploaded yet. Add a snapshot or import a CSV.</div></div>`;
    const fields = [
      [
        "12V BATTERY",
        t.aux_battery_voltage_v ?? t.battery_voltage_v ?? t.voltage,
        " V",
      ],
      ["COOLANT", t.coolant_temp_c ?? t.engine_coolant_temp_c, "°C"],
      ["LTFT", t.ltft_pct ?? t.ltft, "%"],
      ["HV BATTERY", t.hv_battery_temp_c ?? t.hv_temp_c, "°C"],
    ];
    return `<div class="card section-card"><div class="section-title"><div><h2>Latest OBD snapshot</h2><p>${dateFmt(t.timestamp || t.date)} · ${escapeHtml(t.source || "OBD upload")}</p></div><button class="link-button" data-action="telemetry">View log ↗</button></div><div class="snapshot-grid">${fields.map(([l, v, u]) => `<div class="snapshot-stat"><small>${l}</small><b>${v == null ? "—" : `${fmt(v, 1)}${u}`}</b></div>`).join("")}</div><div class="snapshot-time">${t.odometer_km ? `${fmt(t.odometer_km)} km odometer` : ""}</div></div>`;
  }
  function costValue(window) {
    const costs = dashboard().blended_cost || {};
    const key = window === "all" ? "all_time" : window;
    return num(costs[key]?.eur_per_100km);
  }
  const dayMs = 86400000;
  const chartMonth = new Intl.DateTimeFormat(undefined, {
    month: "short", year: "numeric", timeZone: "UTC",
  });
  const chartDay = new Intl.DateTimeFormat(undefined, {
    day: "numeric", month: "short", timeZone: "UTC",
  });
  const periodLabel = (period) => chartMonth.format(new Date(period + "-01"));
  function chartBounds() {
    if (state.fuelWindow === "all") return {};
    const max = Date.parse(dashboard().as_of_date || todayISO()) / dayMs;
    return { min: max - (state.fuelWindow === "30d" ? 30 : 90), max };
  }
  function chartColor(token) {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  }
  function chartMarkup(id, label, config, columns, rows) {
    chartConfigs.set(id, config);
    const headers = columns.map((column) => `<th scope="col">${escapeHtml(column)}</th>`).join("");
    const cells = rows.map(([date, ...values]) =>
      `<tr><th scope="row">${escapeHtml(date)}</th>${values.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`,
    ).join("");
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
  function spendChart() {
    const key = state.fuelWindow === "all" ? "all_time" : state.fuelWindow;
    const series = dashboard().series?.monthly_spend_by_window?.[key] || [];
    if (!series.length)
      return '<div class="empty-state">No spending recorded in this period.</div>';
    const bounds = chartBounds();
    const recorded = new Map(series.map((row) => [row.period, row]));
    const periods = [];
    const end = new Date(bounds.max == null ? series.at(-1).period + "-01" : bounds.max * dayMs);
    const start = new Date(bounds.min == null ? series[0].period + "-01" : bounds.min * dayMs);
    start.setUTCDate(1);
    for (const month = new Date(start); month <= end; month.setUTCMonth(month.getUTCMonth() + 1)) {
      periods.push(month.toISOString().slice(0, 7));
    }
    const months = periods.map(periodLabel);
    const fuel = periods.map((period) => recorded.get(period)?.fuel_eur ?? 0);
    const maintenance = periods.map((period) => recorded.get(period)?.maintenance_eur ?? 0);
    return chartMarkup("monthly-spend-chart", "Monthly fuel and maintenance spending in euros", {
      type: "bar",
      data: {
        labels: months,
        datasets: [
          { label: "Fuel", data: fuel, backgroundColor: chartColor("--chart-fuel") },
          { label: "Maintenance", data: maintenance, backgroundColor: chartColor("--chart-maintenance") },
        ],
      },
      options: chartOptions({
        x: { grid: { display: false }, ticks: { maxRotation: 0 } },
        y: { beginAtZero: true, ticks: { callback: (value) => euro(value, Number.isInteger(value) ? 0 : 2) } },
      }, {
        legend: { position: "bottom", labels: { boxWidth: 12, boxHeight: 12 } },
        tooltip: { mode: "index", intersect: false, callbacks: {
          label: ({ dataset, parsed }) => `${dataset.label}: ${euro(parsed.y)}`,
        } },
      }),
    }, ["Month", "Fuel", "Maintenance"], months.map((month, i) => [
      month, euro(fuel[i]), euro(maintenance[i]),
    ]));
  }
  function spendSummary() {
    const series = dashboard().series || {};
    const monthKey = (dashboard().as_of_date || todayISO()).slice(0, 7);
    const month = (series.monthly_spend || []).find(
      (x) => x.period === monthKey,
    );
    const year = (series.yearly_spend || []).find(
      (x) => x.period === monthKey.slice(0, 4),
    );
    const cell = (label, row) =>
      `<div class="spend-cell"><small>${label}</small><b>${row ? euro((num(row.fuel_eur) || 0) + (num(row.maintenance_eur) || 0)) : "—"}</b><span>Fuel ${row ? euro(row.fuel_eur) : "—"} · Service ${row ? euro(row.maintenance_eur) : "—"}</span></div>`;
    return `<div class="spend-summary">${cell("THIS MONTH", month)}${cell("THIS YEAR", year)}</div>`;
  }
  function renderDashboard() {
    const v = vehicle(),
      c = statusCounts(),
      d = dashboard(),
      t = latestTelemetry();
    const codes = dtcs(t),
      odo = v.odometer_km ?? d.odometer_km;
    const lastGpl = d.consumption?.gpl?.latest;
    let buttons =
      btn("Log fill-up", "fuel-add", "btn btn-primary", "＋") +
      btn("Log service", "service-select", "btn", "＋");
    const cost = costValue(state.fuelWindow);
    return `${header("Overview", "A clear picture of your Yaris, from the next service to every litre.", buttons)}${codes.length ? `<div class="dtc-banner"><span class="dtc-symbol">!</span><div><b>Diagnostic trouble codes detected</b><br><span>${escapeHtml(codes.join(" · "))}${t?.pending_dtcs?.length ? " · Pending" : ""}</span></div><button class="link-button" style="margin-left:auto" data-action="telemetry">Review snapshot ↗</button></div>` : ""}<div class="grid metric-grid">${metric("ODOMETER", `${fmt(odo)} <span style="font:500 11px system-ui;letter-spacing:0">km</span>`, "Update reading", "↗", "blue")}${metric("NEEDS ATTENTION", String(c.overdue + c.soon), `${c.overdue} overdue · ${c.soon} due soon`, "!", "red", c.overdue ? "alert" : "")}${metric("FUEL COST / 100 KM", cost === null ? "—" : euro(cost), `Blended · ${state.fuelWindow === "30d" ? "30 days" : state.fuelWindow === "90d" ? "90 days" : "all time"}`, "€", "green")}${metric("LATEST GPL CONSUMPTION", lastGpl ? `${fmt(lastGpl.l_per_100km, 1)} <span style="font:500 11px system-ui">L/100 km</span>` : "—", lastGpl ? `${dateFmt(lastGpl.end_date)} · full-to-full run` : "Add fill-ups to calculate", "◉", "amber")}</div><div class="grid overview-grid"><div class="card section-card"><div class="section-title"><div><h2>Maintenance priorities</h2><p>Your next items, ranked by urgency</p></div><div class="status-pills"><span class="status-pill pill-red">${c.overdue} overdue</span><span class="status-pill pill-amber">${c.soon} soon</span><span class="status-pill pill-green">${c.ok} on track</span><span class="status-pill pill-neutral">${c.unknown} unknown</span></div></div><div class="maintenance-list">${maintenanceRows(maintenance(), 7)}</div><div style="text-align:right;padding-top:10px"><button class="link-button" data-view="garage">All maintenance items ↗</button></div></div><div class="right-column"><div class="card section-card fuel-summary"><div class="section-title"><div><h2>Fuel cost trend</h2><p>Monthly fuel and maintenance spend</p></div><div class="cost-switch"><button data-window="30d" aria-pressed="${state.fuelWindow === "30d"}" class="${state.fuelWindow === "30d" ? "active" : ""}">30D</button><button data-window="90d" aria-pressed="${state.fuelWindow === "90d"}" class="${state.fuelWindow === "90d" ? "active" : ""}">90D</button><button data-window="all" aria-pressed="${state.fuelWindow === "all"}" class="${state.fuelWindow === "all" ? "active" : ""}">ALL</button></div></div><div class="cost-main"><div><span class="cost-value">${cost === null ? "—" : euro(cost)}</span><span class="cost-unit">/ 100 km</span></div><span class="cost-window">${state.fuelWindow === "30d" ? "last 30 days" : state.fuelWindow === "90d" ? "last 90 days" : "all time"}</span></div>${spendChart()}${spendSummary()}<div class="chart-links"><button class="link-button" style="margin-left:auto" data-view="fuel">Fuel details ↗</button></div></div><div class="card section-card alert-card ${c.overdue ? "critical" : ""}"><p class="alert-title">${c.overdue ? "Current maintenance focus" : "Maintenance baseline"}</p><p class="alert-text">${(() => {
      const oil = maintenance().find((i) => /oil/i.test(i.name || ""));
      const last = oil?.last_service;
      const km = num(oil?.last_service_odometer_km);
      const kmDate = oil?.last_service_odometer_date;
      const note = (oil?.notes || "")
        .replace(/\s*Last done at [^.]+\.?/i, "")
        .trim();
      const reading = km === null ? "" : ` Last recorded odometer: ${fmt(km)} km${kmDate ? ` on ${dateFmt(kmDate)}` : ""}.`;
      const date = last?.date && last.date !== kmDate ? ` Latest dated service: ${dateFmt(last.date)}.` : "";
      return last
        ? `${escapeHtml(oil.name)}: ${escapeHtml(dueText(oil, statusFor(oil)).toLowerCase())}.${reading}${date} ${escapeHtml(note)}`
        : "Service history is unknown for several items. Add records to establish accurate due dates.";
    })()}</p><button class="link-button" data-action="service-select">Log a service →</button></div></div></div><div class="grid bottom-grid"><div class="card section-card"><div class="section-title"><div><h2>Vehicle at a glance</h2><p>2021 Toyota Yaris MK4 Hybrid · XP210</p></div><button class="link-button" data-action="edit-vehicle">Edit odometer</button></div><div class="snapshot-grid"><div class="snapshot-stat"><small>ENGINE</small><b>1.5L Hybrid</b></div><div class="snapshot-stat"><small>GPL TANK</small><b>${fmt(v.gpl_tank_litres ?? 36)} L</b></div><div class="snapshot-stat"><small>PETROL TANK</small><b>${fmt(v.petrol_tank_litres ?? 36)} L</b></div><div class="snapshot-stat"><small>OIL SERVICE AGE</small><b>${(() => {
      const oil = maintenance().find((i) => /oil/i.test(i.name || ""));
      const age = num(oil?.age_km);
      return age === null ? "Unknown" : `${fmt(age)} km`;
    })()}</b></div></div></div>${snapshot()}</div>`;
  }
  function fuelFiltered() {
    let list = [...fuels()];
    if (state.query)
      list = list.filter((x) =>
        JSON.stringify(x).toLowerCase().includes(state.query.toLowerCase()),
      );
    return list.sort((a, b) =>
      String(b.date || "").localeCompare(String(a.date || "")),
    );
  }
  function fuelRow(x, interval, duplicate) {
    const type = String(x.fuel_type || x.fuel || "GPL");
    const key = /petrol|benzina/i.test(type) ? "petrol" : "gpl";
    const efficiency = interval ? `${fmt(interval.l_per_100km, 1)} L/100 km` : "—";
    return `<tr><td>${dateFmt(x.date)}</td><td><span class="fuel-type"><i class="fuel-dot ${key === "petrol" ? "petrol" : ""}"></i>${escapeHtml(type.toUpperCase())}</span>${duplicate ? '<span class="needs-review" title="Matching fill-up already counted" style="margin-left:7px">Duplicate</span>' : x.needs_review ? '<span class="needs-review" style="margin-left:7px">Review</span>' : ""}</td><td>${fmt(x.odometer_km)} km</td><td>${fmt(x.litres, 2)} L${x.full_tank ? '<span class="pill-neutral status-pill" style="margin-left:6px">FULL</span>' : ""}</td><td>${euro(x.total_eur)}</td><td>${euro(x.unit_price_eur, 3)}/L</td><td>${efficiency}</td><td><div class="table-actions">${x.paperless_doc_id ? `<a class="table-action" title="Paperless document" href="${escapeHtml(paperlessUrl(x.paperless_doc_id))}" target="_blank" rel="noopener">↗</a>` : ""}<button class="table-action" data-action="edit-fuel" data-id="${escapeHtml(x.id)}" title="Edit">✎</button><button class="table-action" data-action="delete-fuel" data-id="${escapeHtml(x.id)}" title="Delete">×</button></div></td></tr>`;
  }
  function paperlessUrl(id) {
    const base = data().settings?.paperless_base_url || "";
    return base
      ? `${base.replace(/\/$/, "")}/documents/${encodeURIComponent(id)}/details`
      : "#";
  }
  function renderFuel() {
    const list = fuelFiltered(),
      d = dashboard(),
      cost = costValue(state.fuelWindow);
    const latest = d.consumption?.gpl?.latest;
    const intervals = new Map(
      Object.values(d.consumption || {}).flatMap(({ intervals }) =>
        intervals.map((run) => [run.end_record_id, run]),
      ),
    );
    const duplicates = new Set(d.duplicate_fuel_ids);
    return `${header("Fuel log", "Every fill-up in one place, with clear costs and real-world efficiency.", btn("Add fill-up", "fuel-add", "btn btn-primary", "＋"))}<div class="grid metric-grid fuel-metrics">${metric("BLENDED COST", cost === null ? "—" : euro(cost), cost === null ? "Needs two different odometer readings" : "Fuel spend per 100 km", "€", "green")}${metric("FUEL THIS MONTH", euro((d.series?.monthly_spend || []).find((x) => x.period === (d.as_of_date || todayISO()).slice(0, 7))?.fuel_eur), "GPL + petrol spend", "↗", "amber")}${metric("LAST GPL RUN", latest ? `${fmt(latest.l_per_100km, 1)} L/100 km` : "—", latest ? dateFmt(latest.end_date) : "Add full-tank fill-ups", "◉", "blue")}</div><div class="card chart-card" style="margin-bottom:14px"><div class="section-title"><div><h2>Efficiency & running cost</h2><p>Compare blended cost and GPL tank efficiency</p></div><select class="select-small" id="fuel-window" aria-label="Chart date range"><option value="90d">Last 90 days</option><option value="30d">Last 30 days</option><option value="all">All time</option></select></div>${`<div class="grid split-grid trend-pair">${trendChart("blended-cost-chart", "Blended cost", d.series?.blended_cost, "eur_per_100km", "date", "€/100 km", 30)}${trendChart("gpl-consumption-chart", "GPL consumption", d.series?.gpl_consumption, "l_per_100km", "end_date", "L/100 km", 90)}</div>`}</div><div class="card table-card fuel-history"><div class="table-toolbar"><div><div class="section-title" style="margin:0"><div><h2>Fill-up history</h2><p>${list.length} records · newest first${duplicates.size ? " · duplicate fills count once in totals" : ""}</p></div></div></div><div class="actions"><input id="fuel-search" class="search-field" placeholder="Search records…" value="${escapeHtml(state.query)}"><button class="btn btn-sm" data-action="fuel-export">↓ Export CSV</button></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Fuel</th><th>Odometer</th><th>Quantity</th><th>Total</th><th>Unit price</th><th>Consumption</th><th></th></tr></thead><tbody>${list.length ? list.map((row) => fuelRow(row, intervals.get(row.id), duplicates.has(row.id))).join("") : '<tr><td colspan="8"><div class="empty-state">No fill-ups yet. Add your first one to start tracking cost and efficiency.</div></td></tr>'}</tbody></table></div></div>`;
  }
  function trendChart(id, title, rows = [], valueKey, dateKey, unit, gapDays) {
    const bounds = chartBounds();
    const points = rows.map((row) => ({
      x: Date.parse(row[dateKey]) / dayMs,
      y: num(row[valueKey]),
    })).filter(({ x }) => Number.isFinite(x) && x >= (bounds.min ?? -Infinity) && x <= (bounds.max ?? Infinity));
    const measured = points.filter(({ y }) => y !== null);
    const subtitle = id === "blended-cost-chart" ? " · Rolling 30 days" : "";
    const heading = `<div class="section-title"><div><h2>${title}</h2><p>${unit}${subtitle}</p></div></div>`;
    if (!measured.length)
      return `<div class="card chart-card">${heading}<div class="empty-state">No calculated values in this period.</div></div>`;
    const first = measured[0];
    const latest = measured.at(-1);
    const span = (bounds.max ?? latest.x) - (bounds.min ?? first.x);
    const timeline = span > 120 ? chartMonth : chartDay;
    const pointsWithGaps = [];
    for (const point of points) {
      const previous = pointsWithGaps.at(-1);
      if (previous && point.x - previous.x > gapDays)
        pointsWithGaps.push({ x: (previous.x + point.x) / 2, y: null });
      pointsWithGaps.push(point);
    }
    const settings = {
      type: "line",
      data: {
        datasets: [{
          label: title,
          data: pointsWithGaps,
          borderColor: chartColor("--chart-fuel"),
          backgroundColor: chartColor("--chart-fuel"),
          borderWidth: 2,
          pointRadius: 3,
          pointHoverRadius: 5,
          clip: 5,
          spanGaps: false,
        }],
      },
      options: chartOptions({
        x: { type: "linear", ...bounds, grid: { display: false }, ticks: {
          maxTicksLimit: 5, maxRotation: 0, precision: 0,
          callback: (value) => timeline.format(value * dayMs),
        } },
        y: { beginAtZero: true, ticks: { maxTicksLimit: 5 } },
      }, {
        legend: { display: false },
        tooltip: { mode: "nearest", axis: "x", intersect: false, callbacks: {
          title: ([item]) => dateFmt(new Date(item.parsed.x * dayMs).toISOString().slice(0, 10)),
          label: ({ parsed }) => `${fmt(parsed.y, 2)} ${unit}`,
        } },
      }),
    };
    const pointDate = (point) => dateFmt(new Date(point.x * dayMs).toISOString().slice(0, 10));
    const chart = chartMarkup(id, `${title} in ${unit}`, settings, ["Date", unit],
      measured.map((point) => [pointDate(point), fmt(point.y, 2)]));
    return `<div class="card chart-card">${heading}${chart}<div class="chart-latest">Latest <b>${fmt(latest.y, 2)} ${unit}</b> on ${pointDate(latest)}</div></div>`;
  }
  function renderGarage() {
    const tabs = [
      ["items", "Items"],
      ["history", "Service history"],
      ["telemetry", "Telemetry"],
      ["settings", "Settings & backup"],
    ];
    return `${header("Items & history", "Your maintenance plan, service records and vehicle health.")}<div class="subnav">${tabs.map(([k, l]) => `<button class="tab ${state.garageTab === k ? "active" : ""}" data-garage-tab="${k}">${l}</button>`).join("")}</div>${state.garageTab === "items" ? renderItems() : state.garageTab === "history" ? renderHistory() : state.garageTab === "telemetry" ? renderTelemetry() : renderSettings()}`;
  }
  function lastCompleted(item) {
    const km = num(item.last_service_odometer_km);
    const date = item.last_service?.date;
    if (km === null) return date ? dateFmt(date) : '<span class="muted">Unknown</span>';
    const sameService = date && date === item.last_service_odometer_date;
    return `${fmt(km)} km${date ? `<div class="muted">${sameService ? "" : "Latest dated service "}${dateFmt(date)}</div>` : ""}`;
  }
  function renderItems() {
    const cats = [
      "ALL",
      ...new Set(
        items().map((i) => String(i.category || "OTHER").toUpperCase()),
      ),
    ];
    const list = items().filter(
      (i) =>
        (state.category === "ALL" ||
          String(i.category || "OTHER").toUpperCase() === state.category) &&
        (!state.query ||
          JSON.stringify(i).toLowerCase().includes(state.query.toLowerCase())),
    );
    return `<div class="table-toolbar card" style="margin-bottom:12px"><div class="filter-row">${cats.map((c) => `<button class="filter-chip ${state.category === c ? "active" : ""}" data-category="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}</div><div class="actions"><input class="search-field" id="items-search" placeholder="Find an item…" value="${escapeHtml(state.query)}">${btn("New item", "item-add", "btn btn-primary", "＋")}</div></div><div class="card table-card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Maintenance item</th><th>Category</th><th>Interval</th><th>Last completed</th><th>Next due</th><th>Status</th><th></th></tr></thead><tbody>${
      list
        .map((i) => {
          const statusRow = statusItem(i.id),
            s = statusFor(statusRow);
          return `<tr><td>${escapeHtml(i.name)}${i.notes ? `<div class="muted" style="font-size:9px;font-weight:400;margin-top:3px">${escapeHtml(i.notes)}</div>` : ""}</td><td>${escapeHtml(i.category || "—")}</td><td>${i.interval_km ? `${fmt(i.interval_km)} km` : ""}${i.interval_km && i.interval_months ? " · " : ""}${i.interval_months ? `${fmt(i.interval_months)} mo` : ""}${!i.interval_km && !i.interval_months ? "—" : ""}</td><td>${lastCompleted(statusRow)}</td><td>${escapeHtml(dueText(statusRow, s))}</td><td><span class="status-pill ${s.status === "overdue" ? "pill-red" : s.status === "soon" ? "pill-amber" : s.status === "ok" ? "pill-green" : "pill-neutral"}">${s.status.toUpperCase()}</span></td><td><div class="table-actions"><button class="table-action" data-action="item-details" data-id="${escapeHtml(i.id)}" title="Item details and service history" aria-label="Details for ${escapeHtml(i.name)}">ⓘ</button><button class="table-action" data-action="service" data-id="${escapeHtml(i.id)}" title="Log service">＋</button><button class="table-action" data-action="edit-item" data-id="${escapeHtml(i.id)}" title="Edit">✎</button><button class="table-action" data-action="delete-item" data-id="${escapeHtml(i.id)}" title="Delete">×</button></div></td></tr>`;
        })
        .join("") ||
      '<tr><td colspan="7"><div class="empty-state">No items match this filter.</div></td></tr>'
    }</tbody></table></div></div>`;
  }
  function renderHistory() {
    const list = [...services()].sort((a, b) =>
      String(b.date || "").localeCompare(String(a.date || "")),
    );
    return `<div class="actions" style="justify-content:flex-end;margin-bottom:12px">${btn("Log service", "service-select", "btn btn-primary", "＋")}</div><div class="card table-card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Service</th><th>Odometer</th><th>Cost</th><th>Notes</th><th>Source</th><th></th></tr></thead><tbody>${list.map((x) => `<tr><td>${dateFmt(x.date)}${x.needs_review ? '<div><span class="needs-review">Needs review</span></div>' : ""}</td><td>${escapeHtml(x.item_name || itemName(x.item_id))}</td><td>${fmt(x.odometer_km)} km</td><td>${euro(x.total_eur ?? x.cost_eur)}</td><td>${escapeHtml(x.notes || "—")}</td><td>${x.paperless_doc_id ? `<a href="${escapeHtml(paperlessUrl(x.paperless_doc_id))}" target="_blank" rel="noopener" class="link-button">Invoice ↗</a>` : escapeHtml(x.source || "Manual")}</td><td><div class="table-actions"><button class="table-action" data-action="edit-service" data-id="${escapeHtml(x.id)}">✎</button><button class="table-action" data-action="delete-service" data-id="${escapeHtml(x.id)}">×</button></div></td></tr>`).join("") || '<tr><td colspan="7"><div class="empty-state">No service history yet. Your first maintenance record will appear here.</div></td></tr>'}</tbody></table></div></div>`;
  }
  function renderTelemetry() {
    const t = [...telemetry()].sort((a, b) =>
      String(b.recorded_at || b.timestamp || b.date || "").localeCompare(
        String(a.recorded_at || a.timestamp || a.date || ""),
      ),
    );
    return `<div class="grid split-grid" style="margin-bottom:14px">${snapshot()}<div class="card section-card"><div class="section-title"><div><h2>Import OBD data</h2><p>Upload a CSV export from your OBD logger</p></div><span class="metric-icon blue">⇧</span></div><p class="helper">CSV rows can include LTFT, STFT, 12V voltage, coolant temperature, HV battery readings and DTC codes. Available columns are detected from the header row.</p><label class="btn" for="telemetry-csv">Choose CSV file</label><input id="telemetry-csv" type="file" accept=".csv,text/csv" hidden><button class="btn btn-primary" data-action="telemetry-add" style="margin-left:6px">＋ Add snapshot</button><div id="csv-file-name" class="helper" style="margin-top:9px"></div></div></div><div class="card table-card"><div class="table-toolbar"><div><h2 style="font:700 13px system-ui;margin:0">Telemetry history</h2><p style="font-size:10px;color:var(--muted);margin:4px 0 0">${t.length} snapshots</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Time</th><th>Odometer</th><th>12V</th><th>Coolant</th><th>LTFT</th><th>HV SoC</th><th>DTCs</th><th>Source</th></tr></thead><tbody>${
      t
        .map(
          (x) =>
            `<tr><td>${dateFmt(x.timestamp || x.date)}</td><td>${fmt(x.odometer_km)} km</td><td>${x.aux_battery_v ? `${fmt(x.aux_battery_v, 1)} V` : "—"}</td><td>${x.coolant_temp_c ? `${fmt(x.coolant_temp_c, 1)} °C` : "—"}</td><td>${(x.ltft_pct ?? x.ltft) ? `${fmt(x.ltft_pct ?? x.ltft, 1)}%` : "—"}</td><td>${x.hv_soc_pct ? `${fmt(x.hv_soc_pct, 0)}%` : "—"}</td><td>${
              dtcs(x)
                .map(
                  (c) => `<span class="needs-review">${escapeHtml(c)}</span>`,
                )
                .join(" ") || "—"
            }</td><td>${escapeHtml(x.source || "OBD")}</td></tr>`,
        )
        .join("") ||
      '<tr><td colspan="8"><div class="empty-state">No snapshots yet. Import a CSV or add a reading manually.</div></td></tr>'
    }</tbody></table></div></div>`;
  }
  function renderSettings() {
    const s = data().settings || {},
      v = vehicle();
    return `<div class="settings-layout"><div class="card settings-card"><h2>Vehicle details</h2><p>Keep the baseline and odometer up to date.</p><form id="vehicle-form"><div class="form-grid"><div class="field"><label>Vehicle</label><input value="${escapeHtml(v.name || "Toyota Yaris MK4 Hybrid")}" name="name"></div><div class="field"><label>Model</label><input value="${escapeHtml(v.model || "XP210 · M15A-FXE")}" name="model"></div><div class="field"><label>Odometer (km)</label><input type="number" min="0" step="1" value="${escapeHtml(v.odometer_km || 177709)}" name="odometer_km" required></div><div class="field"><label>GPL tank (L)</label><input type="number" value="${escapeHtml(v.gpl_tank_litres || 36)}" name="gpl_tank_litres"></div><div class="field"><label>Petrol tank (L)</label><input type="number" value="${escapeHtml(v.petrol_tank_litres || 36)}" name="petrol_tank_litres"></div></div><div class="form-footer"><button class="btn btn-primary">Save vehicle</button></div></form><form id="settings-form" style="margin-top:14px"><div class="field"><label>Paperless base URL</label><input type="url" name="paperless_base_url" value="${escapeHtml(s.paperless_base_url || "")}" placeholder="https://paperless.example.com"></div><div class="form-footer"><button class="btn btn-primary">Save integration</button></div></form></div><div class="card settings-card"><h2>Backup & restore</h2><p>Take your complete car journal with you. Backups include vehicle, items, logs and settings.</p><div class="backup-row"><button class="btn btn-primary" data-action="backup-download">↓ Download JSON backup</button><button class="btn" data-action="backup-restore">↑ Restore backup</button></div><p class="helper" style="margin-top:14px">Restoring replaces the current vehicle data. Download a backup first if you need to keep a copy.</p></div><div class="card settings-card"><h2>API access</h2><p>Use a Bearer token to import receipts, service records, fuel fills, and telemetry.</p><a class="btn" href="/ui/openapi.json" target="_blank" rel="noopener">OpenAPI reference ↗</a></div><div class="card settings-card"><h2>About this vehicle</h2><p>Reference notes for the 1.5L M15A-FXE hybrid engine.</p><div class="helper" style="white-space:pre-line">${escapeHtml(v.notes || "")}</div></div></div>`;
  }
  function render() {
    if (!state.data) return;
    $$(".nav-link").forEach((b) =>
      b.classList.toggle("active", b.dataset.view === state.view),
    );
    $("#crumb-current").textContent =
      { dashboard: "Overview", fuel: "Fuel log", garage: "Items & history" }[
        state.view
      ] || "Overview";
    $("#today-label").textContent = new Date().toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    const c = $("#app-content");
    chartConfigs.clear();
    c.innerHTML =
      state.view === "dashboard"
        ? renderDashboard()
        : state.view === "fuel"
          ? renderFuel()
          : renderGarage();
    for (const [id, config] of chartConfigs) {
      const chart = document.getElementById(id);
      if (window.Chart) chart.mount(config);
      else chart.innerHTML = '<div class="empty-state">Couldn’t load the chart. The data is available below.</div>';
    }
    chartConfigs.clear();
    bindView();
  }
  function modal(title, body, submitLabel = "Save") {
    const root = $("#modal-root");
    root.innerHTML = `<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>${title}</h2><button class="modal-close" aria-label="Close">×</button></div><form id="modal-form"><div class="modal-body">${body}</div><div class="form-footer"><button type="button" class="btn modal-cancel">Cancel</button><button class="btn btn-primary" type="submit">${submitLabel}</button></div></form></div></div>`;
    root.querySelector(".modal-close").onclick = closeModal;
    root.querySelector(".modal-cancel").onclick = closeModal;
    root.querySelector(".modal-backdrop").addEventListener("click", (e) => {
      if (e.target.classList.contains("modal-backdrop")) closeModal();
    });
    return root.querySelector("#modal-form");
  }
  function closeModal() {
    $("#modal-root").innerHTML = "";
  }
  const field = (label, name, value = "", type = "text", extra = "") =>
    `<div class="field"><label>${label}</label><input name="${name}" type="${type}" value="${escapeHtml(value)}" ${extra}></div>`;
  const textarea = (label, name, value = "") =>
    `<div class="field wide"><label>${label}</label><textarea name="${name}">${escapeHtml(value)}</textarea></div>`;
  const selectField = (label, name, options, value) =>
    `<div class="field"><label>${label}</label><select name="${name}">${options.map(([v, l]) => `<option value="${v}" ${v === value ? "selected" : ""}>${l}</option>`).join("")}</select></div>`;
  async function submitForm(form, path, method = "POST", after = load) {
    const payload = Object.fromEntries(new FormData(form).entries());
    for (const k of Object.keys(payload)) {
      if (payload[k] === "") payload[k] = null;
      else if (
        [
          "odometer_km",
          "litres",
          "total_eur",
          "unit_price_eur",
          "cost_eur",
          "interval_km",
          "interval_months",
          "year",
          "gpl_tank_litres",
          "petrol_tank_litres",
          "paperless_doc_id",
          "aux_battery_v",
          "coolant_temp_c",
          "ltft_pct",
          "stft_pct",
          "hv_battery_soc_pct",
          "hv_battery_temp_c",
          "hv_battery_soh_pct",
          "engine_rpm",
          "trip_distance_km",
        ].includes(k)
      )
        payload[k] = Number(payload[k]);
    }
    if (form.elements.full_tank)
      payload.full_tank = form.elements.full_tank.checked;
    if (form.elements.needs_review)
      payload.needs_review = form.elements.needs_review.checked;
    try {
      await request(path, { method, body: JSON.stringify(payload) });
      closeModal();
      toast("Saved successfully");
      await after(true);
    } catch (e) {
      toast(e.message, true);
    }
  }
  function fuelModal(record) {
    const x = record || {};
    const form = modal(
      record ? "Edit fill-up" : "Add fill-up",
      `<div class="form-grid">${selectField(
        "Fuel type",
        "fuel_type",
        [
          ["GPL", "GPL"],
          ["PETROL", "Petrol"],
        ],
        String(x.fuel_type || x.fuel || "GPL")
          .toUpperCase()
          .includes("PETROL")
          ? "PETROL"
          : "GPL",
      )}${field("Date", "date", x.date || todayISO(), "date", "required")}${field("Odometer (km)", "odometer_km", x.odometer_km ?? vehicle().odometer_km, "number", 'min="0" step="1" required')}${field("Litres", "litres", x.litres, "number", 'min="0.01" step="0.01"')}${field("Total (€)", "total_eur", x.total_eur, "number", 'min="0" step="0.01"')}${field("Price per litre (€)", "unit_price_eur", x.unit_price_eur, "number", 'min="0" step="0.001"')}<div class="field wide"><label class="checkbox-line"><input type="checkbox" name="full_tank" ${x.full_tank !== false ? "checked" : ""}> This was a full tank</label><span class="field-hint">Efficiency is calculated between consecutive full tanks.</span></div>${field("Paperless document ID", "paperless_doc_id", x.paperless_doc_id)}${field("External ID (optional)", "external_id", x.external_id)}${textarea("Notes", "notes", x.notes || "")}${x.needs_review ? '<div class="field wide"><label class="checkbox-line"><input type="checkbox" name="needs_review"> Confirm reviewed entry</label></div>' : ""}</div>`,
    );
    const inputs = ["litres", "total_eur", "unit_price_eur"].map(
      (n) => form.elements[n],
    );
    inputs.forEach((input) =>
      input.addEventListener("input", () => {
        const values = Object.fromEntries(
            inputs.map((i) => [i.name, Number(i.value)]),
          ),
          filled = inputs.filter((i) => i.value !== "").length;
        if (filled < 2) return;
        const { litres: l, total_eur: t, unit_price_eur: p } = values;
        const target =
          input.name === "litres"
            ? t > 0
              ? "unit_price_eur"
              : "total_eur"
            : input.name === "total_eur"
              ? l > 0
                ? "unit_price_eur"
                : "litres"
              : l > 0
                ? "total_eur"
                : "litres";
        const result =
          target === "total_eur"
            ? l * p
            : target === "unit_price_eur"
              ? t / l
              : t / p;
        if (Number.isFinite(result) && result >= 0)
          form.elements[target].value = result.toFixed(
            target === "unit_price_eur" ? 3 : 2,
          );
      }),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      submitForm(
        form,
        record ? `/ui/fuel/${record.id}` : "/ui/fuel",
        record ? "PATCH" : "POST",
      );
    };
  }
  function serviceModal(itemId, record) {
    const x = record || {},
      sel = itemId || x.item_id || items()[0]?.id;
    const opts = items().map((i) => [String(i.id), i.name]);
    const form = modal(
      record ? "Edit service" : "Log service",
      `<div class="form-grid">${selectField("Maintenance item", "item_id", opts, String(sel ?? ""))}${field("Date", "date", x.date || todayISO(), "date", "required")}${field("Odometer (km)", "odometer_km", x.odometer_km ?? vehicle().odometer_km, "number", 'min="0" step="1" required')}${field("Total cost (€)", "cost_eur", x.cost_eur, "number", 'min="0" step="0.01"')}${field("Paperless document ID", "paperless_doc_id", x.paperless_doc_id)}${field("External ID (optional)", "external_id", x.external_id)}${textarea("Notes", "notes", x.notes || "")}${x.needs_review ? '<div class="field wide"><label class="checkbox-line"><input type="checkbox" name="needs_review"> Confirm reviewed entry</label></div>' : ""}</div>`,
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      submitForm(
        form,
        record ? `/ui/services/${record.id}` : "/ui/services",
        record ? "PATCH" : "POST",
      );
    };
  }
  function itemDetails(id) {
    const item = itemRecord(id);
    if (!item) return;
    const rows = services()
      .filter(
        (x) => String(x.item_id) === String(id) || x.item_name === item.name,
      )
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    const body = `<div class="detail-spec"><span class="status-pill pill-neutral">${escapeHtml(item.category || "OTHER")}</span><p>${item.interval_km ? `${fmt(item.interval_km)} km` : ""}${item.interval_km && item.interval_months ? " · " : ""}${item.interval_months ? `${fmt(item.interval_months)} months` : ""}</p><p>${escapeHtml(item.notes || "No specification notes yet.")}</p></div><h3 class="detail-subtitle">Service history</h3>${rows.length ? `<div class="item-history">${rows.map((x) => `<div class="item-history-row"><div><b>${dateFmt(x.date)}</b><small>${fmt(x.odometer_km)} km · ${euro(x.cost_eur)}</small><p>${escapeHtml(x.notes || "")}</p></div>${x.paperless_doc_id ? `<a class="link-button" href="${escapeHtml(paperlessUrl(x.paperless_doc_id))}" target="_blank" rel="noopener">Invoice ↗</a>` : ""}</div>`).join("")}</div>` : `<div class="empty-state">No service history recorded for this item.</div>`}`;
    modal(item.name, body, "Done");
    const form = $("#modal-form");
    form.onsubmit = (e) => {
      e.preventDefault();
      closeModal();
    };
  }
  function itemModal(record) {
    const x = record || {};
    const form = modal(
      record ? "Edit maintenance item" : "Add maintenance item",
      `<div class="form-grid">${field("Item name", "name", x.name, "text", "required")}${selectField(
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
      )}${field("Interval (km)", "interval_km", x.interval_km, "number", 'min="1" step="1"')}${field("Interval (months)", "interval_months", x.interval_months, "number", 'min="1" step="1"')}${textarea("Specifications & notes", "notes", x.notes || "")}</div>`,
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      submitForm(
        form,
        record ? `/ui/items/${record.id}` : "/ui/items",
        record ? "PATCH" : "POST",
      );
    };
  }
  function telemetryModal() {
    const form = modal(
      "Add telemetry snapshot",
      `<div class="form-grid">${field("Recorded at", "timestamp", new Date().toISOString().slice(0, 16), "datetime-local")}${field("Odometer (km)", "odometer_km", vehicle().odometer_km, "number", 'min="0"')}${field("12V battery (V)", "aux_battery_v", "", "number", 'step="0.01"')}${field("Coolant temperature (°C)", "coolant_temp_c", "", "number", 'step="0.1"')}${field("LTFT (%)", "ltft_pct", "", "number", 'step="0.1"')}${field("STFT (%)", "stft_pct", "", "number", 'step="0.1"')}${field("HV battery SoC (%)", "hv_soc_pct", "", "number", 'step="1"')}${field("HV battery temperature (°C)", "hv_temp_c", "", "number", 'step="0.1"')}${textarea("Active DTCs (comma separated)", "active_dtcs", "")}${textarea("Pending DTCs (comma separated)", "pending_dtcs", "")}</div>`,
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      const p = Object.fromEntries(new FormData(form));
      [
        "odometer_km",
        "aux_battery_v",
        "coolant_temp_c",
        "ltft_pct",
        "stft_pct",
        "hv_soc_pct",
        "hv_temp_c",
      ].forEach((k) => (p[k] = p[k] ? Number(p[k]) : null));
      ["active_dtcs", "pending_dtcs"].forEach(
        (k) =>
          (p[k] = (p[k] || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)),
      );
      request("/ui/telemetry", { method: "POST", body: JSON.stringify(p) })
        .then(() => {
          closeModal();
          toast("Snapshot added");
          load(true);
        })
        .catch((e) => toast(e.message, true));
    };
  }
  function bindView() {
    $$("[data-view]").forEach(
      (b) => (b.onclick = () => setView(b.dataset.view)),
    );
    $$("[data-garage-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          state.garageTab = b.dataset.garageTab;
          render();
        }),
    );
    $$("[data-garage-target]").forEach(
      (b) => (b.onclick = () => setView("garage", b.dataset.garageTarget)),
    );
    $$("[data-category]").forEach(
      (b) =>
        (b.onclick = () => {
          state.category = b.dataset.category;
          render();
        }),
    );
    $$("[data-window]").forEach(
      (b) =>
        (b.onclick = () => {
          const focused = document.activeElement === b;
          state.fuelWindow = b.dataset.window;
          render();
          if (focused) $(`[data-window="${state.fuelWindow}"]`).focus();
        }),
    );
    const fs = $("#fuel-search");
    if (fs)
      fs.oninput = () => {
        state.query = fs.value;
        const cursor = fs.selectionStart;
        render();
        const e = $("#fuel-search");
        e.focus();
        e.setSelectionRange(cursor, cursor);
      };
    const is = $("#items-search");
    if (is)
      is.oninput = () => {
        state.query = is.value;
        const cursor = is.selectionStart;
        render();
        const e = $("#items-search");
        e.focus();
        e.setSelectionRange(cursor, cursor);
      };
    $("#fuel-window") &&
      (($("#fuel-window").value = state.fuelWindow),
      ($("#fuel-window").onchange = (e) => {
        const focused = document.activeElement === e.target;
        state.fuelWindow = e.target.value;
        render();
        if (focused) $("#fuel-window").focus();
      }));
    $("#telemetry-csv")?.addEventListener("change", (e) => {
      const f = e.target.files[0];
      if (!f) return;
      $("#csv-file-name").textContent = f.name;
      f.text()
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
        .catch((err) => toast(err.message, true));
    });
    $("#vehicle-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      submitForm(e.currentTarget, "/ui/vehicle", "PATCH");
    });
    $("#settings-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      submitForm(e.currentTarget, "/ui/settings", "PATCH");
    });
    $$("[data-action]").forEach(
      (b) => (b.onclick = () => action(b.dataset.action, b.dataset.id)),
    );
  }
  async function action(act, id) {
    switch (act) {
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
      case "telemetry-add":
        telemetryModal();
        break;
      case "telemetry":
        state.view = "garage";
        state.garageTab = "telemetry";
        location.hash = "garage";
        render();
        break;
      case "edit-vehicle":
        setView("garage", "settings");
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
      case "edit-service": {
        const x = services().find((x) => String(x.id) === String(id));
        serviceModal(null, x);
        break;
      }
      case "delete-fuel":
      case "delete-item":
      case "delete-service": {
        const kind = act.split("-")[1],
          label = {
            fuel: "fill-up",
            item: "maintenance item",
            service: "service record",
          }[kind];
        if (!confirm(`Delete this ${label}? This cannot be undone.`)) return;
        try {
          await request(
            `/ui/${kind === "item" ? "items" : kind === "service" ? "services" : "fuel"}/${id}`,
            { method: "DELETE" },
          );
          toast(`${label[0].toUpperCase() + label.slice(1)} deleted`);
          load(true);
        } catch (e) {
          toast(e.message, true);
        }
        break;
      }
      case "backup-download":
        try {
          let b = await request("/ui/backup");
          const blob = new Blob([JSON.stringify(b, null, 2)], {
            type: "application/json",
          });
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
        download(
          new Blob([fuelCsv()], { type: "text/csv" }),
          `yarisu-fuel-${todayISO()}.csv`,
        );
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
  function fuelCsv() {
    const q = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    return [
      "date,fuel_type,odometer_km,litres,total_eur,unit_price_eur,full_tank,notes",
      ...fuelFiltered().map((x) =>
        [
          x.date,
          x.fuel_type || x.fuel,
          x.odometer_km,
          x.litres,
          x.total_eur,
          x.unit_price_eur,
          x.full_tank,
          x.notes,
        ]
          .map(q)
          .join(","),
      ),
    ].join("\n");
  }
  function wire() {
    document.addEventListener("click", (e) => {
      const nav = e.target.closest("[data-view]");
      if (nav) {
        e.preventDefault();
        setView(nav.dataset.view);
      }
    });
    $("#refresh-btn").onclick = () => load();
    $("#restore-file").onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const payload = JSON.parse(await f.text());
        if (
          !confirm(
            "Restore this backup? Current vehicle data will be replaced.",
          )
        )
          return;
        await request("/ui/backup", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        toast("Backup restored");
        await load(true);
      } catch (err) {
        toast(`Restore failed: ${err.message}`, true);
      } finally {
        e.target.value = "";
      }
    };
    window.addEventListener("hashchange", () => {
      const v = location.hash.slice(1);
      if (["dashboard", "fuel", "garage"].includes(v)) setView(v);
    });
  }
  document.addEventListener("DOMContentLoaded", () => {
    wire();
    if (["dashboard", "fuel", "garage"].includes(state.view))
      setView(state.view);
    else setView("dashboard");
    load();
  });
})();
