// server.js
// Realtime backend: Express + WebSocket
// Хранение: ./data/mapState.json (общий документ карты)

const path = require("path");
const fs = require("fs");
const http = require("http");
const express = require("express");
const WebSocket = require("ws");
const PORT = process.env.PORT || 8080;


const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PUBLIC_DIR = path.join(__dirname);
const DATA_DIR = path.join(__dirname, "data");
const STATE_FILE = path.join(DATA_DIR, "mapState.json");

// --- ensure data dir
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// --- state
let state = {
  version: 1,
  updatedAt: new Date().toISOString(),
  objects: [],
};

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.objects)) {
        state = {
          version: Number(parsed.version) || 1,
          updatedAt: parsed.updatedAt || new Date().toISOString(),
          objects: parsed.objects,
        };
      }
    } else {
      saveState();
    }
  } catch (e) {
    console.error("[Server] Failed to load state:", e);
  }
}

function saveState() {
  try {
    state.updatedAt = new Date().toISOString();
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
  } catch (e) {
    console.error("[Server] Failed to save state:", e);
  }
}

function broadcast(obj) {
  const msg = JSON.stringify(obj);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(msg);
  }
}

function applyAction(action) {
  // action: { type, payload }
  // ВАЖНО: сервер — источник правды
  if (!action || typeof action.type !== "string") return false;

  const t = action.type;
  const p = action.payload || {};

  if (t === "UPSERT_OBJECT") {
    const obj = p.object;
    if (!obj || !obj.id) return false;

    const idx = state.objects.findIndex((o) => o.id === obj.id);
    if (idx === -1) state.objects.push(obj);
    else state.objects[idx] = obj;

    return true;
  }

  if (t === "UPDATE_OBJECT") {
    const { id, updates } = p;
    if (!id || !updates || typeof updates !== "object") return false;

    const obj = state.objects.find((o) => o.id === id);
    if (!obj) return false;

    for (const k of Object.keys(updates)) {
      if (updates[k] === undefined) delete obj[k];
      else obj[k] = updates[k];
    }
    obj.updatedAt = new Date().toISOString();
    return true;
  }

  if (t === "DELETE_OBJECT") {
    const { id } = p;
    if (!id) return false;
    const before = state.objects.length;
    state.objects = state.objects.filter((o) => o.id !== id);
    return state.objects.length !== before;
  }

  if (t === "CLEAR_ALL") {
    state.objects = [];
    return true;
  }

  if (t === "REPLACE_ALL") {
    // на случай "сохранить snapshot целиком"
    const { objects } = p;
    if (!Array.isArray(objects)) return false;
    state.objects = objects;
    return true;
  }

  return false;
}

loadState();

// --- serve static
app.use(express.static(PUBLIC_DIR));

// --- API: snapshot
app.get("/api/state", (req, res) => {
  res.json({
    ok: true,
    state: {
      version: state.version,
      updatedAt: state.updatedAt,
      objects: state.objects,
    },
  });
});

wss.on("connection", (ws) => {
  // send snapshot on connect
  ws.send(
    JSON.stringify({
      type: "SNAPSHOT",
      payload: {
        version: state.version,
        updatedAt: state.updatedAt,
        objects: state.objects,
      },
    })
  );

  ws.on("message", (buf) => {
    let msg;
    try {
      msg = JSON.parse(String(buf));
    } catch {
      return;
    }

    // ожидаем { type:"ACTION", payload:{ action, clientId, baseVersion } }
    if (!msg || msg.type !== "ACTION" || !msg.payload) return;

    const { action, clientId } = msg.payload;
    const ok = applyAction(action);
    if (!ok) return;

    state.version += 1;
    saveState();

    // broadcast всем (включая отправителя — чтобы версия совпала у всех)
    broadcast({
      type: "APPLY",
      payload: {
        version: state.version,
        updatedAt: state.updatedAt,
        action,
        clientId: clientId || null,
      },
    });
  });
});

server.listen(PORT, () => {
  console.log(`[Server] Running on http://localhost:${PORT}`);
});
