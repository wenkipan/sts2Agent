#!/usr/bin/env node

import { createHash } from "crypto";
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from "fs";
import { createServer } from "http";
import { basename, dirname, extname, join, resolve } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function parseIntArg(value, fallback, min = 0) {
  const n = Number.parseInt(String(value), 10);
  if (!Number.isFinite(n)) return fallback;
  if (n < min) return min;
  return n;
}

function parseArgs(argv) {
  const cfg = {
    host: process.env.DISPLAY_HOST || "127.0.0.1",
    port: parseIntArg(process.env.DISPLAY_PORT ?? 7071, 7071, 1),
    logsDir: resolve(process.cwd(), "logs"),
    file: process.env.DISPLAY_LOG_FILE ? resolve(process.env.DISPLAY_LOG_FILE) : null,
    pollMs: parseIntArg(process.env.DISPLAY_POLL_MS ?? 250, 250, 50),
    history: parseIntArg(process.env.DISPLAY_HISTORY ?? 120, 120, 1),
    replayLines: parseIntArg(process.env.DISPLAY_REPLAY_LINES ?? 80, 80, 0),
    tailBytes: parseIntArg(process.env.DISPLAY_TAIL_BYTES ?? 262144, 262144, 4096),
    maxChunkBytes: parseIntArg(process.env.DISPLAY_MAX_CHUNK_BYTES ?? 1048576, 1048576, 16384),
    wsPath: process.env.DISPLAY_WS_PATH || "/ws",
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "--host":
        cfg.host = argv[++i] ?? cfg.host;
        break;
      case "--port":
        cfg.port = parseIntArg(argv[++i] ?? cfg.port, cfg.port, 1);
        break;
      case "--logs-dir":
        cfg.logsDir = resolve(argv[++i] ?? cfg.logsDir);
        break;
      case "--file":
        cfg.file = resolve(argv[++i] ?? "");
        break;
      case "--poll-ms":
        cfg.pollMs = parseIntArg(argv[++i] ?? cfg.pollMs, cfg.pollMs, 50);
        break;
      case "--history":
        cfg.history = parseIntArg(argv[++i] ?? cfg.history, cfg.history, 1);
        break;
      case "--replay-lines":
        cfg.replayLines = parseIntArg(argv[++i] ?? cfg.replayLines, cfg.replayLines, 0);
        break;
      case "--tail-bytes":
        cfg.tailBytes = parseIntArg(argv[++i] ?? cfg.tailBytes, cfg.tailBytes, 4096);
        break;
      case "--max-chunk-bytes":
        cfg.maxChunkBytes = parseIntArg(argv[++i] ?? cfg.maxChunkBytes, cfg.maxChunkBytes, 16384);
        break;
      case "--ws-path":
        cfg.wsPath = argv[++i] ?? cfg.wsPath;
        break;
      case "--help":
      case "-h":
        printHelp();
        process.exit(0);
        break;
      default:
        break;
    }
  }

  return cfg;
}

function printHelp() {
  console.log(`Usage:
  node display/server.mjs [options]

Options:
  --host <host>                Bind host (default: 127.0.0.1)
  --port <port>                HTTP/WS port (default: 7071)
  --logs-dir <dir>             Log directory when auto-picking latest run log
  --file <path>                Fixed log file path (disable auto-pick)
  --poll-ms <ms>               Poll interval (default: 250)
  --history <n>                In-memory history size sent to new clients
  --replay-lines <n>           Tail lines replayed when switching source file
  --tail-bytes <n>             Max bytes used for initial tail read
  --max-chunk-bytes <n>        Max bytes per polling read chunk
  --ws-path <path>             WebSocket path (default: /ws)
`);
}

const cfg = parseArgs(process.argv.slice(2));

const state = {
  sourceFile: null,
  position: 0,
  partialLine: "",
  seq: 0,
  history: [],
};

const clients = new Set();

function nextId() {
  state.seq += 1;
  return state.seq;
}

