(() => {
  "use strict";

  const CONFIG = window.PC35_CONFIG || {};
  const KNOWN_EVENTS = new Set(["conversation.created", "message.created", "message.completed", "message.failed"]);
  const state = {
    stats: null,
    topics: [],
    conversations: [],
    offset: 0,
    limit: CONFIG.pageSize || 20,
    filters: { tema_id: "", desde: "", hasta: "" },
    logs: [],
    eventIds: new Set(),
    ws: null,
    wsTimer: null,
    pollTimer: null,
    refreshTimer: null,
    refreshPromise: null,
    refreshQueued: false,
    wsAttempts: 0,
    wsClosing: false,
    detail: { open: false, conversationId: "", opener: null, requestToken: 0 }
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    alert: $("monitor-alert"), refresh: $("refresh-button"), wsStatus: $("websocket-status"), apiStatus: $("api-status"),
    statConversations: $("stat-conversations"), statMessages: $("stat-messages"), statTopics: $("stat-topics"), statActivity: $("stat-activity"),
    activityChart: $("activity-chart"), activityStatus: $("activity-status"), topicChart: $("topic-chart"), topicStatus: $("topic-status"), updated: $("last-updated"),
    filters: $("filters-form"), topicFilter: $("topic-filter"), dateFrom: $("date-from"), dateTo: $("date-to"), clearFilters: $("clear-filters"),
    table: $("conversation-table"), conversationStatus: $("conversation-status"), pagination: $("monitor-pagination"), pageLabel: $("monitor-page-label"), previous: $("monitor-previous"), next: $("monitor-next"),
    detail: $("conversation-detail"), backdrop: $("detail-backdrop"), detailTitle: $("detail-title"), detailMeta: $("detail-meta"), detailMessages: $("detail-messages"), closeDetail: $("close-detail"),
    eventLog: $("event-log"), eventCount: $("events-count")
  };

  class MonitorError extends Error {
    constructor(message, status) { super(message); this.name = "MonitorError"; this.status = status || 0; }
  }

  function apiUrl(path, params = {}) {
    const base = String(CONFIG.apiBaseUrl || "").replace(/\/$/, "");
    const url = new URL(`${base}${path}`, window.location.href);
    Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value); });
    return url.toString();
  }

  function dateTime(value, options = {}) {
    if (!value) return "Fecha no disponible";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "Fecha no disponible";
    return new Intl.DateTimeFormat("es-MX", { dateStyle: options.dateStyle || "medium", timeStyle: options.timeStyle || undefined }).format(parsed);
  }

  function showAlert(message) { els.alert.textContent = message; els.alert.className = "error-box monitor-alert"; els.alert.hidden = !message; }
  function clearAlert() { els.alert.hidden = true; els.alert.textContent = ""; }
  function explain(status) { return ({ 400: "La consulta tiene parámetros inválidos.", 401: "El API rechazó la autorización.", 404: "La ruta o el recurso no existe.", 429: "El API limitó temporalmente las solicitudes.", 500: "El backend reportó un error interno.", 503: "El API no está disponible por ahora.", 504: "La consulta agotó el tiempo de espera." })[status] || `El API respondió con el código ${status}.`; }

  async function get(path, params) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), CONFIG.requestTimeoutMs || 15000);
    try {
      const response = await fetch(apiUrl(path, params), { method: "GET", signal: controller.signal });
      const raw = await response.text();
      let data;
      try { data = raw ? JSON.parse(raw) : null; } catch (_) { throw new MonitorError("El API devolvió HTML u otro formato no JSON.", response.status); }
      if (!response.ok) throw new MonitorError(explain(response.status), response.status);
      return data;
    } catch (error) {
      if (error.name === "AbortError") throw new MonitorError("La consulta agotó el tiempo de espera.", 504);
      if (error instanceof MonitorError) throw error;
      throw new MonitorError("No se pudo conectar con el API público.", 0);
    } finally { window.clearTimeout(timer); }
  }

  function topicClass(id) { return `topic-${Number(id) || 0}`; }
  function topicColor(id) { return ({ 1: "#a78bfa", 2: "#007aff", 3: "#34c759", 4: "#ff76a7", 5: "#ffd60a" })[Number(id)] || "#007aff"; }
  function updateTimestamp() { els.updated.textContent = `Actualizado ${dateTime(new Date().toISOString(), { dateStyle: "short", timeStyle: "short" })}`; }

  function animateNumber(element, value) {
    const target = Number(value);
    if (!Number.isFinite(target)) { element.textContent = "—"; return; }
    const previous = Number(element.dataset.value || 0);
    element.dataset.value = String(target);
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) { element.textContent = String(target); return; }
    const started = performance.now();
    const tick = (now) => {
      const progress = Math.min(1, (now - started) / 380);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = String(Math.round(previous + (target - previous) * eased));
      if (progress < 1) window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  }

  const EVENT_PRESENTATION = Object.freeze({
    "conversation.created": { label: "Conversación creada", className: "event-created" },
    "message.created": { label: "Mensaje enviado", className: "event-sent" },
    "message.completed": { label: "Respuesta del asistente", className: "event-completed" },
    "message.failed": { label: "Error al generar respuesta", className: "event-failed" },
    "websocket.connected": { label: "Conexión iniciada", className: "event-completed" },
    "monitor.started": { label: "Monitor iniciado", className: "event-info" },
    "websocket.reconnecting": { label: "Reconectando", className: "event-reconnecting" },
    "websocket.disconnected": { label: "Conexión interrumpida", className: "event-info" },
    "polling.started": { label: "Actualización automática HTTP", className: "event-info" },
    "Actualización": { label: "Actualización", className: "event-info" }
  });

  function eventPresentation(type) { return EVENT_PRESENTATION[type] || { label: type || "Evento recibido", className: "event-info" }; }
  function conversationTitle(id) {
    const conversation = state.conversations.find((item) => String(item.id) === String(id));
    return conversation ? (conversation.titulo || String(id)) : String(id || "");
  }
  function renderEventLog() {
    els.eventLog.replaceChildren();
    state.logs.forEach((entry) => {
      const row = document.createElement("li");
      const presentation = eventPresentation(entry.type);
      const label = document.createElement("span"); label.className = `event-type ${presentation.className}`; label.textContent = presentation.label;
      const info = document.createElement("span"); info.textContent = entry.conversationId ? conversationTitle(entry.conversationId) : (entry.detail || "Evento recibido");
      const time = document.createElement("span"); time.className = "event-time"; time.textContent = dateTime(entry.at, { dateStyle: "short", timeStyle: "short" });
      row.append(label, info, time); els.eventLog.append(row);
    });
    if (!state.logs.length) { const empty = document.createElement("li"); empty.className = "event-empty"; empty.textContent = "Todavía no se han recibido eventos."; els.eventLog.append(empty); }
    els.eventCount.textContent = `${state.logs.length} ${state.logs.length === 1 ? "evento" : "eventos"}`;
  }
  function logEvent(type, detail = "", conversationId = "") {
    state.logs.unshift({ type, detail, conversationId, at: new Date().toISOString() });
    state.logs = state.logs.slice(0, 12);
    renderEventLog();
  }

  function setRealtimeStatus(label, kind) {
    const dot = els.wsStatus.querySelector(".status-dot");
    const text = els.wsStatus.querySelector("span:last-child");
    dot.className = `status-dot ${kind || ""}`; text.textContent = label;
  }

  function renderActivity(points) {
    els.activityChart.replaceChildren();
    const ordered = Array.isArray(points) ? points.slice().sort((a, b) => String(a.fecha_utc || "").localeCompare(String(b.fecha_utc || ""))) : [];
    if (!ordered.length) { const empty = document.createElement("div"); empty.className = "empty-state"; empty.textContent = "Sin actividad diaria disponible."; els.activityChart.append(empty); els.activityStatus.textContent = "El API no devolvió puntos para este periodo."; return; }
    const width = 640; const height = 220; const left = 32; const right = 15; const top = 16; const bottom = 30; const max = Math.max(1, ...ordered.map((item) => Number(item.total_mensajes) || 0)); const chartWidth = width - left - right; const chartHeight = height - top - bottom;
    const x = (index) => left + (ordered.length === 1 ? chartWidth / 2 : index * chartWidth / (ordered.length - 1)); const y = (value) => top + chartHeight - ((Number(value) || 0) / max) * chartHeight;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", `0 0 ${width} ${height}`); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "Actividad diaria registrada");
    [0, .5, 1].forEach((ratio) => { const grid = document.createElementNS("http://www.w3.org/2000/svg", "line"); grid.setAttribute("x1", left); grid.setAttribute("x2", width - right); grid.setAttribute("y1", y(max * ratio)); grid.setAttribute("y2", y(max * ratio)); grid.setAttribute("class", "chart-grid-line"); svg.append(grid); });
    const coords = ordered.map((item, index) => [x(index), y(item.total_mensajes)]); const path = coords.map(([cx, cy], index) => `${index ? "L" : "M"}${cx} ${cy}`).join(" ");
    const area = document.createElementNS("http://www.w3.org/2000/svg", "path"); area.setAttribute("d", `${path} L ${x(ordered.length - 1)} ${top + chartHeight} L ${x(0)} ${top + chartHeight} Z`); area.setAttribute("class", "chart-area");
    const line = document.createElementNS("http://www.w3.org/2000/svg", "path"); line.setAttribute("d", path); line.setAttribute("class", "chart-line"); svg.append(area, line);
    ordered.forEach((item, index) => {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle"); circle.setAttribute("cx", coords[index][0]); circle.setAttribute("cy", coords[index][1]); circle.setAttribute("r", "4"); circle.setAttribute("class", "chart-point");
      const title = document.createElementNS("http://www.w3.org/2000/svg", "title"); title.textContent = `${item.fecha_utc || "Fecha UTC"}: ${Number(item.total_mensajes) || 0} mensajes`; circle.append(title); svg.append(circle);
      if (index === 0 || index === ordered.length - 1 || ordered.length <= 7) { const label = document.createElementNS("http://www.w3.org/2000/svg", "text"); label.setAttribute("x", coords[index][0]); label.setAttribute("y", height - 8); label.setAttribute("text-anchor", index === 0 ? "start" : index === ordered.length - 1 ? "end" : "middle"); label.setAttribute("class", "chart-label"); label.textContent = item.fecha_utc || ""; svg.append(label); }
    });
    els.activityChart.append(svg); els.activityStatus.textContent = `${ordered.length} ${ordered.length === 1 ? "día" : "días"} recibidos · fechas UTC.`;
  }

  function renderTopics(topics) {
    els.topicChart.replaceChildren();
    if (!Array.isArray(topics) || !topics.length) { const empty = document.createElement("div"); empty.className = "empty-state"; empty.textContent = "Sin distribución por tema disponible."; els.topicChart.append(empty); els.topicStatus.textContent = "El API no devolvió temas."; return; }
    const max = Math.max(1, ...topics.map((topic) => Number(topic.total_conversaciones) || 0));
    topics.forEach((topic) => {
      const row = document.createElement("div"); row.className = "topic-row";
      const label = document.createElement("span"); label.className = "topic-row-label"; label.textContent = topic.tema || topic.clave || `Tema ${topic.tema_id}`;
      const track = document.createElement("span"); track.className = "topic-track"; const fill = document.createElement("span"); fill.className = "topic-fill"; fill.style.background = topicColor(topic.tema_id); fill.style.width = `${((Number(topic.total_conversaciones) || 0) / max) * 100}%`; track.append(fill);
      const value = document.createElement("span"); value.className = "topic-row-value"; value.textContent = String(Number(topic.total_conversaciones) || 0); row.append(label, track, value); els.topicChart.append(row);
    });
    els.topicStatus.textContent = `${topics.length} temas recibidos desde el API.`;
  }

  function populateTopicFilter(topics) {
    const selected = state.filters.tema_id; els.topicFilter.replaceChildren(); const all = document.createElement("option"); all.value = ""; all.textContent = "Todos los temas"; els.topicFilter.append(all);
    topics.forEach((topic) => { const option = document.createElement("option"); option.value = topic.tema_id; option.textContent = topic.tema || topic.clave || `Tema ${topic.tema_id}`; els.topicFilter.append(option); }); els.topicFilter.value = selected;
  }

  function renderConversations() {
    els.table.replaceChildren();
    if (!state.conversations.length) {
      const row = document.createElement("tr"); const cell = document.createElement("td"); cell.colSpan = 5; cell.className = "table-empty"; cell.textContent = "No hay conversaciones para los filtros actuales."; row.append(cell); els.table.append(row);
    } else {
      state.conversations.forEach((conversation) => {
        const id = String(conversation.id); const row = document.createElement("tr");
        const titleCell = document.createElement("td"); const title = document.createElement("button"); title.type = "button"; title.className = "conversation-link"; title.dataset.conversationId = id; title.textContent = conversation.titulo || "Conversación sin título"; titleCell.append(title);
        const topic = document.createElement("td"); const badge = document.createElement("span"); badge.className = `topic-badge ${topicClass(conversation.tema_id)}`; badge.textContent = conversation.tema || `Tema ${conversation.tema_id || "sin clasificar"}`; topic.append(badge);
        const count = document.createElement("td"); count.textContent = conversation.total_mensajes == null ? "—" : String(conversation.total_mensajes);
        const updated = document.createElement("td"); updated.textContent = dateTime(conversation.actualizada_en || conversation.creada_en);
        const action = document.createElement("td"); const view = document.createElement("button"); view.type = "button"; view.className = "button button-quiet button-small"; view.dataset.conversationId = id; view.textContent = "Ver"; action.append(view);
        row.append(titleCell, topic, count, updated, action); els.table.append(row);
      });
    }
    const hasNext = state.conversations.length >= state.limit; els.pagination.hidden = !(state.offset > 0 || hasNext); els.previous.disabled = state.offset === 0; els.next.disabled = !hasNext; els.pageLabel.textContent = `Página ${Math.floor(state.offset / state.limit) + 1}`;
  }

  function currentParams() { return { tema_id: state.filters.tema_id, desde: state.filters.desde, hasta: state.filters.hasta, limit: state.limit, offset: state.offset }; }

  async function loadStats() {
    const data = await get(CONFIG.apiPaths.stats); if (!data || !data.resumen) throw new MonitorError("La respuesta de estadísticas no tiene el formato esperado.", 200);
    state.stats = data; animateNumber(els.statConversations, data.resumen.total_conversaciones); animateNumber(els.statMessages, data.resumen.total_mensajes); animateNumber(els.statTopics, data.resumen.total_temas); animateNumber(els.statActivity, data.resumen.actividad_24h); renderActivity(data.actividad_diaria);
  }
  async function loadTopics() {
    const data = await get(CONFIG.apiPaths.topics); if (!data || !Array.isArray(data.temas)) throw new MonitorError("La respuesta de temas no tiene el formato esperado.", 200);
    state.topics = data.temas; populateTopicFilter(state.topics); renderTopics(state.topics);
  }
  async function loadConversations() {
    els.conversationStatus.textContent = "Cargando…"; const data = await get(CONFIG.apiPaths.conversations, currentParams()); if (!data || !Array.isArray(data.conversaciones)) throw new MonitorError("La respuesta de conversaciones no tiene el formato esperado.", 200);
    state.conversations = data.conversaciones; renderConversations(); renderEventLog(); els.conversationStatus.textContent = `${state.conversations.length} resultados`; els.apiStatus.textContent = "API pública disponible"; updateTimestamp(); if (state.detail.open && state.detail.conversationId) updateDetailMeta(state.detail.conversationId);
  }

  async function refreshAll(source = "manual", shouldLog = Boolean(source)) {
    if (state.refreshPromise) { state.refreshQueued = true; return state.refreshPromise; }
    clearAlert(); els.refresh.disabled = true;
    state.refreshPromise = Promise.allSettled([loadStats(), loadTopics(), loadConversations()]).then(async (results) => {
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length) { showAlert(`${failures.length} consulta${failures.length === 1 ? "" : "s"} no pudo completarse. Revisa el estado y vuelve a actualizar.`); els.apiStatus.textContent = "API con errores"; }
      else { updateTimestamp(); if (shouldLog) logEvent("Actualización", source); }
      if (state.detail.open && state.detail.conversationId) await loadDetailMessages(state.detail.conversationId, { keepScroll: true });
    }).finally(() => {
      state.refreshPromise = null; els.refresh.disabled = false;
      if (state.refreshQueued) { state.refreshQueued = false; refreshAll("Actualización agrupada", false); }
    });
    return state.refreshPromise;
  }

  function isCurrentDetail(id, token) { return state.detail.open && String(state.detail.conversationId) === String(id) && state.detail.requestToken === token; }
  function updateDetailMeta(id) { const conversation = state.conversations.find((item) => String(item.id) === String(id)); els.detailTitle.textContent = conversation ? (conversation.titulo || "Conversación") : "Mensajes"; els.detailMeta.textContent = conversation ? `${conversation.tema || "Tema sin clasificar"} · ${conversation.estado || "Sin estado"}` : ""; }
  function detailMessageState(text, className = "table-empty") { const message = document.createElement("div"); message.className = className; message.textContent = text; els.detailMessages.replaceChildren(message); }

  function renderDetailMessages(messages) {
    els.detailMessages.replaceChildren();
    if (!messages.length) { detailMessageState("Esta conversación no tiene mensajes."); return; }
    messages.forEach((message) => {
      const item = document.createElement("article"); item.className = `detail-message ${message.rol === "user" ? "user" : "assistant"}`;
      const head = document.createElement("div"); head.className = "detail-message-head"; const role = document.createElement("span"); role.textContent = message.rol === "user" ? "Usuario" : "PC35"; const date = document.createElement("span"); date.textContent = dateTime(message.creado_en || message.creada_en, { dateStyle: "short", timeStyle: "short" }); head.append(role, date);
      const content = document.createElement("div");
      if (message.rol === "user") content.textContent = message.contenido || "";
      else { content.className = "markdown-body"; content.append(window.PC35Markdown ? window.PC35Markdown.render(message.contenido || "") : document.createTextNode(message.contenido || "")); }
      item.append(head, content); els.detailMessages.append(item);
    });
  }

  async function loadDetailMessages(id, options = {}) {
    if (!state.detail.open || String(state.detail.conversationId) !== String(id)) return;
    const token = ++state.detail.requestToken; updateDetailMeta(id); if (!options.keepScroll) detailMessageState("Cargando mensajes…");
    try {
      const data = await get(`${CONFIG.apiPaths.conversations}/${encodeURIComponent(String(id))}/messages`, { limit: CONFIG.messagePageSize || 100, offset: 0 });
      if (!data || !Array.isArray(data.mensajes)) throw new MonitorError("La respuesta de mensajes no tiene el formato esperado.", 200);
      if (!isCurrentDetail(id, token)) return; renderDetailMessages(data.mensajes);
    } catch (error) {
      if (!isCurrentDetail(id, token)) return; detailMessageState(error.message || "No se pudieron cargar los mensajes.", "error-box");
    }
  }

  function syncDetailVisibility() {
    const open = state.detail.open; els.detail.hidden = !open; els.backdrop.hidden = !open; els.detail.setAttribute("aria-hidden", String(!open)); document.body.style.overflow = open ? "hidden" : "";
  }
  function openDetail(id, opener) { if (!id) return; state.detail.open = true; state.detail.conversationId = String(id); state.detail.opener = opener || null; state.detail.requestToken += 1; syncDetailVisibility(); updateDetailMeta(id); detailMessageState("Cargando mensajes…"); loadDetailMessages(id).catch(() => {}); }
  function closeDetail() { const opener = state.detail.opener; state.detail.open = false; state.detail.conversationId = ""; state.detail.opener = null; state.detail.requestToken += 1; syncDetailVisibility(); if (opener && document.contains(opener)) opener.focus(); }

  function scheduleRefresh(source) { window.clearTimeout(state.refreshTimer); state.refreshTimer = window.setTimeout(() => { state.refreshTimer = null; refreshAll(source, false).catch(() => {}); }, 650); }
  function startPolling() { if (state.pollTimer || document.hidden || (state.ws && state.ws.readyState === WebSocket.OPEN)) return; setRealtimeStatus(CONFIG.websocketEnabled ? "Reconectando…" : "Actualización automática HTTP", CONFIG.websocketEnabled ? "warning" : "info"); logEvent("polling.started"); state.pollTimer = window.setInterval(() => { if (!document.hidden && !(state.ws && state.ws.readyState === WebSocket.OPEN)) refreshAll("Actualización HTTP automática", false); }, 30000); }
  function stopPolling() { window.clearInterval(state.pollTimer); state.pollTimer = null; }
  function rememberEvent(id) { if (!id) return true; const key = String(id); if (state.eventIds.has(key)) return false; state.eventIds.add(key); if (state.eventIds.size > 300) state.eventIds.delete(state.eventIds.values().next().value); return true; }

  function handleSocketMessage(raw) {
    let payload;
    try { payload = JSON.parse(raw); } catch (_) { logEvent("WebSocket", "Mensaje no JSON descartado"); return; }
    if (payload && payload.data && typeof payload.data === "object" && !payload.type && !payload.event && !payload.event_type) payload = { ...payload.data, event_id: payload.event_id || payload.data.event_id };
    const type = payload && (payload.type || payload.event || payload.event_type);
    if (!payload || typeof payload !== "object" || !type || !KNOWN_EVENTS.has(type)) { const unknownType = payload && typeof payload === "object" ? payload.type || payload.event || payload.event_type : ""; logEvent(unknownType ? String(unknownType).slice(0, 100) : "WebSocket", "Evento no reconocido descartado"); return; }
    if (!rememberEvent(payload.event_id)) return;
    const conversationId = payload.conversation_id || payload.conversationId || ""; logEvent(type, "", conversationId); scheduleRefresh(type);
  }

  function connectWebSocket() {
    if (!CONFIG.websocketEnabled || state.wsClosing || state.ws || state.wsTimer || document.hidden) return;
    if (!CONFIG.websocketUrl || typeof WebSocket === "undefined") { setRealtimeStatus("Actualización automática HTTP", "info"); startPolling(); return; }
    setRealtimeStatus(state.wsAttempts ? "Reconectando…" : "Conectando…", "warning");
    try {
      const socket = new WebSocket(CONFIG.websocketUrl); state.ws = socket;
      socket.addEventListener("open", () => { state.wsAttempts = 0; stopPolling(); setRealtimeStatus("Conectado en tiempo real", "online"); logEvent("websocket.connected"); });
      socket.addEventListener("message", (event) => handleSocketMessage(event.data));
      socket.addEventListener("error", () => setRealtimeStatus("Reconectando…", "warning"));
      socket.addEventListener("close", () => { state.ws = null; logEvent("websocket.disconnected"); if (state.wsClosing) { setRealtimeStatus("Desconectado", "offline"); return; } setRealtimeStatus("Reconectando…", "warning"); startPolling(); logEvent("websocket.reconnecting"); const delay = Math.min(1000 * (2 ** state.wsAttempts), 30000); state.wsAttempts += 1; state.wsTimer = window.setTimeout(() => { state.wsTimer = null; connectWebSocket(); }, delay); });
    } catch (_) { state.ws = null; setRealtimeStatus("Actualización automática HTTP", "info"); startPolling(); }
  }

  function closeWebSocket() { state.wsClosing = true; window.clearTimeout(state.wsTimer); window.clearTimeout(state.refreshTimer); stopPolling(); if (state.ws) state.ws.close(1000, "Página cerrada"); }

  els.filters.addEventListener("submit", (event) => { event.preventDefault(); state.filters = { tema_id: els.topicFilter.value, desde: els.dateFrom.value, hasta: els.dateTo.value }; state.offset = 0; loadConversations().catch((error) => showAlert(error.message)); });
  els.clearFilters.addEventListener("click", () => { els.topicFilter.value = ""; els.dateFrom.value = ""; els.dateTo.value = ""; state.filters = { tema_id: "", desde: "", hasta: "" }; state.offset = 0; loadConversations().catch((error) => showAlert(error.message)); });
  els.previous.addEventListener("click", () => { state.offset = Math.max(0, state.offset - state.limit); loadConversations().catch((error) => showAlert(error.message)); });
  els.next.addEventListener("click", () => { if (!els.next.disabled) { state.offset += state.limit; loadConversations().catch((error) => showAlert(error.message)); } });
  els.table.addEventListener("click", (event) => { const button = event.target.closest("[data-conversation-id]"); if (button) openDetail(button.dataset.conversationId, button); });
  els.closeDetail.addEventListener("click", closeDetail); els.backdrop.addEventListener("click", closeDetail);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && state.detail.open) closeDetail(); });
  els.refresh.addEventListener("click", () => refreshAll("Actualización manual", true));
  document.addEventListener("visibilitychange", () => { if (document.hidden) { stopPolling(); return; } if (!state.ws || state.ws.readyState !== WebSocket.OPEN) { startPolling(); if (CONFIG.websocketEnabled && !state.wsTimer) connectWebSocket(); } refreshAll("Pestaña visible", false); });
  window.addEventListener("beforeunload", closeWebSocket);

  syncDetailVisibility(); logEvent("monitor.started"); refreshAll("Carga inicial", false);
  if (CONFIG.websocketEnabled) connectWebSocket(); else { setRealtimeStatus("Actualización automática HTTP", "info"); startPolling(); }
})();
