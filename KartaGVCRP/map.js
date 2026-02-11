/* ============================================
   MAP.JS - ОСНОВНОЙ КЛАСС КАРТЫ
   + REALTIME SYNC (WebSocket)
   + WATERMARK
   + BACKGROUND RASTER CACHE (SVG -> ImageBitmap)
   + LOD: low-res while moving, high-res after stop
   + MOBILE OPTIMIZATION (Pointer Events, smooth pinch, DPR cap, viewport resize)
   ============================================ */

class CityMap {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext("2d", { alpha: false, desynchronized: true });

    this.dpr = window.devicePixelRatio || 1;
    this.width = 0;
    this.height = 0;

    // CSS cache
    this._cssCache = {};

    // data
    this.objects = [];
    this.selectedObject = null;
    this.hoveredObject = null;

    // popup (режим просмотра)
    this.pointInfoPopup = document.getElementById("pointInfoPopup");
    this.pointInfoPopupContent = document.getElementById("pointInfoPopupContent");
    this.pointInfoPopupClose = document.getElementById("pointInfoPopupClose");
    this.activePopupObjectId = null;

    // layers
    this.layers = {};
    this.initializeLayers();

    // transform
    this.zoom = CONFIG.map.zoomDefault;
    this.panX = 0;
    this.panY = 0;

    // editor state
    this.isEditing = false;
    this.currentTool = "pointer";
    this.currentPath = [];
    this.mousePos = null;

    // panning
    this._isPanning = false;
    this._panStartX = 0;
    this._panStartY = 0;

    // render flags
    this._rafPending = false;
    this._needsStaticRedraw = true;
    this._lastHoverId = null;

    // static cache canvas
    this.staticCanvas = document.createElement("canvas");
    this.staticCtx = this.staticCanvas.getContext("2d", { alpha: false, desynchronized: true });

    // === interaction / LOD ===
    this._isInteracting = false;
    this._interactionTimer = null;
    this._interactionStopMs = (CONFIG.performance?.interactionStopMs ?? 130); // после остановки -> high quality
    this._lodLowScale = (CONFIG.performance?.bgLowScale ?? 0.35); // low-res масштаб фона
    this._lodHighScale = (CONFIG.performance?.bgHighScale ?? 1.0); // high-res масштаб фона (1.0 = максимально доступное)
    this._bgMaxBitmapSize = (CONFIG.performance?.bgMaxBitmapSize ?? 8192); // защита по памяти

    // === Raster quality control ===
    // шаг квантизации зума: чтобы не растрить на каждую микросмену
    this._rasterZoomStep = (CONFIG.performance?.rasterZoomStep ?? 0.12);

    // верхняя граница множителя (на случай огромного zoom)
    this._rasterZoomMax = (CONFIG.performance?.rasterZoomMax ?? CONFIG.map.zoomMax ?? 5);

    // если хочешь чуть “пере-резкость” на ретина/больших зумах:
    this._rasterExtra = (CONFIG.performance?.rasterExtra ?? 1.0); // 1.0..1.25 обычно ок

    // background (RASTER CACHE)
    this.bg = {
      url: CONFIG.background?.url ?? "./ГуглКартаGVCRP.svg",
      enabled: !(CONFIG.background && CONFIG.background.enabled === false),
      alpha: (typeof CONFIG.background?.alpha === "number") ? CONFIG.background.alpha : 1,
      x: (typeof CONFIG.background?.x === "number") ? CONFIG.background.x : 0,
      y: (typeof CONFIG.background?.y === "number") ? CONFIG.background.y : 0,
      scale: (typeof CONFIG.background?.scale === "number") ? CONFIG.background.scale : 1,
      offsetX: (typeof CONFIG.background?.offsetX === "number") ? CONFIG.background.offsetX : 0,
      offsetY: (typeof CONFIG.background?.offsetY === "number") ? CONFIG.background.offsetY : 0,
      width: (typeof CONFIG.background?.width === "number") ? CONFIG.background.width : null,
      height: (typeof CONFIG.background?.height === "number") ? CONFIG.background.height : null,
      fitOnLoad: !(CONFIG.background && CONFIG.background.fitOnLoad === false),
      centerOnLoad: !(CONFIG.background && CONFIG.background.centerOnLoad === false),
      padding: (typeof CONFIG.background?.padding === "number") ? CONFIG.background.padding : 40,

      loading: false,
      loaded: false,

      // исходник (img)
      img: null,
      naturalWidth: 0,
      naturalHeight: 0,

      // растр-кэш
      lowBitmap: null,   // ImageBitmap или HTMLImageElement fallback
      highBitmap: null,  // ImageBitmap или HTMLImageElement fallback
      lowReady: false,
      highReady: false,
      rasterizing: false,
      lastRasterKey: "",
    };

    // marker icons
    this.markerIconImages = {};
    this._markerIconsLoaded = false;

    // realtime
    this.clientId = "c_" + Math.random().toString(36).slice(2) + "_" + Date.now();
    this.ws = null;
    this.serverVersion = 0;
    this._reconnectDelay = CONFIG.realtime?.reconnectMs ?? 1000;
    this._wsOpen = false;
    this._pendingActions = [];
    this._pendingMax = 5000;
    this._lastSentAt = 0;

    // === Mobile tuning ===
    this._isMobile = this.isMobileDevice();
    this.applyMobileTuning();

    this.resizeCanvas();
    this.setupEventListeners();
    this.updateCSSCache();

    // load assets
    this.loadMarkerIcons();
    this.loadBackgroundAsRaster(); // <-- главное изменение

    // load data / realtime connect
    this.loadMapData();

