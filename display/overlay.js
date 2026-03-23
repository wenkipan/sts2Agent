const params = new URLSearchParams(window.location.search);

const maxItems = clampInt(params.get("max"), 120, 20, 1000);
const trimChars = clampInt(params.get("trim"), 460, 80, 6000);
const autoScroll = (params.get("autoscroll") ?? "1") !== "0";
const markdownEnabled = (params.get("md") ?? "1") !== "0";
const enabledCategories = parseCategories(params.get("show") ?? "think,text,tool,result,meta");
const wsUrl =
  params.get("ws") ??
  `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws`;
const layoutEnabled = (params.get("layout") ?? "1") !== "0";
const layoutStorageKey = "sts2_overlay_layout_v1";
const minPanelWidth = clampInt(params.get("minw"), 360, 260, 1600);
const minPanelHeight = clampInt(params.get("minh"), 220, 160, 1200);

const overlayRoot = document.getElementById("overlay-root");
const headerEl = document.getElementById("overlay-header");
const resetButton = document.getElementById("layout-reset");
const resizeSe = document.getElementById("resize-se");
const resizeE = document.getElementById("resize-e");
const resizeS = document.getElementById("resize-s");
const feed = document.getElementById("feed");
const statusEl = document.getElementById("status");
const sourceEl = document.getElementById("source");

let ws = null;
let reconnectAttempt = 0;