function pushHistory(event) {
  state.history.push(event);
  if (state.history.length > cfg.history) {
    state.history.shift();
  }
}

function wsSendText(socket, text) {
  const payload = Buffer.from(text, "utf8");
  let header;
  if (payload.length < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = payload.length;
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function wsSendJson(socket, payload) {
  wsSendText(socket, JSON.stringify(payload));
}

function broadcast(payload) {
  const body = JSON.stringify(payload);
  for (const socket of [...clients]) {
    if (socket.destroyed || !socket.writable) {
      clients.delete(socket);
      continue;
    }
    try {
      wsSendText(socket, body);
    } catch {
      clients.delete(socket);
      socket.destroy();
    }
  }
}

function emitMeta(event, extra = {}) {
  const payload = {
    type: "meta",
    id: nextId(),
    event,
    at: new Date().toISOString(),
    ...extra,
  };
  pushHistory(payload);
  broadcast(payload);
}

const LOG_LINE_PATTERN = /^\[([^\]]+)\]\s+\[([^\]]+)\]\s+\[([^\]]+)\]\s?(.*)$/;

function parseLogLine(line) {
  const m = line.match(LOG_LINE_PATTERN);
  if (!m) return null;
  return {
    time: m[1].trim(),
    level: m[2].trim(),
    category: m[3].trim(),
    message: (m[4] ?? "").trim(),
  };
}

function toLogEvent(parsed, replay = false) {
  return {
    type: "log",
    id: nextId(),
    at: new Date().toISOString(),
    replay,
    ...parsed,
  };
}

function publishParsedLines(lines, replay = false) {
  for (const line of lines) {
    if (!line || !line.trim()) continue;
    const parsed = parseLogLine(line);
    if (!parsed) continue;
    const event = toLogEvent(parsed, replay);
    pushHistory(event);
    broadcast(event);
  }
}

function pickLatestRunLog(logsDir) {
  if (!existsSync(logsDir)) return null;
  const files = readdirSync(logsDir)
    .filter((name) => /^run-.*\.log$/i.test(name))
    .map((name) => ({ name, path: join(logsDir, name), mtimeMs: statSync(join(logsDir, name)).mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (files.length === 0) return null;
  return files[0].path;
}

function readTailLines(filePath, maxLines, maxBytes) {
  if (maxLines <= 0) return [];
  const size = statSync(filePath).size;
  const bytes = Math.min(size, maxBytes);
  const start = size - bytes;
  const fd = openSync(filePath, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const bytesRead = readSync(fd, buffer, 0, bytes, start);
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    const lines = text.split(/\r?\n/).filter(Boolean);
    return lines.slice(-maxLines);
  } finally {
    closeSync(fd);
  }
}

function resolveCurrentSource() {
  if (cfg.file) return cfg.file;
  return pickLatestRunLog(cfg.logsDir);
}

function switchSourceIfNeeded(nextSource) {
  if (nextSource === state.sourceFile) return;

  state.sourceFile = nextSource;
  state.position = 0;
  state.partialLine = "";

  emitMeta("source", { file: nextSource ?? "" });

  if (!nextSource || !existsSync(nextSource)) return;
  const replayLines = readTailLines(nextSource, cfg.replayLines, cfg.tailBytes);
  publishParsedLines(replayLines, true);
  state.position = statSync(nextSource).size;
}

function readChunk(filePath, startPosition, maxBytes) {
  const size = statSync(filePath).size;
  if (size <= startPosition) {
    return { chunk: "", endPosition: size, skippedBytes: 0 };
  }

  let offset = startPosition;
  let bytesToRead = size - startPosition;
  let skippedBytes = 0;
  if (bytesToRead > maxBytes) {
    skippedBytes = bytesToRead - maxBytes;
    offset = size - maxBytes;
    bytesToRead = maxBytes;
  }

  const fd = openSync(filePath, "r");
  try {
    const buffer = Buffer.alloc(bytesToRead);
    const bytesRead = readSync(fd, buffer, 0, bytesToRead, offset);
    return {
      chunk: buffer.subarray(0, bytesRead).toString("utf8"),
      endPosition: size,
      skippedBytes,
    };
  } finally {
    closeSync(fd);
  }
}

function pollLogs() {
  const nextSource = resolveCurrentSource();
  switchSourceIfNeeded(nextSource);

  const source = state.sourceFile;
  if (!source || !existsSync(source)) return;

  const size = statSync(source).size;
  if (size < state.position) {
    emitMeta("truncated", { file: source, from: state.position, to: size });
    state.position = 0;
    state.partialLine = "";
  }

  const { chunk, endPosition, skippedBytes } = readChunk(source, state.position, cfg.maxChunkBytes);
  state.position = endPosition;
  if (!chunk) return;

  if (skippedBytes > 0) {
    emitMeta("skipped", { file: source, skippedBytes });
  }

  const text = state.partialLine + chunk;
  const lines = text.split(/\r?\n/);
  state.partialLine = lines.pop() ?? "";
  publishParsedLines(lines, false);
}

const MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
]);

function serveStatic(req, res) {
  const pathname = (req.url || "/").split("?")[0];

  if (pathname === "/healthz") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, clients: clients.size, source: state.sourceFile ?? null }));
    return;
  }

  if (pathname === "/status") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify(
        {
          ws_path: cfg.wsPath,
          source_file: state.sourceFile,
          clients: clients.size,
          history_size: state.history.length,
        },
        null,
        2,
      ),
    );
    return;
  }

  const route = pathname === "/" ? "/overlay.html" : pathname;
  const filePath = resolve(join(__dirname, route.replace(/^\/+/, "")));
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }

  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES.get(ext) || "application/octet-stream";
  const body = readFileSync(filePath);
  res.writeHead(200, {
    "content-type": contentType,
    "cache-control": "no-store, no-cache, must-revalidate",
  });
  res.end(body);
}

