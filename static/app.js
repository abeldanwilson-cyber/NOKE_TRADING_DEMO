// static/app.js — Single-page frontend logic for NOKE Markets.

const GATE_LABELS = {
  price_data_ok: "NSE Price Data",
  min_trading_days_ok: "200+ Trading Days",
  signal_agreement_ok: "Signal Agreement",
  gemini_ok: "AI Synthesis",
  evidence_confidence_ok: "Evidence >= 0.60",
};

/**
 * Format an INR number with Indian/standard grouping and two decimal places.
 * @param {number|null|undefined} val
 * @returns {string}
 */
function formatInr(val) {
  if (typeof val !== "number" || Number.isNaN(val)) {
    return "—";
  }
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Toggle visibility on a DOM element using the `.hidden` utility class.
 * @param {HTMLElement} el
 * @param {boolean} visible
 */
function setVisible(el, visible) {
  el.classList.toggle("hidden", !visible);
}

/**
 * Replace all children of a `<ul>` element with plain-text `<li>` items.
 * @param {HTMLUListElement} listEl
 * @param {string[]} items
 */
function populateList(listEl, items) {
  listEl.innerHTML = "";
  for (const text of items) {
    const li = document.createElement("li");
    li.textContent = text;
    listEl.appendChild(li);
  }
}

/**
 * Map a reliability `badge_color` value from the API to its CSS modifier class.
 * @param {string} badgeColor
 * @returns {string}
 */
function resolveBadgeClass(badgeColor) {
  if (badgeColor === "green") return "badge-green";
  if (badgeColor === "red") return "badge-red";
  return "badge-amber";
}

/**
 * Render the five reliability gate status chips.
 * @param {HTMLElement} container
 * @param {Record<string, boolean>} gates
 */
function renderGates(container, gates) {
  container.innerHTML = "";
  if (!gates) return;
  for (const [key, label] of Object.entries(GATE_LABELS)) {
    if (!(key in gates)) continue;
    const passed = Boolean(gates[key]);
    const span = document.createElement("span");
    span.className = `gate-chip ${passed ? "gate-pass" : "gate-fail"}`;
    span.textContent = `${passed ? "✓" : "✕"} ${label}`;
    container.appendChild(span);
  }
}

/**
 * Resolve the inline SVG line color to match the reliability verdict.
 * @param {string|undefined} verdict
 * @returns {string}
 */
function resolveChartStrokeColor(verdict) {
  if (verdict === "Bullish") return "#34d399";
  if (verdict === "Bearish") return "#f87171";
  return "#60a5fa";
}

/**
 * Create an SVG element in the SVG XML namespace with attributes.
 * @param {string} tag
 * @param {Record<string, string|number>} attrs
 * @returns {SVGElement}
 */
function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Format compact INR labels for chart axis ticks.
 * @param {number} val
 * @returns {string}
 */
function formatAxisInr(val) {
  const decimals = val >= 1000 ? 0 : 2;
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

/**
 * Render the responsive zero-dependency inline SVG 1-year NSE price chart.
 * Hides the chart container when `priceSeries` is empty.
 * @param {Array<{date: string, close: number}>|null|undefined} priceSeries
 * @param {string|undefined} verdict
 */
function renderPriceChart(priceSeries, verdict) {
  const box = document.getElementById("price-chart-box");
  const svg = document.getElementById("price-chart-svg");
  const tooltip = document.getElementById("price-chart-tooltip");
  const meta = document.getElementById("price-chart-meta");

  svg.innerHTML = "";
  setVisible(tooltip, false);

  if (!Array.isArray(priceSeries) || priceSeries.length < 2) {
    setVisible(box, false);
    return;
  }

  const W = 800;
  const H = 200;
  const padLeft = 68;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = W - padLeft - padRight;
  const plotH = H - padTop - padBottom;

  const closes = priceSeries.map((pt) => Number(pt.close));
  let minVal = Math.min(...closes);
  let maxVal = Math.max(...closes);
  if (maxVal === minVal) {
    minVal -= 1;
    maxVal += 1;
  }
  const span = maxVal - minVal;
  const strokeColor = resolveChartStrokeColor(verdict);

  const first = priceSeries[0];
  const last = priceSeries[priceSeries.length - 1];
  meta.textContent = `${first.date} to ${last.date} (${priceSeries.length} sessions)`;

  // Subtle vertical fill gradient under the price line
  const defs = createSvgEl("defs");
  const grad = createSvgEl("linearGradient", {
    id: "nokePriceAreaGrad",
    x1: "0",
    y1: "0",
    x2: "0",
    y2: "1",
  });
  grad.appendChild(createSvgEl("stop", { offset: "0%", "stop-color": strokeColor, "stop-opacity": "0.18" }));
  grad.appendChild(createSvgEl("stop", { offset: "100%", "stop-color": strokeColor, "stop-opacity": "0" }));
  defs.appendChild(grad);
  svg.appendChild(defs);

  // Subtle horizontal gridlines with min / mid / max INR labels
  const gridLevels = [
    { frac: 0, val: maxVal },
    { frac: 0.5, val: minVal + span / 2 },
    { frac: 1, val: minVal },
  ];
  for (const level of gridLevels) {
    const y = padTop + level.frac * plotH;
    svg.appendChild(
      createSvgEl("line", {
        x1: padLeft,
        y1: y.toFixed(1),
        x2: padLeft + plotW,
        y2: y.toFixed(1),
        stroke: "#233044",
        "stroke-width": 1,
        "stroke-dasharray": level.frac === 1 ? "none" : "3 4",
      })
    );
    const label = createSvgEl("text", {
      x: padLeft - 8,
      y: (y + 3.5).toFixed(1),
      "text-anchor": "end",
      fill: "#8b9bb0",
      "font-size": 11,
    });
    label.textContent = formatAxisInr(level.val);
    svg.appendChild(label);
  }

  // Compute screen coordinates for each trading session
  const n = priceSeries.length;
  const coords = priceSeries.map((pt, idx) => {
    const x = padLeft + (idx / (n - 1)) * plotW;
    const y = padTop + ((maxVal - Number(pt.close)) / span) * plotH;
    return { x, y, date: pt.date, close: Number(pt.close) };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(2)},${c.y.toFixed(2)}`)
    .join(" ");
  const baselineY = (padTop + plotH).toFixed(2);
  const areaPath = `${linePath} L${coords[n - 1].x.toFixed(2)},${baselineY} L${coords[0].x.toFixed(2)},${baselineY} Z`;

  svg.appendChild(createSvgEl("path", { d: areaPath, fill: "url(#nokePriceAreaGrad)" }));
  svg.appendChild(
    createSvgEl("path", {
      d: linePath,
      fill: "none",
      stroke: strokeColor,
      "stroke-width": 2,
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    })
  );

  // Start and end date labels along the bottom axis
  const startLabel = createSvgEl("text", {
    x: padLeft,
    y: H - 6,
    "text-anchor": "start",
    fill: "#8b9bb0",
    "font-size": 11,
  });
  startLabel.textContent = first.date;
  svg.appendChild(startLabel);

  const endLabel = createSvgEl("text", {
    x: padLeft + plotW,
    y: H - 6,
    "text-anchor": "end",
    fill: "#8b9bb0",
    "font-size": 11,
  });
  endLabel.textContent = last.date;
  svg.appendChild(endLabel);

  // Hover crosshair and active marker dot
  const hoverLine = createSvgEl("line", {
    x1: padLeft,
    y1: padTop,
    x2: padLeft,
    y2: padTop + plotH,
    stroke: "#8b9bb0",
    "stroke-width": 1,
    "stroke-dasharray": "3 3",
    opacity: 0,
  });
  const hoverDot = createSvgEl("circle", {
    cx: padLeft,
    cy: padTop,
    r: 4,
    fill: strokeColor,
    stroke: "#0a0e14",
    "stroke-width": 2,
    opacity: 0,
  });
  svg.appendChild(hoverLine);
  svg.appendChild(hoverDot);

  // Transparent pointer capture rect over the plot area
  const hitArea = createSvgEl("rect", {
    x: padLeft,
    y: padTop,
    width: plotW,
    height: plotH,
    fill: "transparent",
    style: "cursor: crosshair;",
  });

  const updateHover = (clientX) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const svgX = ((clientX - rect.left) / rect.width) * W;
    const clampedX = Math.max(padLeft, Math.min(padLeft + plotW, svgX));
    const idx = Math.round(((clampedX - padLeft) / plotW) * (n - 1));
    const pt = coords[Math.max(0, Math.min(n - 1, idx))];

    hoverLine.setAttribute("x1", pt.x.toFixed(2));
    hoverLine.setAttribute("x2", pt.x.toFixed(2));
    hoverLine.setAttribute("opacity", "0.75");
    hoverDot.setAttribute("cx", pt.x.toFixed(2));
    hoverDot.setAttribute("cy", pt.y.toFixed(2));
    hoverDot.setAttribute("opacity", "1");

    tooltip.textContent = "";
    const dateSpan = document.createElement("span");
    dateSpan.className = "price-chart-tooltip-date";
    dateSpan.textContent = pt.date;
    const priceSpan = document.createElement("span");
    priceSpan.className = "price-chart-tooltip-price";
    priceSpan.textContent = formatInr(pt.close);
    tooltip.append(dateSpan, priceSpan);
    setVisible(tooltip, true);

    const relPx = (pt.x / W) * rect.width;
    const tipW = tooltip.offsetWidth || 150;
    const leftPx = Math.max(4, Math.min(rect.width - tipW - 4, relPx - tipW / 2));
    tooltip.style.left = `${leftPx}px`;
  };

  const clearHover = () => {
    hoverLine.setAttribute("opacity", "0");
    hoverDot.setAttribute("opacity", "0");
    setVisible(tooltip, false);
  };

  hitArea.addEventListener("mousemove", (ev) => updateHover(ev.clientX));
  hitArea.addEventListener("mouseleave", clearHover);
  hitArea.addEventListener(
    "touchstart",
    (ev) => {
      if (ev.touches && ev.touches[0]) updateHover(ev.touches[0].clientX);
    },
    { passive: true }
  );
  hitArea.addEventListener(
    "touchmove",
    (ev) => {
      if (ev.touches && ev.touches[0]) updateHover(ev.touches[0].clientX);
    },
    { passive: true }
  );
  hitArea.addEventListener("touchend", clearHover);

  svg.appendChild(hitArea);
  setVisible(box, true);
}

/**
 * Render the 6-indicator technical signal table.
 * @param {object|null} signals
 */
function renderSignalsTable(signals) {
  const card = document.getElementById("signals-card");
  const tbody = document.getElementById("signal-table-body");
  const summaryMeta = document.getElementById("signals-summary-meta");

  if (!signals || !Array.isArray(signals.items)) {
    setVisible(card, false);
    return;
  }

  tbody.innerHTML = "";
  for (const item of signals.items) {
    const tr = document.createElement("tr");

    const tdLabel = document.createElement("td");
    tdLabel.textContent = item.label;

    const tdVal = document.createElement("td");
    tdVal.textContent = item.formatted_value;

    const tdVote = document.createElement("td");
    const pill = document.createElement("span");
    const voteKey = ["bullish", "bearish", "neutral"].includes(item.vote)
      ? item.vote
      : "neutral";
    pill.className = `vote-pill vote-${voteKey}`;
    pill.textContent = voteKey;
    tdVote.appendChild(pill);

    const tdDetail = document.createElement("td");
    tdDetail.textContent = item.detail;

    tr.append(tdLabel, tdVal, tdVote, tdDetail);
    tbody.appendChild(tr);
  }

  const counts = signals.vote_counts || {};
  const agreePct =
    typeof signals.agreement_score === "number"
      ? `${Math.round(signals.agreement_score * 100)}%`
      : "—";
  summaryMeta.textContent = `Bullish: ${counts.bullish ?? 0} · Bearish: ${
    counts.bearish ?? 0
  } · Neutral: ${counts.neutral ?? 0} · Agreement: ${agreePct}`;

  setVisible(card, true);
}

/**
 * Render the four plain-language research sections, search-availability note, and web citations.
 * @param {object|null} sections
 * @param {object|null} research
 * @param {string|null} searchNote
 */
function renderResearchSections(sections, research, searchNote) {
  const grid = document.getElementById("sections-grid");
  const unavailable = document.getElementById("sections-unavailable");
  const modelCaption = document.getElementById("model-caption");
  const searchNoteBanner = document.getElementById("search-note-banner");
  const searchNoteText = document.getElementById("search-note-text");
  const sourcesWrap = document.getElementById("sources-wrap");
  const sourcesList = document.getElementById("sources-list");

  if (searchNote) {
    searchNoteText.textContent = searchNote;
    setVisible(searchNoteBanner, true);
  } else {
    setVisible(searchNoteBanner, false);
  }

  if (!sections) {
    setVisible(grid, false);
    setVisible(unavailable, true);
    setVisible(sourcesWrap, false);
    modelCaption.textContent = "";
    return;
  }

  document.getElementById("sec-price-action").textContent = sections.price_action || "—";
  const fundEl = document.getElementById("sec-fundamentals");
  const fundText = sections.fundamentals || "Unavailable right now";
  fundEl.textContent = fundText;
  fundEl.classList.toggle("text-muted-italic", fundText === "Unavailable right now");
  document.getElementById("sec-risks").textContent = sections.risks || "—";
  document.getElementById("sec-outlook").textContent = sections.outlook || "—";

  modelCaption.textContent =
    research && research.model_used ? `Synthesized with ${research.model_used}` : "";

  setVisible(unavailable, false);
  setVisible(grid, true);

  const sources = research && Array.isArray(research.sources) ? research.sources : [];
  sourcesList.innerHTML = "";
  if (sources.length > 0) {
    for (const src of sources) {
      if (!src.url) continue;
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = src.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = src.title || src.url;
      li.appendChild(a);
      sourcesList.appendChild(li);
    }
    setVisible(sourcesWrap, sourcesList.children.length > 0);
  } else {
    setVisible(sourcesWrap, false);
  }
}

/**
 * Render the full `/api/analyze` response payload into the UI.
 * @param {object} data
 */
function renderAnalysisPayload(data) {
  const wrapper = document.getElementById("results-wrapper");
  const errorBanner = document.getElementById("error-banner");
  const errorMsg = document.getElementById("error-message");

  if (data.error) {
    errorMsg.textContent = data.error;
    setVisible(errorBanner, true);
  } else {
    setVisible(errorBanner, false);
  }

  document.getElementById("result-stock-heading").textContent = data.symbol || "—";
  document.getElementById("result-nse-code").textContent = data.nse_symbol || "—";
  document.getElementById("result-company-name").textContent = data.company_name || "";

  const rel = data.reliability || {};
  const badge = document.getElementById("reliability-badge");
  badge.textContent = rel.verdict || "No reliable signal";
  badge.className = `reliability-badge ${resolveBadgeClass(rel.badge_color)}`;

  const agreementPct =
    typeof rel.signal_agreement === "number"
      ? `${Math.round(rel.signal_agreement * 100)}%`
      : null;

  const confCaption = document.getElementById("verdict-confidence");
  if (agreementPct !== null) {
    confCaption.textContent = `Signal agreement ${agreementPct}`;
  } else {
    confCaption.textContent = "Evidence gate triggered";
  }

  // Market summary strip
  const md = data.market_data;
  const priceStrip = document.getElementById("price-summary-strip");
  if (md) {
    document.getElementById("metric-close").textContent = formatInr(md.latest_close);
    const dayEl = document.getElementById("metric-day-change");
    if (typeof md.day_change_pct === "number") {
      const sign = md.day_change_pct > 0 ? "+" : "";
      dayEl.textContent = `${sign}${md.day_change_pct.toFixed(2)}%`;
      dayEl.className = `metric-value ${md.day_change_pct >= 0 ? "text-pos" : "text-neg"}`;
    } else {
      dayEl.textContent = "—";
      dayEl.className = "metric-value";
    }
    document.getElementById("metric-range").textContent = `${formatInr(md.low_1y)} – ${formatInr(
      md.high_1y
    )}`;
    document.getElementById("metric-days").textContent = `${md.trading_days} days`;
    document.getElementById("metric-agreement").textContent = agreementPct ?? "—";
    document.getElementById("metric-evidence-conf").textContent =
      typeof rel.evidence_confidence === "number"
        ? rel.evidence_confidence.toFixed(2)
        : "Unavailable";
    setVisible(priceStrip, true);
  } else {
    setVisible(priceStrip, false);
  }

  renderPriceChart(data.price_series, rel.verdict);
  renderGates(document.getElementById("gates-row"), rel.gates);

  // Blocking & supporting lists
  const blockingBox = document.getElementById("blocking-reasons-box");
  const blockingItems = Array.isArray(rel.blocking_reasons) ? rel.blocking_reasons : [];
  if (blockingItems.length > 0) {
    populateList(document.getElementById("blocking-reasons-list"), blockingItems);
    setVisible(blockingBox, true);
  } else {
    setVisible(blockingBox, false);
  }

  const supportingBox = document.getElementById("supporting-evidence-box");
  const supportingItems = Array.isArray(rel.supporting_evidence) ? rel.supporting_evidence : [];
  if (supportingItems.length > 0) {
    populateList(document.getElementById("supporting-evidence-list"), supportingItems);
    setVisible(supportingBox, true);
  } else {
    setVisible(supportingBox, false);
  }

  renderResearchSections(data.sections, data.research, data.search_note || null);
  renderSignalsTable(data.signals);

  setVisible(wrapper, true);
}

/**
 * Reset all four live progress step indicators back to pending state.
 */
function resetProgressSteps() {
  for (const el of document.querySelectorAll("#progress-steps .progress-step")) {
    el.className = "progress-step step-pending";
    const icon = el.querySelector(".step-icon");
    if (icon) icon.textContent = "○";
  }
}

/**
 * Update a single live progress step indicator (`pending`, `active`, `done`, `skipped`, `error`).
 * @param {string} stepKey
 * @param {string} status
 */
function updateProgressStep(stepKey, status) {
  const el = document.querySelector(`#progress-steps .progress-step[data-step="${stepKey}"]`);
  if (!el) return;
  const icon = el.querySelector(".step-icon");
  const iconMap = {
    pending: "○",
    active: "●",
    done: "✓",
    skipped: "–",
    error: "✕",
  };
  el.className = `progress-step step-${status}`;
  if (icon) {
    icon.textContent = iconMap[status] || "○";
  }
}

/**
 * Parse a single SSE frame into `{ event, data }` and dispatch progress/result handlers.
 * @param {string} frame
 * @param {{ onProgress: Function, onResult: Function, onError: Function }} handlers
 */
function dispatchSseFrame(frame, handlers) {
  const lines = frame.split(/\r?\n/);
  let eventName = "message";
  const dataLines = [];
  for (const line of lines) {
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length === 0) return;

  let parsed = null;
  try {
    parsed = JSON.parse(dataLines.join("\n"));
  } catch {
    return;
  }

  if (eventName === "progress" && parsed.step) {
    handlers.onProgress(parsed.step, parsed.status || "active");
  } else if (eventName === "result") {
    handlers.onResult(parsed);
  } else if (eventName === "error") {
    handlers.onError(parsed.detail || "Analysis stream failed.");
  }
}

/**
 * Stream `/api/analyze/stream` for `rawSymbol`, updating live progress steps and rendering the result.
 * @param {string} rawSymbol
 */
async function runAnalysis(rawSymbol) {
  const trimmed = (rawSymbol || "").trim().toUpperCase();
  const errorBanner = document.getElementById("error-banner");
  const errorMsg = document.getElementById("error-message");
  const loadingCard = document.getElementById("loading-state");
  const resultsWrapper = document.getElementById("results-wrapper");
  const analyzeBtn = document.getElementById("analyze-btn");

  if (!trimmed) {
    errorMsg.textContent = "Please enter an NSE stock symbol (for example: TCS, INFY, or RELIANCE).";
    setVisible(errorBanner, true);
    setVisible(resultsWrapper, false);
    return;
  }

  document.getElementById("loading-symbol").textContent = trimmed;
  resetProgressSteps();
  analyzeBtn.disabled = true;
  setVisible(errorBanner, false);
  setVisible(resultsWrapper, false);
  setVisible(loadingCard, true);

  try {
    const resp = await fetch(`/api/analyze/stream?symbol=${encodeURIComponent(trimmed)}`);

    if (!resp.ok) {
      const payload = await resp.json().catch(() => null);
      const detail =
        (payload && (payload.detail || payload.error)) ||
        `Request failed with HTTP ${resp.status}.`;
      errorMsg.textContent = detail;
      setVisible(errorBanner, true);
      return;
    }

    if (!resp.body) {
      const fallbackResp = await fetch(`/api/analyze?symbol=${encodeURIComponent(trimmed)}`);
      const fallbackData = await fallbackResp.json();
      renderAnalysisPayload(fallbackData);
      return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalPayload = null;
    let streamError = null;

    const handlers = {
      onProgress: (step, status) => updateProgressStep(step, status),
      onResult: (payload) => {
        finalPayload = payload;
      },
      onError: (msg) => {
        streamError = msg;
      },
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() || "";
      for (const frame of frames) {
        if (frame.trim()) {
          dispatchSseFrame(frame, handlers);
        }
      }
    }

    if (buffer.trim()) {
      dispatchSseFrame(buffer, handlers);
    }

    if (streamError) {
      errorMsg.textContent = streamError;
      setVisible(errorBanner, true);
    } else if (finalPayload) {
      renderAnalysisPayload(finalPayload);
    } else {
      errorMsg.textContent = "Analysis stream ended unexpectedly without returning a result.";
      setVisible(errorBanner, true);
    }
  } catch (networkErr) {
    errorMsg.textContent = `Network error while contacting NOKE Markets backend: ${networkErr.message}`;
    setVisible(errorBanner, true);
  } finally {
    setVisible(loadingCard, false);
    analyzeBtn.disabled = false;
  }
}

/**
 * Attach event listeners for the search form and quick-select NSE symbol chips.
 */
function initApp() {
  const form = document.getElementById("analyze-form");
  const input = document.getElementById("symbol-input");

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    runAnalysis(input.value);
  });

  for (const chip of document.querySelectorAll(".chip-btn")) {
    chip.addEventListener("click", () => {
      const sym = chip.getAttribute("data-symbol") || "";
      input.value = sym;
      runAnalysis(sym);
    });
  }
}

document.addEventListener("DOMContentLoaded", initApp);