function clampInt(raw, fallback, min, max) {
  const n = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseCategories(raw) {
  return new Set(
    String(raw)
      .split(",")
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );
}

function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function readLayoutFromDom() {
  const rect = overlayRoot.getBoundingClientRect();
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

function normalizeLayout(layout) {
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const width = Math.max(minPanelWidth, Math.min(layout.width, viewportW));
  const height = Math.max(minPanelHeight, Math.min(layout.height, viewportH));
  const left = Math.max(0, Math.min(layout.left, viewportW - width));
  const top = Math.max(0, Math.min(layout.top, viewportH - height));
  return { left, top, width, height };
}

function applyLayout(layout, persist = true) {
  const fixed = normalizeLayout(layout);
  overlayRoot.style.left = `${fixed.left}px`;
  overlayRoot.style.top = `${fixed.top}px`;
  overlayRoot.style.width = `${fixed.width}px`;
  overlayRoot.style.height = `${fixed.height}px`;
  overlayRoot.style.right = "auto";
  overlayRoot.style.bottom = "auto";
  if (persist) {
    try {
      localStorage.setItem(layoutStorageKey, JSON.stringify(fixed));
    } catch {
      // ignore storage failures
    }
  }
}

function loadSavedLayout() {
  try {
    const raw = localStorage.getItem(layoutStorageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !isFiniteNumber(parsed?.left) ||
      !isFiniteNumber(parsed?.top) ||
      !isFiniteNumber(parsed?.width) ||
      !isFiniteNumber(parsed?.height)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function initLayoutEditor() {
  if (!overlayRoot || !headerEl) return;

  if (!layoutEnabled) {
    overlayRoot.classList.add("layout-disabled");
  }

  const defaultLayout = readLayoutFromDom();
  const saved = loadSavedLayout();
  applyLayout(saved ?? defaultLayout, false);

  resetButton?.addEventListener("click", () => {
    applyLayout(defaultLayout, true);
  });

  headerEl.addEventListener("dblclick", () => {
    applyLayout(defaultLayout, true);
  });

  const beginDrag = (evt) => {
    if (!layoutEnabled) return;
    if (evt.button !== 0) return;
    if (evt.target.closest("button")) return;
    evt.preventDefault();
    const start = readLayoutFromDom();
    const sx = evt.clientX;
    const sy = evt.clientY;
    overlayRoot.classList.add("dragging");

    const onMove = (e) => {
      const next = {
        ...start,
        left: start.left + (e.clientX - sx),
        top: start.top + (e.clientY - sy),
      };
      applyLayout(next, false);
    };
    const onUp = () => {
      overlayRoot.classList.remove("dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      applyLayout(readLayoutFromDom(), true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const beginResize = (mode, evt) => {
    if (!layoutEnabled) return;
    if (evt.button !== 0) return;
    evt.preventDefault();
    evt.stopPropagation();

    const start = readLayoutFromDom();
    const sx = evt.clientX;
    const sy = evt.clientY;
    overlayRoot.classList.add("resizing");

    const onMove = (e) => {
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      const next = { ...start };
      if (mode.includes("e")) next.width = start.width + dx;
      if (mode.includes("s")) next.height = start.height + dy;
      applyLayout(next, false);
    };
    const onUp = () => {
      overlayRoot.classList.remove("resizing");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      applyLayout(readLayoutFromDom(), true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  headerEl.addEventListener("pointerdown", beginDrag);
  resizeSe?.addEventListener("pointerdown", (e) => beginResize("se", e));
  resizeE?.addEventListener("pointerdown", (e) => beginResize("e", e));
  resizeS?.addEventListener("pointerdown", (e) => beginResize("s", e));

  window.addEventListener("resize", () => {
    applyLayout(readLayoutFromDom(), true);
  });
}

function shortSource(path) {
  if (!path) return "-";
  const clean = String(path).trim();
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean;
}

function normalizeMessage(message) {
  const decoded = decodeEscapedControls(String(message ?? ""))
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  if (decoded.length <= trimChars) return decoded;
  return `${decoded.slice(0, trimChars)} ...`;
}

function decodeEscapedControls(text) {
  return text
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t");
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdown(escaped) {
  const codeTokens = [];
  let out = escaped.replace(/`([^`]+)`/g, (_, code) => {
    const token = `@@CODE${codeTokens.length}@@`;
    codeTokens.push(`<code>${code}</code>`);
    return token;
  });

  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>',
  );

  out = out.replace(/@@CODE(\d+)@@/g, (_, idx) => codeTokens[Number(idx)] ?? "");
  return out;
}

function renderMessageHtml(rawText) {
  const escaped = escapeHtml(rawText);
  const lines = escaped.split("\n");
  const htmlLines = lines.map((line) => {
    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    if (bullet) {
      return `<span class="md-bullet">•</span> ${renderInlineMarkdown(bullet[1])}`;
    }

    const ordered = line.match(/^\s*(\d+)\.\s+(.+)$/);
    if (ordered) {
      return `<span class="md-index">${ordered[1]}.</span> ${renderInlineMarkdown(ordered[2])}`;
    }

    const quote = line.match(/^\s*>\s+(.+)$/);
    if (quote) {
      return `<span class="md-quote">│</span> ${renderInlineMarkdown(quote[1])}`;
    }

    return renderInlineMarkdown(line);
  });
  return htmlLines.join("<br>");
}

function badgeLabel(category) {
  switch (category) {
    case "think":
      return "think";
    case "text":
      return "reply";
    case "tool":
      return "tool";
    case "result":
      return "result";
    case "meta":
      return "meta";
    default:
      return category;
  }
}

function appendEntry({ category, message, time }) {
  const cat = String(category || "meta").toLowerCase();
  if (!enabledCategories.has(cat)) return;

  const shouldStickToBottom =
    !autoScroll ||
    feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 24;

  const entry = document.createElement("article");
  entry.className = `entry cat-${cat}`;

  const top = document.createElement("div");
  top.className = "entry-top";

  const badge = document.createElement("span");
  badge.className = "badge";
  badge.textContent = badgeLabel(cat);

  const ts = document.createElement("span");
  ts.className = "time";
  ts.textContent = time || "";

  top.appendChild(badge);
  top.appendChild(ts);

  const msg = document.createElement("p");
  msg.className = "message";
  const normalized = normalizeMessage(message);
  if (markdownEnabled) {
    msg.innerHTML = renderMessageHtml(normalized);
  } else {
    msg.textContent = normalized;
  }

  entry.appendChild(top);
  entry.appendChild(msg);
  feed.appendChild(entry);

  while (feed.children.length > maxItems) {
    feed.removeChild(feed.firstChild);
  }

  if (shouldStickToBottom && autoScroll) {
    feed.scrollTop = feed.scrollHeight;
  }
}

function handlePayload(payload) {
  if (!payload || typeof payload !== "object") return;

  if (payload.type === "history" && Array.isArray(payload.events)) {
    for (const e of payload.events) {
      handlePayload(e);
    }
    return;
  }

  if (payload.type === "hello") {
    sourceEl.textContent = `source: ${shortSource(payload.source)}`;
    return;
  }

  if (payload.type === "meta") {
    if (payload.event === "source") {
      sourceEl.textContent = `source: ${shortSource(payload.file)}`;
    }
    appendEntry({
      category: "meta",
      time: "",
      message: `${payload.event}${payload.file ? `: ${shortSource(payload.file)}` : ""}`,
    });
    return;
  }

  if (payload.type === "log") {
    appendEntry({
      category: payload.category,
      message: payload.message,
      time: payload.time,
    });
  }
}

function setStatus(kind) {
  statusEl.classList.remove("connected", "disconnected");
  if (kind === "connected") {
    statusEl.textContent = "connected";
    statusEl.classList.add("connected");
  } else {
    statusEl.textContent = "reconnecting";
    statusEl.classList.add("disconnected");
  }
}

function scheduleReconnect() {
  reconnectAttempt += 1;
  const waitMs = Math.min(6000, 400 + reconnectAttempt * 350);
  setTimeout(connect, waitMs);
}

function connect() {
  setStatus("disconnected");

  try {
    ws = new WebSocket(wsUrl);
  } catch {
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    reconnectAttempt = 0;
    setStatus("connected");
  };

  ws.onmessage = (evt) => {
    try {
      const payload = JSON.parse(evt.data);
      handlePayload(payload);
    } catch {
      // Ignore malformed payloads.
    }
  };

  ws.onclose = () => {
    setStatus("disconnected");
    scheduleReconnect();
  };

  ws.onerror = () => {
    setStatus("disconnected");
  };
}

initLayoutEditor();
connect();