function acceptWebSocket(req, socket) {
  const key = req.headers["sec-websocket-key"];
  if (typeof key !== "string" || key.length === 0) {
    socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    socket.destroy();
    return;
  }

  const acceptKey = createHash("sha1")
    .update(key + WS_MAGIC)
    .digest("base64");

  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${acceptKey}`,
      "\r\n",
    ].join("\r\n"),
  );

  socket.setNoDelay(true);
  socket.on("data", () => {
    // Browser clients typically send no data. We intentionally ignore payloads.
  });
  socket.on("error", () => {
    clients.delete(socket);
  });
  socket.on("close", () => {
    clients.delete(socket);
  });
  socket.on("end", () => {
    clients.delete(socket);
  });

  clients.add(socket);

  wsSendJson(socket, {
    type: "hello",
    id: nextId(),
    at: new Date().toISOString(),
    source: state.sourceFile,
    ws_path: cfg.wsPath,
    client_count: clients.size,
  });
  wsSendJson(socket, { type: "history", id: nextId(), at: new Date().toISOString(), events: state.history });
}

const server = createServer((req, res) => serveStatic(req, res));

server.on("upgrade", (req, socket) => {
  const pathname = (req.url || "").split("?")[0];
  if (pathname !== cfg.wsPath) {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }
  acceptWebSocket(req, socket);
});

server.listen(cfg.port, cfg.host, () => {
  const mode = cfg.file ? `file=${cfg.file}` : `logs_dir=${cfg.logsDir}`;
  console.log(`[display] listening on http://${cfg.host}:${cfg.port} (${mode})`);
  console.log(`[display] overlay URL: http://${cfg.host}:${cfg.port}/overlay.html`);
  console.log(`[display] ws path: ${cfg.wsPath}`);
});

const pollTimer = setInterval(() => {
  try {
    pollLogs();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emitMeta("poll_error", { message: msg });
  }
}, cfg.pollMs);

pollLogs();

function shutdown() {
  clearInterval(pollTimer);
  for (const socket of clients) {
    try {
      socket.end();
    } catch {
      socket.destroy();
    }
  }
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