    this.requestRender(true);
  }

  /* ============================================
     MOBILE TUNING
     ============================================ */

  isMobileDevice() {
    const ua = navigator.userAgent || "";
    const touch = ("ontouchstart" in window) || (navigator.maxTouchPoints > 0);
    const small = Math.min(window.innerWidth, window.innerHeight) <= 820;
    const mobileUA = /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(ua);
    return (touch && small) || mobileUA;
  }

  applyMobileTuning() {
    if (!this._isMobile) return;

    // 1) ограничиваем DPR (иначе на 3x DPR будет ад по памяти)
    const realDpr = window.devicePixelRatio || 1;
    this._mobileDprCap = 2; // 1.5..2 обычно лучше
    this.dpr = Math.min(realDpr, this._mobileDprCap);

    // 2) лимит по битмапам
    this._bgMaxBitmapSize = Math.min(this._bgMaxBitmapSize || 8192, 4096);

    // 3) LOD агрессивнее
    this._lodLowScale = Math.min(this._lodLowScale || 0.35, 0.28);
    this._lodHighScale = Math.min(this._lodHighScale || 1.0, 0.85);

    // 4) реже пересобирать растр при микрозуме
    this._rasterZoomStep = Math.max(this._rasterZoomStep || 0.12, 0.18);
    this._rasterExtra = Math.min(this._rasterExtra || 1.0, 1.0);

    // 5) чуть быстрее выходить в high после остановки
    this._interactionStopMs = Math.max(90, Math.min(this._interactionStopMs || 130, 140));

    // 6) выключаем браузерные жесты на canvas
    this.canvas.style.touchAction = "none";
    this.canvas.style.webkitUserSelect = "none";
    this.canvas.style.userSelect = "none";
    this.canvas.style.webkitTapHighlightColor = "transparent";
  }

  getViewportSize() {
    const vv = window.visualViewport;
    if (vv) return { w: Math.floor(vv.width), h: Math.floor(vv.height) };
    return { w: window.innerWidth, h: window.innerHeight };
  }

  /* ============================================
     CSS CACHE
     ============================================ */

  updateCSSCache() {
    const root = getComputedStyle(document.documentElement);
    this._cssCache = {
      bgPrimary: root.getPropertyValue("--bg-primary"),
      colorPrimary: root.getPropertyValue("--color-primary"),
      colorBorder: root.getPropertyValue("--color-border"),
      textPrimary: root.getPropertyValue("--text-primary"),
    };
  }

  getCSSVariable(name) {
    if (!this._cssCache[name]) this.updateCSSCache();
    return this._cssCache[name] || "#000000";
  }

  /* ============================================
     REALTIME
     ============================================ */

  /* ============================================
     REALTIME (FIXED)
     ============================================ */

  connectRealtime() {
    if (!CONFIG.realtime?.enabled) return;

    // ✅ защита от параллельных коннектов
    if (this._connecting) return;
    this._connecting = true;

    // ✅ если старый сокет висит — аккуратно закрываем
    try {
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        this.ws.close();
      }
    } catch {}

    const proto = (location.protocol === "https:") ? "wss" : "ws";
    const path = CONFIG.realtime?.wsPath || "/ws";
    const wsUrl = `${proto}://${location.host}${path}`;

    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (e) {
      this._connecting = false;
      this._wsOpen = false;
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    ws.onopen = () => {
      this._connecting = false;
      this._wsOpen = true;
      this._reconnectDelay = CONFIG.realtime?.reconnectMs ?? 1000;

      console.log("[Realtime] connected:", wsUrl);

      // запросим снапшот
      try {
        ws.send(JSON.stringify({ type: "GET_SNAPSHOT", payload: { clientId: this.clientId } }));
      } catch {}

      // ✅ сразу высылаем очередь
      this.flushPendingActions();
    };

    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || !msg.type) return;

      if (msg.type === "SNAPSHOT") {
        const p = msg.payload || {};
        this.serverVersion = Number(p.version) || 0;
        this.objects = Array.isArray(p.objects) ? p.objects : [];
        this.rebuildLayerIndex();
        this._needsStaticRedraw = true;
        this.requestRender(true);
        console.log("[Realtime] snapshot v" + this.serverVersion);
        return;
      }

      if (msg.type === "APPLY") {
        const p = msg.payload || {};
        const v = Number(p.version) || 0;
        const action = p.action;
        if (v <= this.serverVersion) return;

        this.serverVersion = v;
        this.applyRemoteAction(action);
        this.rebuildLayerIndex();
        this._needsStaticRedraw = true;
        this.requestRender(true);
        return;
      }

      if (msg.type === "ERROR") {
        console.warn("[Realtime] server error:", msg.payload);
        return;
      }
    };

    ws.onclose = () => {
      this._connecting = false;
      this._wsOpen = false;
      console.warn("[Realtime] disconnected. reconnecting...");
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // ✅ НЕ делаем connectRealtime() напрямую, иначе будет спам/параллельные коннекты
      this._connecting = false;
      this._wsOpen = false;
      try { ws.close(); } catch {}
      this.scheduleReconnect();
    };
  }

  scheduleReconnect() {
    if (!CONFIG.realtime?.enabled) return;

    // ✅ защита: не плодим таймеры
    if (this._reconnectTimer) return;

    const min = CONFIG.realtime?.reconnectMs ?? 1000;
    const max = CONFIG.realtime?.maxReconnectMs ?? 8000;

    const delay = Math.max(min, Math.min(this._reconnectDelay || min, max));

    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;

      // экспоненциальный backoff
      this._reconnectDelay = Math.min(max, Math.floor((this._reconnectDelay || min) * 1.6));

      this.connectRealtime();
    }, delay);
  }

  sendAction(action) {
    if (!CONFIG.realtime?.enabled) return false;

    // ✅ если вообще нет сокета — попробуем подключиться
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.connectRealtime();
    }

    // нет соединения -> копим
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this._pendingActions.push(action);

      // защита от бесконечного роста
      if (this._pendingActions.length > this._pendingMax) {
        this._pendingActions.splice(0, this._pendingActions.length - this._pendingMax);
      }
      return false;
    }

    try {
      this.ws.send(JSON.stringify({
        type: "ACTION",
        payload: {
          action,
          clientId: this.clientId,
          baseVersion: this.serverVersion
        }
      }));
      this._lastSentAt = Date.now();
      return true;
    } catch (e) {
      this._pendingActions.push(action);
      return false;
    }
  }

  flushPendingActions() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (!this._pendingActions || this._pendingActions.length === 0) return;

    const batch = this._pendingActions.slice();
    this._pendingActions.length = 0;

    let sent = 0;
    for (let i = 0; i < batch.length; i++) {
      const ok = this.sendAction(batch[i]);
      if (!ok) {
        // если снова отвалилось — остаток возвращаем
        this._pendingActions.unshift(...batch.slice(i));
        break;
      }
      sent++;
    }

    console.log("[Realtime] flushed pending:", sent);
  }



  sendAction(action) {
    if (!CONFIG.realtime?.enabled) return false;

    // нет соединения -> копим
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this._pendingActions.push(action);

      // защита от бесконечного роста
      if (this._pendingActions.length > this._pendingMax) {
        this._pendingActions.splice(0, this._pendingActions.length - this._pendingMax);
      }
      return false;
    }

    try {
      this.ws.send(JSON.stringify({
        type: "ACTION",
        payload: {
          action,
          clientId: this.clientId,
          baseVersion: this.serverVersion
        }
      }));
      this._lastSentAt = Date.now();
      return true;
    } catch (e) {
      // если send упал — тоже в очередь
      this._pendingActions.push(action);
      return false;
    }
  }

  flushPendingActions() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    if (!this._pendingActions || this._pendingActions.length === 0) return;

    const batch = this._pendingActions.slice();
    this._pendingActions.length = 0;

    for (const action of batch) {
      // если в процессе опять отвалилось — остаток вернём в очередь
      const ok = this.sendAction(action);
      if (!ok) {
        // вернём текущую и оставшиеся
        this._pendingActions.unshift(action, ...batch.slice(batch.indexOf(action) + 1));
        break;
      }
    }

    console.log("[Realtime] flushed pending:", batch.length);
  }

  applyRemoteAction(action) {
    if (!action || typeof action.type !== "string") return;

    const t = action.type;
    const p = action.payload || {};

    if (t === "UPSERT_OBJECT") {
      const obj = p.object;
      if (!obj || !obj.id) return;

      const idx = this.objects.findIndex(o => o.id === obj.id);
      if (idx === -1) this.objects.push(obj);
      else this.objects[idx] = obj;
      return;
    }

    if (t === "UPDATE_OBJECT") {
      const { id, updates } = p;
      if (!id || !updates) return;
      const obj = this.objects.find(o => o.id === id);
      if (!obj) return;

      for (const k of Object.keys(updates)) {
        if (updates[k] === undefined) delete obj[k];
        else obj[k] = updates[k];
      }
      obj.updatedAt = new Date().toISOString();
      return;
    }

    if (t === "DELETE_OBJECT") {
      const { id } = p;
      if (!id) return;
      this.objects = this.objects.filter(o => o.id !== id);
      if (this.selectedObject && this.selectedObject.id === id) this.selectedObject = null;
      if (this.hoveredObject && this.hoveredObject.id === id) this.hoveredObject = null;
      return;
    }

    if (t === "CLEAR_ALL") {
      this.objects = [];
      this.selectedObject = null;
      this.hoveredObject = null;
      return;
    }

    if (t === "REPLACE_ALL") {
      const { objects } = p;
      if (!Array.isArray(objects)) return;
      this.objects = objects;
      this.selectedObject = null;
      this.hoveredObject = null;
    }
  }

  /* ============================================
     MARKER ICONS
     ============================================ */

  loadMarkerIcons() {
    const list = Array.isArray(CONFIG.markerIcons) ? CONFIG.markerIcons : [];
    if (list.length === 0) return;

    let pending = 0;
    let anyLoaded = false;

    const done = () => {
      this._markerIconsLoaded = true;
      if (anyLoaded) {
        this._needsStaticRedraw = true;
        this.requestRender(true);
      }
    };

    for (const it of list) {
      if (!it || !it.id || !it.src) continue;

      pending++;
      const img = new Image();
      img.onload = () => {
        this.markerIconImages[it.id] = img;
        anyLoaded = true;
        pending--;
        if (pending <= 0) done();
      };
      img.onerror = () => {
        pending--;
        if (pending <= 0) done();
      };
      img.src = it.src;
    }

    if (pending === 0) done();
  }

  getMarkerIconImage(iconId) {
    if (!iconId) return null;
    return this.markerIconImages[iconId] || null;
  }

  /* ============================================
     RESIZE
     ============================================ */

  resizeCanvas() {
    const realDpr = window.devicePixelRatio || 1;
    const cap = (this._isMobile && this._mobileDprCap) ? this._mobileDprCap : realDpr;
    this.dpr = Math.min(realDpr, cap);

    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;

    // моб-подстраховка (когда клиентские размеры на старте 0)
    if (this._isMobile && (this.width <= 2 || this.height <= 2)) {
      const vs = this.getViewportSize();
      this.width = Math.max(1, vs.w);
      this.height = Math.max(1, vs.h);
      this.canvas.style.width = this.width + "px";
      this.canvas.style.height = this.height + "px";
    }

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);

    this.staticCanvas.width = this.canvas.width;
    this.staticCanvas.height = this.canvas.height;

    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.staticCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // при ресайзе надо перестроить high/low кэш (если фон уже загружен)
    if (this.bg.loaded) {
      this.scheduleBackgroundRasterize(true);
    }

    if (this.bg.loaded && this.bg.fitOnLoad) {
      this.setInitialViewToBackground();
    }

    this._needsStaticRedraw = true;
    this.requestRender(true);
  }

  /* ============================================
     LAYERS
     ============================================ */

  initializeLayers() {
    this.layers = {};
    Object.keys(CONFIG.layers).forEach(layerId => {
      this.layers[layerId] = {
        ...CONFIG.layers[layerId],
        enabled: !!CONFIG.layers[layerId].enabled,
        objects: [],
      };
    });
  }

  resolveLayerIdForObject(obj) {
    if (!obj || !obj.type) return null;

    if (obj.type === "districts") obj.type = "district";
    if (obj.type === "markers") obj.type = "marker";
    if (obj.type === "texts") obj.type = "text";

    if (obj.type === "street") return "street";
    if (obj.type === "district") return "district";
    if (obj.type === "marker") return "markers";
    if (obj.type === "text") return "texts";

    if (this.layers[obj.type]) return obj.type;

    return null;
  }

  rebuildLayerIndex() {
    Object.keys(this.layers).forEach(k => (this.layers[k].objects = []));
    for (const obj of this.objects) {
      const layerId = this.resolveLayerIdForObject(obj);
      if (layerId && this.layers[layerId]) this.layers[layerId].objects.push(obj);
    }
  }

  toggleLayer(layerId, enabled) {
    if (this.layers[layerId]) {
      this.layers[layerId].enabled = enabled;
      this._needsStaticRedraw = true;
      this.requestRender(true);
    }
  }

  /* ============================================
     OBJECTS (локально + realtime)
     ============================================ */

  addObject(object) {
    const id = "obj_" + Date.now() + "_" + Math.random().toString(36).slice(2, 11);
    object.id = id;
    object.createdAt = new Date().toISOString();
    object.updatedAt = new Date().toISOString();

    this.objects.push(object);

    const layerId = this.resolveLayerIdForObject(object);
    if (layerId && this.layers[layerId]) this.layers[layerId].objects.push(object);

    this._needsStaticRedraw = true;
    this.requestRender(true);

if (CONFIG.realtime?.enabled) {
  this.sendAction({ type: "UPSERT_OBJECT", payload: { object } });
}


    return object;
  }

  isPointInfoType(type) {
    return ["marker", "residential", "government", "healthcare", "police", "business"].includes(type);
  }

  updateObject(objectId, updates) {
    const object = this.objects.find(o => o.id === objectId);
    if (!object) return;

    for (const k of Object.keys(updates)) {
      if (updates[k] === undefined) delete object[k];
      else object[k] = updates[k];
    }

    object.updatedAt = new Date().toISOString();

    this.rebuildLayerIndex();
    this._needsStaticRedraw = true;
    this.requestRender(true);

if (CONFIG.realtime?.enabled) {
  this.sendAction({ type: "UPDATE_OBJECT", payload: { id: objectId, updates } });
}

  }

  deleteObject(objectId) {
    const idx = this.objects.findIndex(o => o.id === objectId);
    if (idx === -1) return;

    this.objects.splice(idx, 1);
    this.rebuildLayerIndex();
    this.deselectObject();

    this._needsStaticRedraw = true;
    this.requestRender(true);

if (CONFIG.realtime?.enabled) {
  this.sendAction({ type: "DELETE_OBJECT", payload: { id: objectId } });
}

  }

  /* ============================================
     SELECT / HOVER
     ============================================ */

  selectObject(objectId) {
    this.selectedObject = this.objects.find(o => o.id === objectId) || null;
    this.requestRender(false);
  }

  deselectObject() {
    this.selectedObject = null;
    this.requestRender(false);
  }

  hoverObject(objectId) {
    this.hoveredObject = this.objects.find(o => o.id === objectId) || null;
  }

  unhoverObject() {
    this.hoveredObject = null;
  }

  /* ============================================
     TRANSFORM
     ============================================ */

  clampZoom(z) {
    return Math.max(CONFIG.map.zoomMin, Math.min(CONFIG.map.zoomMax, z));
  }

  zoomAt(clientX, clientY, zoomFactor) {
    const oldZoom = this.zoom;
    const newZoom = this.clampZoom(oldZoom * zoomFactor);
    if (newZoom === oldZoom) return;

    const rect = this.canvas.getBoundingClientRect();
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;

    const worldBefore = this.screenToWorld(cx, cy, oldZoom, this.panX, this.panY);

    this.zoom = newZoom;

    const panAfter = this.panToKeepWorldUnderCursor(cx, cy, worldBefore, newZoom);
    this.panX = panAfter.x;
    this.panY = panAfter.y;

    this.markInteracting();
    this.hidePointInfoPopup();
    this._needsStaticRedraw = true;
    this.requestRender(true);
  }

  pan(dx, dy) {
    this.panX += dx;
    this.panY += dy;

    this.markInteracting();
    this.hidePointInfoPopup();
    this._needsStaticRedraw = true;
    this.requestRender(true);
  }

  resetView() {
    this.zoom = CONFIG.map.zoomDefault;
    this.panX = 0;
    this.panY = 0;
    this.deselectObject();
    this.hidePointInfoPopup();
    this._needsStaticRedraw = true;
    this.requestRender(true);
  }

  centerOnWorld(worldX, worldY) {
    this.panX = (this.width / 2) - (worldX * this.zoom);
    this.panY = (this.height / 2) - (worldY * this.zoom);
  }

  setInitialViewToBackground() {
    if (!this.bg.enabled || !this.bg.loaded || !this.bg.img) return;

    const baseW = (this.bg.width != null ? this.bg.width : this.bg.naturalWidth);
    const baseH = (this.bg.height != null ? this.bg.height : this.bg.naturalHeight);

    const bgW = baseW * this.bg.scale;
    const bgH = baseH * this.bg.scale;

    const bgX = this.bg.x + this.bg.offsetX;
    const bgY = this.bg.y + this.bg.offsetY;

    const pad = Math.max(0, this.bg.padding || 0);
    const availW = Math.max(1, this.width - pad * 2);
    const availH = Math.max(1, this.height - pad * 2);

    if (this.bg.fitOnLoad) {
      const fitZoom = Math.min(availW / bgW, availH / bgH);
      this.zoom = this.clampZoom(fitZoom);
    }

    if (this.bg.centerOnLoad) {
      const centerX = bgX + bgW / 2;
      const centerY = bgY + bgH / 2;
      this.centerOnWorld(centerX, centerY);
    }

    this._needsStaticRedraw = true;
    this.requestRender(true);
  }

  /* ============================================
     SCREEN <-> WORLD
     ============================================ */

  screenToWorld(cx, cy, zoom, panX, panY) {
    const worldX = (cx - this.width / 2) / zoom + this.width / (2 * zoom) - panX / zoom;
    const worldY = (cy - this.height / 2) / zoom + this.height / (2 * zoom) - panY / zoom;
    return { x: worldX, y: worldY };
  }

  panToKeepWorldUnderCursor(cx, cy, worldPoint, zoom) {
    const panX = (((cx - this.width / 2) / zoom) + (this.width / (2 * zoom)) - worldPoint.x) * zoom;
    const panY = (((cy - this.height / 2) / zoom) + (this.height / (2 * zoom)) - worldPoint.y) * zoom;
    return { x: panX, y: panY };
  }

  getCanvasCoordinates(e) {
    const rect = this.canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    return this.screenToWorld(cx, cy, this.zoom, this.panX, this.panY);
  }

  worldToScreen(worldX, worldY) {
    return {
      x: (worldX * this.zoom) + this.panX,
      y: (worldY * this.zoom) + this.panY,
    };
  }

  hidePointInfoPopup() {
    if (!this.pointInfoPopup) return;
    this.pointInfoPopup.classList.add("hidden");
    this.activePopupObjectId = null;
  }

  showPointInfoPopupForObject(obj) {
    if (!obj || !this.pointInfoPopup || !this.pointInfoPopupContent) return;
    if (obj.x === undefined || obj.y === undefined) return;

    const title = obj.name || "Точка";
    const houseNumber = obj.houseNumber || "—";
    const description = obj.description || "Нет дополнительной информации";

    this.pointInfoPopupContent.innerHTML = `
      <h4>${title}</h4>
      <div class="point-info-popup-line"><strong>Номер дома:</strong> ${houseNumber}</div>
      <div class="point-info-popup-line"><strong>Информация:</strong> ${description}</div>
    `;

    const canvasRect = this.canvas.getBoundingClientRect();
    const screenPos = this.worldToScreen(obj.x, obj.y);

    const x = canvasRect.left + screenPos.x + 14;
    const y = canvasRect.top + screenPos.y - 10;

    this.pointInfoPopup.style.left = `${x}px`;
    this.pointInfoPopup.style.top = `${y}px`;
    this.pointInfoPopup.classList.remove("hidden");
    this.activePopupObjectId = obj.id;
  }

  handleViewerClick(e) {
    if (this.isEditing) return;

    const point = this.getCanvasCoordinates(e);
    const objectId = this.getNearestObjectId(point);

    if (!objectId) {
      this.hidePointInfoPopup();
      return;
    }

    const obj = this.objects.find(o => o.id === objectId);
    if (!obj || !this.isPointInfoType(obj.type)) {
      this.hidePointInfoPopup();
      return;
    }

    this.showPointInfoPopupForObject(obj);
  }

  /* ============================================
     INTERACTION / LOD
     ============================================ */

  markInteracting() {
    this._isInteracting = true;

    if (this._interactionTimer) clearTimeout(this._interactionTimer);
    this._interactionTimer = setTimeout(() => {
      this._isInteracting = false;

      // после остановки делаем high-quality растр (если ещё не готов)
      this.scheduleBackgroundRasterize(false);

      // и дорисуем качественно
      this._needsStaticRedraw = true;
      this.requestRender(true);
    }, this._interactionStopMs);
  }

  /* ============================================
     BACKGROUND RASTER CACHE
     ============================================ */

  async loadBackgroundAsRaster() {
    if (!this.bg.enabled || !this.bg.url) return;

    this.bg.loading = true;
    this.bg.loaded = false;

    const url = this.bg.url;
    const isSvg = /\.svg(\?|#|$)/i.test(url);

    try {
      let img;

      if (isSvg) {
        // грузим SVG текстом (чтобы знать viewBox)
        const res = await fetch(url, { cache: "no-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const svgText = await res.text();

        const vb = this.parseSvgViewBox(svgText);
        if (vb) {
          this.bg.naturalWidth = vb.width;
          this.bg.naturalHeight = vb.height;
        }

        const blob = new Blob([svgText], { type: "image/svg+xml" });
        const blobUrl = URL.createObjectURL(blob);

        img = await this._loadImage(blobUrl);
        URL.revokeObjectURL(blobUrl);

        if (!this.bg.naturalWidth || !this.bg.naturalHeight) {
          this.bg.naturalWidth = img.naturalWidth || 2000;
          this.bg.naturalHeight = img.naturalHeight || 2000;
        }
      } else {
        // PNG/WebP/JPG — быстрее
        img = await this._loadImage(url);
        this.bg.naturalWidth = img.naturalWidth || 2000;
        this.bg.naturalHeight = img.naturalHeight || 2000;
      }

      this.bg.img = img;
      this.bg.loading = false;
      this.bg.loaded = true;

      // построим low сразу, high — после
      await this.rasterizeBackgroundLODs(true);

      this.setInitialViewToBackground();
      this._needsStaticRedraw = true;
      this.requestRender(true);
    } catch (e) {
      this.bg.loading = false;
      this.bg.loaded = false;
      console.error("[BG] load failed:", e);
    }
  }

  async _loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  parseSvgViewBox(svgText) {
    try {
      const m = svgText.match(/viewBox\s*=\s*"([^"]+)"/i);
      if (!m) return null;
      const parts = m[1].trim().split(/[\s,]+/).map(Number);
      if (parts.length !== 4 || parts.some(n => Number.isNaN(n))) return null;
      const [, , width, height] = parts;
      return { width, height };
    } catch {
      return null;
    }
  }

  scheduleBackgroundRasterize(forceHigh) {
    if (!this.bg.loaded || !this.bg.img) return;
    if (this.bg.rasterizing) return;
    if (!forceHigh && this.bg.highReady) return;

    setTimeout(() => {
      this.rasterizeBackgroundLODs(false).catch(() => {});
    }, 0);
  }

  _calcBgTargetSize(scaleMul) {
    const baseW = (this.bg.width != null ? this.bg.width : this.bg.naturalWidth);
    const baseH = (this.bg.height != null ? this.bg.height : this.bg.naturalHeight);

    let w = Math.max(1, Math.floor(baseW * this.bg.scale * scaleMul));
    let h = Math.max(1, Math.floor(baseH * this.bg.scale * scaleMul));

    const maxS = Math.max(1024, this._bgMaxBitmapSize);
    const maxDim = Math.max(w, h);
    if (maxDim > maxS) {
      const k = maxS / maxDim;
      w = Math.floor(w * k);
      h = Math.floor(h * k);
    }

    return { w, h };
  }

  _getRasterZoomMul() {
    const step = Math.max(0.02, Number(this._rasterZoomStep) || 0.12);

    const z = Math.max(0.1, Math.min(Number(this.zoom) || 1, Number(this._rasterZoomMax) || 5));
    const q = Math.max(0.1, Math.round(z / step) * step);

    const dpr = Math.max(1, Number(this.dpr) || 1);

    return q * dpr * (Number(this._rasterExtra) || 1.0);
  }

  async rasterizeBackgroundLODs(forceLowFirst) {
    if (!this.bg.loaded || !this.bg.img) return;
    if (this.bg.rasterizing) return;

    const zoomMul = this._getRasterZoomMul();

    const lowMul = (Number(this._lodLowScale) || 0.35) * zoomMul;
    const highMul = (Number(this._lodHighScale) || 1.0) * zoomMul;

    const lowSize = this._calcBgTargetSize(lowMul);
    const highSize = this._calcBgTargetSize(highMul);

    const key = `${lowSize.w}x${lowSize.h}|${highSize.w}x${highSize.h}|z=${zoomMul.toFixed(3)}|${this.bg.url}`;
    if (this.bg.lastRasterKey === key && this.bg.lowReady && this.bg.highReady) return;

    this.bg.rasterizing = true;
    this.bg.lastRasterKey = key;

    try {
      if (forceLowFirst || !this.bg.lowReady) {
        const low = await this._makeBitmapFromImage(this.bg.img, lowSize.w, lowSize.h, "low");
        this.bg.lowBitmap = low;
        this.bg.lowReady = true;
      }

      if (!this._isInteracting || !this.bg.highReady) {
        const high = await this._makeBitmapFromImage(this.bg.img, highSize.w, highSize.h, "high");
        this.bg.highBitmap = high;
        this.bg.highReady = true;
      }
    } finally {
      this.bg.rasterizing = false;
    }
  }

  async _makeBitmapFromImage(img, targetW, targetH, qualityMode) {
    const canOffscreen = (typeof OffscreenCanvas !== "undefined");
    const canvas = canOffscreen ? new OffscreenCanvas(targetW, targetH) : document.createElement("canvas");
    if (!canOffscreen) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = (qualityMode === "high") ? "high" : "low";

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);

    ctx.drawImage(img, 0, 0, targetW, targetH);

    if (typeof createImageBitmap === "function") {
      try {
        return await createImageBitmap(canvas);
      } catch {
        return img;
      }
    }

    return img;
  }

  drawBackground(ctx) {
    if (!this.bg.enabled || !this.bg.loaded) return;

    const baseW = (this.bg.width != null ? this.bg.width : this.bg.naturalWidth);
    const baseH = (this.bg.height != null ? this.bg.height : this.bg.naturalHeight);

    const w = baseW * this.bg.scale;
    const h = baseH * this.bg.scale;

    const x = this.bg.x + this.bg.offsetX;
    const y = this.bg.y + this.bg.offsetY;

    const useHigh = (!this._isInteracting && this.bg.highReady && this.bg.highBitmap);
    const bmp = useHigh
      ? this.bg.highBitmap
      : (this.bg.lowReady && this.bg.lowBitmap ? this.bg.lowBitmap : this.bg.img);

    ctx.save();
    ctx.globalAlpha = this.bg.alpha;
    ctx.shadowColor = "transparent";
    ctx.drawImage(bmp, x, y, w, h);
    ctx.restore();
  }

  /* ============================================
     RENDER PIPELINE
     ============================================ */

  requestRender(staticChanged = false) {
    if (staticChanged) this._needsStaticRedraw = true;
    if (this._rafPending) return;
    this._rafPending = true;

    requestAnimationFrame(() => {
      this._rafPending = false;
      this.render();
    });
  }

  applyWorldTransform(ctx) {
    ctx.translate(this.width / 2, this.height / 2);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(
      -this.width / (2 * this.zoom) + this.panX / this.zoom,
      -this.height / (2 * this.zoom) + this.panY / this.zoom
    );
  }

  redrawStatic() {
    const ctx = this.staticCtx;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    ctx.fillStyle = this.getCSSVariable("bgPrimary");
    ctx.fillRect(0, 0, this.width, this.height);

    this.applyWorldTransform(ctx);

    // фон
    this.drawBackground(ctx);

    // слои
    const entries = Object.entries(this.layers).sort((a, b) => a[1].zIndex - b[1].zIndex);
    for (const [layerId, layer] of entries) {
      if (!layer.enabled) continue;
      this.drawLayer(layerId, layer, ctx);
    }

    if (this.isEditing) this.drawGrid(ctx);

    ctx.restore();
    this._needsStaticRedraw = false;
  }

  render() {
    if (this._needsStaticRedraw) this.redrawStatic();

    this.ctx.save();
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.drawImage(this.staticCanvas, 0, 0, this.width, this.height);

    this.applyWorldTransform(this.ctx);
    this.drawDynamicOverlays();

    if (this.isEditing && this.currentPath.length > 0) {
      this.drawEditorOverlay(this.ctx);
    }

    this.ctx.restore();
    this.drawWatermark();
  }

  drawWatermark() {
    const text = "By GVCRP Map";
    this.ctx.save();
    this.ctx.globalAlpha = 0.55;
    this.ctx.font = "700 14px system-ui, -apple-system, Segoe UI, Roboto, Arial";
    this.ctx.textAlign = "center";
    this.ctx.textBaseline = "top";

    this.ctx.fillStyle = "rgba(0,0,0,0.35)";
    this.ctx.fillText(text, this.width / 2 + 1, 10 + 1);

    this.ctx.fillStyle = "rgba(255,255,255,0.75)";
    this.ctx.fillText(text, this.width / 2, 10);

    this.ctx.restore();
  }

  /* ============================================
     DRAW HELPERS
     ============================================ */

  drawGrid(ctx = this.ctx) {
    const gridSize = CONFIG.map.gridSize;
    const gridColor = this.getCSSVariable("colorBorder");

    ctx.save();
    ctx.strokeStyle = gridColor;
    ctx.globalAlpha = 0.1;
    ctx.lineWidth = 1 / this.zoom;

    for (let x = 0; x < this.width; x += gridSize) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.height);
      ctx.stroke();
    }

    for (let y = 0; y < this.height; y += gridSize) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.width, y);
      ctx.stroke();
    }

    ctx.restore();
  }

  drawLayer(layerId, layer, ctx = this.ctx) {
    if (!layer.objects || layer.objects.length === 0) return;

    if (layerId === "district") return this.drawDistricts(layer, ctx);
    if (layerId === "street") return this.drawStreets(layer, ctx);
    if (layerId === "texts") return this.drawTexts(layer, ctx);
    if (layerId === "boundaries") return;

    return this.drawBuildings(layer, layerId, ctx);
  }

  drawDistricts(layer, ctx = this.ctx) {
    for (const district of layer.objects) {
      if (!district.points || district.points.length < 3) continue;

      ctx.save();
      ctx.fillStyle = district.color || "#3498db";
      ctx.globalAlpha = CONFIG.styles.districts.defaultAlpha;

      ctx.beginPath();
      ctx.moveTo(district.points[0].x, district.points[0].y);
      for (const p of district.points.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      if (district.name && this.layers["district"]?.enabled) {
        const c = district.centroid || this.calculateCentroid(district.points);
        this.drawSimpleText(district.name, c.x, c.y, "center", null, ctx);
      }
    }
  }

  drawStreets(layer, ctx = this.ctx) {
    for (const street of layer.objects) {
      if (!street.points || street.points.length < 2) continue;

      ctx.save();
      ctx.strokeStyle = street.color || CONFIG.styles.lines.street;
      ctx.lineWidth = CONFIG.styles.lines.width / this.zoom;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      ctx.beginPath();
      ctx.moveTo(street.points[0].x, street.points[0].y);
      for (const p of street.points.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.restore();

      if (street.name && this.layers["street-names"]?.enabled) {
        const mid = street.points[Math.floor(street.points.length / 2)];
        this.drawSimpleText(street.name, mid.x, mid.y - 15, "center", null, ctx);
      }
    }
  }

  /* ============================================
     TEXT OBJECTS
     ============================================ */

  clampTextScale(v) {
    const minS = CONFIG.styles?.textObject?.minScale ?? 0.2;
    const maxS = CONFIG.styles?.textObject?.maxScale ?? 8;
    const n = Number(v);
    if (Number.isNaN(n)) return 1;
    return Math.max(minS, Math.min(maxS, n));
  }

  normRotationDeg(v) {
    let n = Number(v);
    if (Number.isNaN(n)) n = 0;
    n = n % 360;
    if (n < 0) n += 360;
    return n;
  }

  drawTexts(layer, ctx = this.ctx) {
    for (const obj of layer.objects) {
      if (obj.x === undefined || obj.y === undefined) continue;

      const text = (obj.text != null && String(obj.text).trim() !== "")
        ? String(obj.text)
        : (obj.name || (CONFIG.styles?.textObject?.defaultText ?? "Текст"));

      const rotation = this.normRotationDeg(obj.rotation ?? 0);
      const scale = this.clampTextScale(obj.scale ?? 1);

      this.drawTextObject(text, obj.x, obj.y, rotation, scale, obj.color, ctx);
    }
  }

  drawTextObject(text, x, y, rotationDeg, scale, color, ctx) {
    const baseFont = CONFIG.styles?.textObject?.baseFontSize ?? 22;
    const fontPx = (baseFont * scale) / this.zoom;
    const fontFamily = CONFIG.styles?.text?.fontFamily ?? "Arial";

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((rotationDeg * Math.PI) / 180);

    ctx.font = `700 ${fontPx}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.lineWidth = Math.max(1, 3 / this.zoom);
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.globalAlpha = 0.95;
    ctx.strokeText(text, 0, 0);

    ctx.fillStyle = color || this.getCSSVariable("textPrimary") || "#2c3e50";
    ctx.fillText(text, 0, 0);

    ctx.restore();
  }

  /* ============================================
     MARKERS / BUILDINGS
     ============================================ */

  drawMarkerIcon(obj, size, ctx) {
    const iconId = obj.iconId || CONFIG.markerDefaults?.iconId || "STANDART";
    const img = this.getMarkerIconImage(iconId);
    if (!img) return false;

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.25)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 2;
    ctx.globalAlpha = 1;
    ctx.drawImage(img, obj.x - size / 2, obj.y - size / 2, size, size);
    ctx.restore();
    return true;
  }

  drawBuildings(layer, layerId, ctx = this.ctx) {
    for (const obj of layer.objects) {
      if (obj.x === undefined || obj.y === undefined) continue;
      if (obj.type === "text") continue;

      const size = CONFIG.markers.size / this.zoom;

      if (layerId === "markers" || obj.type === "marker") {
        const drawn = this.drawMarkerIcon(obj, size, ctx);

        if (!drawn) {
          const color = obj.color || this.getCSSVariable("colorPrimary") || "#3498db";

          ctx.save();
          ctx.shadowColor = "rgba(0, 0, 0, 0.2)";
          ctx.shadowBlur = 8;
          ctx.shadowOffsetX = 2;
          ctx.shadowOffsetY = 2;

          ctx.fillStyle = color;
          ctx.fillRect(obj.x - size / 2, obj.y - size / 2, size, size);

          ctx.shadowColor = "transparent";
          ctx.strokeStyle = "rgba(0, 0, 0, 0.2)";
          ctx.lineWidth = CONFIG.styles.lines.width / this.zoom;
          ctx.strokeRect(obj.x - size / 2, obj.y - size / 2, size, size);
          ctx.restore();
        }
        continue;
      }

      const color = obj.color || (CONFIG.styles.buildings[obj.type] || "#95a5a6");

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.2)";
      ctx.shadowBlur = 8;
      ctx.shadowOffsetX = 2;
      ctx.shadowOffsetY = 2;

      ctx.fillStyle = color;
      ctx.globalAlpha = 1;
      ctx.fillRect(obj.x - size / 2, obj.y - size / 2, size, size);

      ctx.shadowColor = "transparent";
      ctx.strokeStyle = "rgba(0, 0, 0, 0.2)";
      ctx.lineWidth = CONFIG.styles.lines.width / this.zoom;
      ctx.strokeRect(obj.x - size / 2, obj.y - size / 2, size, size);
      ctx.restore();

      const houseLabel = obj.houseNumber || obj.name;
      if (houseLabel && this.layers["house-numbers"]?.enabled && layerId !== "markers") {
        this.drawSimpleText(houseLabel, obj.x, obj.y, "center", 8, ctx);
      }
    }
  }

  drawSimpleText(text, x, y, align = "left", fontSize = null, ctx = this.ctx) {
    ctx.save();
    ctx.fillStyle = this.getCSSVariable("textPrimary");
    ctx.font = `${(fontSize || CONFIG.styles.text.size) / this.zoom}px ${CONFIG.styles.text.fontFamily}`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.globalAlpha = 0.85;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  drawDynamicOverlays() {
    const sel = this.selectedObject;
    const hov = this.hoveredObject;
    if (!sel && !hov) return;

    const drawPathHighlight = (obj, isSelected) => {
      if (!obj || !obj.points || obj.points.length < 2) return;

      this.ctx.save();
      this.ctx.strokeStyle = this.getCSSVariable("colorPrimary");
      this.ctx.globalAlpha = isSelected ? 1 : 0.65;
      this.ctx.lineWidth = (isSelected ? CONFIG.styles.lines.selectedWidth : 3) / this.zoom;
      this.ctx.lineCap = "round";
      this.ctx.lineJoin = "round";

      this.ctx.beginPath();
      this.ctx.moveTo(obj.points[0].x, obj.points[0].y);
      for (const p of obj.points.slice(1)) this.ctx.lineTo(p.x, p.y);
      if (obj.type === "district" && obj.points.length >= 3) this.ctx.closePath();
      this.ctx.stroke();
      this.ctx.restore();
    };

    const drawPointHighlight = (obj, isSelected) => {
      if (!obj || obj.x === undefined || obj.y === undefined) return;
      const size = CONFIG.markers.size / this.zoom;

      this.ctx.save();
      this.ctx.shadowColor = "transparent";
      this.ctx.strokeStyle = this.getCSSVariable("colorPrimary");
      this.ctx.globalAlpha = isSelected ? 1 : 0.6;
      this.ctx.lineWidth = (isSelected ? CONFIG.styles.lines.selectedWidth : 2) / this.zoom;
      this.ctx.strokeRect(obj.x - size / 2, obj.y - size / 2, size, size);
      this.ctx.restore();
    };

    if (hov) {
      if (hov.points) drawPathHighlight(hov, false);
      else drawPointHighlight(hov, false);
    }

    if (sel) {
      if (sel.points) drawPathHighlight(sel, true);
      else drawPointHighlight(sel, true);
    }
  }

  drawEditorOverlay(ctx = this.ctx) {
    ctx.save();
    ctx.strokeStyle = this.getCSSVariable("colorPrimary");
    ctx.lineWidth = (this.currentTool === "district" ? 2 : 3) / this.zoom;
    ctx.globalAlpha = 0.7;

    ctx.beginPath();
    ctx.moveTo(this.currentPath[0].x, this.currentPath[0].y);
    for (const p of this.currentPath.slice(1)) ctx.lineTo(p.x, p.y);
    if (this.mousePos) ctx.lineTo(this.mousePos.x, this.mousePos.y);
    ctx.stroke();

    const primaryColor = this.getCSSVariable("colorPrimary");
    ctx.fillStyle = primaryColor;

    const pointSize = 5 / this.zoom;
    this.currentPath.forEach((p, i) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, pointSize, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "white";
      ctx.font = `bold ${10 / this.zoom}px Arial`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), p.x, p.y);
      ctx.fillStyle = primaryColor;
    });

    ctx.globalAlpha = 1;
    ctx.fillStyle = this.getCSSVariable("textPrimary");
    ctx.font = `bold ${14 / this.zoom}px Arial`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.shadowColor = "rgba(0, 0, 0, 0.3)";
    ctx.shadowBlur = 4;
    ctx.fillText("✓ КЛИК = добавить точку  |  ⊘ ДВОЙНОЙ КЛИК = завершить", 10, 10);
    ctx.restore();
  }

  /* ============================================
     INPUT EVENTS (Pointer Events + smooth pinch)
     ============================================ */

  setupEventListeners() {
    if (this.pointInfoPopupClose) {
      this.pointInfoPopupClose.addEventListener("click", () => this.hidePointInfoPopup());
    }

    document.addEventListener("click", (e) => {
      if (!this.pointInfoPopup || this.pointInfoPopup.classList.contains("hidden")) return;
      if (this.pointInfoPopup.contains(e.target)) return;
      if (e.target === this.canvas) return;
      this.hidePointInfoPopup();
    });

    // ====== WHEEL (ПК) ======
    this.canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const zoomFactor = (e.deltaY < 0) ? 1.1 : 1 / 1.1;
      this.zoomAt(e.clientX, e.clientY, zoomFactor);
      this.scheduleBackgroundRasterize(false);
    }, { passive: false });

    // ====== POINTER EVENTS (мышь/тач вместе) ======
    const pointers = new Map(); // pointerId -> {x,y}
    let isGesture = false;

    let lastPinchDist = 0;

    let lastTapTime = 0;
    let lastTapPos = { x: 0, y: 0 };

    const dist2 = (a, b) => {
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      return Math.sqrt(dx * dx + dy * dy);
    };

    const getCenter = (p1, p2) => ({ x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 });

    const startPanFrom = (pt) => {
      this._isPanning = true;
      this._panStartX = pt.x;
      this._panStartY = pt.y;
      this.markInteracting();
    };

    const movePanTo = (pt) => {
      const dx = pt.x - this._panStartX;
      const dy = pt.y - this._panStartY;
      this.pan(dx, dy);
      this._panStartX = pt.x;
      this._panStartY = pt.y;
    };

    const stopPan = () => {
      this._isPanning = false;
    };

    const handleDoubleTap = (x, y) => {
      this.zoomAt(x, y, 1.35);
      this.scheduleBackgroundRasterize(false);
    };

    // блокируем браузерный double-tap zoom на iOS/Android
    this.canvas.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });

    this.canvas.addEventListener("pointerdown", (e) => {
      try { this.canvas.setPointerCapture(e.pointerId); } catch {}

      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      // редактор: тап/клик (для одного pointer)
      if (this.isEditing && pointers.size === 1) {
        if (e.pointerType === "mouse") {
          if (e.button === 0) this.handleEditorMouseDown(e);
        } else {
          // touch: имитируем левую кнопку
          this.handleEditorMouseDown({ clientX: e.clientX, clientY: e.clientY, button: 0 });
        }
      }

      if (pointers.size === 1) {
        isGesture = false;

        // double tap только для тача
        if (e.pointerType !== "mouse") {
          const now = performance.now();
          const dt = now - lastTapTime;
          const dp = Math.hypot(e.clientX - lastTapPos.x, e.clientY - lastTapPos.y);

          if (dt < 280 && dp < 22) {
            handleDoubleTap(e.clientX, e.clientY);
            lastTapTime = 0;
          } else {
            lastTapTime = now;
            lastTapPos = { x: e.clientX, y: e.clientY };
          }
        }

        // пан: на ПК как было (ПКМ), на таче всегда
        if (e.pointerType === "mouse") {
          if (e.button === 2) startPanFrom({ x: e.clientX, y: e.clientY });
        } else {
          startPanFrom({ x: e.clientX, y: e.clientY });
        }
      }

      if (pointers.size === 2) {
        stopPan();
        isGesture = true;

        const pts = Array.from(pointers.values());
        lastPinchDist = dist2(pts[0], pts[1]);
        this.markInteracting();
      }

      e.preventDefault();
    }, { passive: false });

    this.canvas.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      // hover на ПК
      if (e.pointerType === "mouse" && this.isEditing && !this._isPanning && pointers.size === 1) {
        this.handleEditorMouseMove(e);
      }

      if (pointers.size === 1 && !isGesture) {
        if (this._isPanning) movePanTo({ x: e.clientX, y: e.clientY });
        e.preventDefault();
        return;
      }

      if (pointers.size === 2) {
        const pts = Array.from(pointers.values());
        const dist = dist2(pts[0], pts[1]);
        const center = getCenter(pts[0], pts[1]);

        if (lastPinchDist > 0) {
          let ratio = dist / lastPinchDist;
          ratio = Math.max(0.85, Math.min(1.15, ratio)); // ограничим скачки

          this.zoomAt(center.x, center.y, ratio);

          this.markInteracting();
          this.scheduleBackgroundRasterize(false);

          lastPinchDist = dist;
        }

        e.preventDefault();
        return;
      }
    }, { passive: false });

    const endPointer = (e) => {
      pointers.delete(e.pointerId);

      if (pointers.size === 0) {
        stopPan();
        isGesture = false;
        lastPinchDist = 0;
      }

      if (pointers.size === 1) {
        // после пинча остался один палец — можно продолжить пан
        const pt = Array.from(pointers.values())[0];
        if (pt) startPanFrom(pt);
        isGesture = false;
        lastPinchDist = 0;
      }
    };

    this.canvas.addEventListener("pointerup", (e) => {
      endPointer(e);
      e.preventDefault();
    }, { passive: false });

    this.canvas.addEventListener("pointercancel", (e) => {
      endPointer(e);
    }, { passive: false });

    // ====== контекстное меню (ПК RMB) ======
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    // ====== двойной клик (ПК) ======
    this.canvas.addEventListener("dblclick", (e) => {
      if (this.isEditing) this.handleEditorDoubleClick(e);
    });

    this.canvas.addEventListener("click", (e) => {
      if (!this.isEditing) this.handleViewerClick(e);
    });

    // ====== RESIZE ======
    window.addEventListener("resize", () => this.resizeCanvas());

    // visualViewport для мобилок (адресная строка / поворот)
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", () => this.resizeCanvas());
      window.visualViewport.addEventListener("scroll", () => this.resizeCanvas());
    }
  }

  /* ============================================
     EDITOR EVENTS
     ============================================ */

  handleEditorMouseDown(e) {
    const point = this.getCanvasCoordinates(e);

    if (this.currentTool === "pointer") {
      this.selectNearestObject(point);
      return;
    }

    if (this.currentTool === "street" || this.currentTool === "district") {
      this.currentPath.push(point);
      this.requestRender(false);
      return;
    }

    if (this.currentTool === "marker") {
      const iconId =
        (window.mapEditor && typeof window.mapEditor.getCurrentMarkerIconId === "function")
          ? window.mapEditor.getCurrentMarkerIconId()
          : (CONFIG.markerDefaults?.iconId ?? "DOT");

      const obj = this.addObject({
        type: "marker",
        x: point.x,
        y: point.y,
        name: "Метка " + (this.objects.filter(o => o.type === "marker").length + 1),
        color: this.getCSSVariable("colorPrimary") || "#3498db",
        iconId,
        houseNumber: "",
        description: ""
      });

      this.selectObject(obj.id);
      if (window.mapEditor) window.mapEditor.showNotification("Маркер добавлен", "success");
      return;
    }

    if (this.currentTool === "text") {
      const defaultText = CONFIG.styles?.textObject?.defaultText ?? "Текст";

      const obj = this.addObject({
        type: "text",
        x: point.x,
        y: point.y,
        name: "Текст " + (this.objects.filter(o => o.type === "text").length + 1),
        color: this.getCSSVariable("textPrimary") || "#2c3e50",
        text: defaultText,
        rotation: 0,
        scale: 1
      });

      this.selectObject(obj.id);
      if (window.mapEditor) {
        window.mapEditor.populateObjectForm(obj);
        window.mapEditor.showNotification("Текст добавлен", "success");
      }
    }
  }

  handleEditorMouseMove(e) {
    const point = this.getCanvasCoordinates(e);
    this.mousePos = point;

    if (this.currentTool === "pointer") {
      const id = this.getNearestObjectId(point);
      if (id !== this._lastHoverId) {
        this._lastHoverId = id;
        if (id) this.hoverObject(id);
        else this.unhoverObject();
        this.requestRender(false);
      }
      return;
    }

    this.requestRender(false);
  }

  handleEditorDoubleClick(e) {
    e.preventDefault();

    if (this.currentPath.length < 2) return;

    if (this.currentTool === "street") {
      this.addObject({
        type: "street",
        points: [...this.currentPath],
        name: "Улица " + (this.objects.filter(o => o.type === "street").length + 1),
        color: CONFIG.styles.lines.street
      });

      if (window.mapEditor) window.mapEditor.showNotification("Улица добавлена", "success");
    }

    if (this.currentTool === "district") {
      if (this.currentPath.length < 3) {
        if (window.mapEditor) window.mapEditor.showNotification("Для района нужно минимум 3 точки", "warning");
        return;
      }

      const centroid = this.calculateCentroid(this.currentPath);
      this.addObject({
        type: "district",
        points: [...this.currentPath],
        centroid,
        name: "Район " + (this.objects.filter(o => o.type === "district").length + 1),
        color: "#3498db"
      });

      if (window.mapEditor) window.mapEditor.showNotification("Район добавлен", "success");
    }

    this.currentPath = [];
    this.mousePos = null;

    this.requestRender(true);
  }

  selectNearestObject(point) {
    let nearest = null;
    let minDistance = 25;

    for (const obj of this.objects) {
      const d = this.distanceToObject(point, obj);
      if (d !== null && d < minDistance) {
        minDistance = d;
        nearest = obj;
      }
    }

    if (nearest) this.selectObject(nearest.id);
    else this.deselectObject();
  }

  getNearestObjectId(point) {
    let nearestId = null;
    let minDistance = 25;

    for (const obj of this.objects) {
      const d = this.distanceToObject(point, obj);
      if (d !== null && d < minDistance) {
        minDistance = d;
        nearestId = obj.id;
      }
    }

    return nearestId;
  }

  distanceToObject(point, obj) {
    if (!obj) return null;

    if (obj.x !== undefined && obj.y !== undefined) {
      return Math.hypot(obj.x - point.x, obj.y - point.y);
    }

    if (obj.points && obj.points.length > 1) {
      return this.distanceToPath(point, obj.points);
    }

    return null;
  }

  distanceToPath(point, path) {
    let minDistance = Infinity;
    for (let i = 0; i < path.length - 1; i++) {
      minDistance = Math.min(minDistance, this.distanceToSegment(point, path[i], path[i + 1]));
    }
    return minDistance;
  }

  distanceToSegment(point, p1, p2) {
    const A = point.x - p1.x;
    const B = point.y - p1.y;
    const C = p2.x - p1.x;
    const D = p2.y - p1.y;

    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    let param = -1;
    if (lenSq !== 0) param = dot / lenSq;

    let xx, yy;
    if (param < 0) { xx = p1.x; yy = p1.y; }
    else if (param > 1) { xx = p2.x; yy = p2.y; }
    else { xx = p1.x + param * C; yy = p1.y + param * D; }

    const dx = point.x - xx;
    const dy = point.y - yy;
    return Math.sqrt(dx * dx + dy * dy);
  }

  calculateCentroid(points) {
    const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: sum.x / points.length, y: sum.y / points.length };
  }

  /* ============================================
     SAVE / LOAD (realtime)
     ============================================ */

  saveMapData() {
    const dataObjects = this.objects;

    if (CONFIG.realtime?.enabled) {
      // если нет соединения — это НЕ сохранено
      const ok = this.sendAction({ type: "REPLACE_ALL", payload: { objects: dataObjects } });
      return ok; // true только если реально ушло в ws
    }

    if (CONFIG.storage.type === "localStorage") {
      try {
        const data = {
          version: "1.0",
          objects: dataObjects,
          metadata: { savedAt: new Date().toISOString() }
        };
        localStorage.setItem(CONFIG.storage.key, JSON.stringify(data));
        return true;
      } catch {
        return false;
      }
    }

    return false;
  }

  loadMapData() {
    // ✅ ВСЕГДА коннектимся, если realtime включен
    if (CONFIG.realtime?.enabled) {
      this.connectRealtime();
    }

    // storage realtime — данные придут снапшотом, localStorage — локально
    if (CONFIG.storage.type === "realtime") {
      return;
    }

    if (CONFIG.storage.type === "localStorage") {
      try {
        const raw = localStorage.getItem(CONFIG.storage.key);
        if (raw) {
          const parsed = JSON.parse(raw);
          this.objects = Array.isArray(parsed.objects) ? parsed.objects : [];
        } else {
          this.objects = [];
        }
      } catch {
        this.objects = [];
      }
      this.rebuildLayerIndex();
      this._needsStaticRedraw = true;
      this.requestRender(true);
    }
  }


  clearMapData() {
    if (confirm("Вы уверены? Все данные карты будут удалены!")) {
      this.objects = [];
      this.rebuildLayerIndex();
      this.deselectObject();
      this._needsStaticRedraw = true;
      this.requestRender(true);

      if (CONFIG.storage.type === "realtime") {
        this.sendAction({ type: "CLEAR_ALL", payload: {} });
      } else if (CONFIG.storage.type === "localStorage") {
        localStorage.removeItem(CONFIG.storage.key);
      }
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  window.cityMap = new CityMap("mapCanvas");
});
