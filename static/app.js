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

  const confCaption = document.getElementById("verdict-confidence");
  if (rel.is_reliable && typeof rel.confidence === "number") {
    confCaption.textContent = `Consistency score: ${Math.round(rel.confidence * 100)}%`;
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
    document.getElementById("metric-agreement").textContent =
      typeof rel.signal_agreement === "number"
        ? `${Math.round(rel.signal_agreement * 100)}%`
        : "—";
    document.getElementById("metric-evidence-conf").textContent =
      typeof rel.evidence_confidence === "number"
        ? rel.evidence_confidence.toFixed(2)
        : "Unavailable";
    setVisible(priceStrip, true);
  } else {
    setVisible(priceStrip, false);
  }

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
