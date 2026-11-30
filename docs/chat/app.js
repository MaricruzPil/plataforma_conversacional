(() => {
  "use strict";

  const CONFIG = window.PC35_CONFIG || {};
  const TOPICS = [
    { id: 1, name: "Inteligencia artificial", icon: "icon-spark" },
    { id: 2, name: "Redes", icon: "icon-network" },
    { id: 3, name: "Programación", icon: "icon-code" },
    { id: 4, name: "Bases de datos", icon: "icon-database" },
    { id: 5, name: "Internet de las cosas", icon: "icon-iot" }
  ];
  const STORAGE = { selected: "pc35.chat.selectedConversation", pending: "pc35.chat.pendingRequests" };
  const initialPending = readPending();
  const state = { conversations: [], messages: [], localMessages: new Map(), selectedId: readStorage(STORAGE.selected) || (initialPending[0] && initialPending[0].conversation_id) || "", offset: 0, query: "", isSending: false, isCreating: false, listError: false, lastSentAt: 0, pending: initialPending };
  const $ = (id) => document.getElementById(id);
  const els = {
    sidebar: $("conversation-sidebar"), list: $("conversation-list"), listStatus: $("conversation-list-status"), search: $("conversation-search"), pagination: $("conversation-pagination"), pageLabel: $("conversation-page-label"), previous: $("previous-conversations"), next: $("next-conversations"),
    newButton: $("new-conversation-button"), newForm: $("new-conversation-form"), newBackdrop: $("new-conversation-backdrop"), cancelNew: $("cancel-new-conversation"), cancelNewSecondary: $("cancel-new-conversation-secondary"), topic: $("new-topic"), title: $("new-title"), createButton: $("create-conversation"), createHelp: $("create-help"),
    openSidebar: $("open-sidebar"), closeSidebar: $("close-sidebar"), conversationTitle: $("conversation-title"), conversationMeta: $("conversation-meta"), messages: $("messages-panel"), alert: $("chat-alert"), form: $("message-form"), input: $("message-input"), characterCount: $("character-count"), sendButton: $("send-button"), toast: $("toast")
  };

  class AppError extends Error {
    constructor(message, status, options = {}) { super(message); this.name = "AppError"; this.status = status || 0; this.uncertain = Boolean(options.uncertain); this.code = options.code || ""; }
  }

  function readStorage(key) { try { return window.localStorage.getItem(key) || ""; } catch (_) { return ""; } }
  function writeStorage(key, value) { try { window.localStorage.setItem(key, value); } catch (_) { /* almacenamiento opcional */ } }
  function readPending() { try { const value = JSON.parse(window.localStorage.getItem(STORAGE.pending) || "[]"); return Array.isArray(value) ? value : []; } catch (_) { return []; } }
  function writePending() { try { window.localStorage.setItem(STORAGE.pending, JSON.stringify(state.pending.slice(-20))); } catch (_) { /* almacenamiento opcional */ } }
  function upsertPending(item) { const index = state.pending.findIndex((entry) => entry.request_id === item.request_id); if (index >= 0) state.pending[index] = { ...state.pending[index], ...item }; else state.pending.push(item); writePending(); }
  function removePending(requestId) { state.pending = state.pending.filter((item) => item.request_id !== requestId); writePending(); }
  function pendingForConversation(id) { return state.pending.filter((item) => String(item.conversation_id) === String(id)); }
  function topicName(id) { return (TOPICS.find((topic) => Number(topic.id) === Number(id)) || {}).name || "Tema sin clasificar"; }
  function topicSymbol(id) { return (TOPICS.find((topic) => Number(topic.id) === Number(id)) || {}).icon || "icon-book"; }
  function formatDate(value, options = {}) { if (!value) return "Fecha no disponible"; const date = new Date(value); if (Number.isNaN(date.getTime())) return "Fecha no disponible"; return new Intl.DateTimeFormat("es-MX", { dateStyle: options.dateStyle || "medium", timeStyle: options.timeStyle || undefined }).format(date); }
  function formatCompactDate(value) { if (!value) return "Sin fecha"; const date = new Date(value); if (Number.isNaN(date.getTime())) return "Sin fecha"; return new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short" }).format(date); }
  function uuid() { if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID(); return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; const v = c === "x" ? r : (r & 0x3 | 0x8); return v.toString(16); }); }
  function textFromData(data, fallback) { return data && (data.error_message || data.message || data.error || data.detail) || fallback; }
  function statusExplanation(status) { return ({ 400: "La solicitud no es válida. Revisa los datos.", 401: "El servicio rechazó la autorización interna.", 404: "No se encontró la conversación o la solicitud.", 409: "Hay un conflicto con el estado de la conversación.", 429: "Se alcanzó el límite temporal de solicitudes.", 502: "No se pudo generar la respuesta en este momento.", 503: "El almacenamiento aún no confirmó la operación.", 504: "El servicio tardó demasiado en responder." })[status] || `El servicio respondió con el código ${status}.`; }
  function iconElement(symbol) { const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("class", "icon"); svg.setAttribute("aria-hidden", "true"); const use = document.createElementNS("http://www.w3.org/2000/svg", "use"); use.setAttribute("href", `../assets/icons.svg#${symbol}`); svg.append(use); return svg; }
  function createBotAvatar(className = "") { const avatar = document.createElement("div"); avatar.className = `bot-avatar ${className}`.trim(); avatar.setAttribute("aria-hidden", "true"); const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", "0 0 64 64"); const add = (name, attrs) => { const node = document.createElementNS("http://www.w3.org/2000/svg", name); Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value)); svg.append(node); }; add("path", { d: "M19 25a13 13 0 0 1 26 0v16a8 8 0 0 1-8 8H27a8 8 0 0 1-8-8V25Z", fill: "white", stroke: "currentColor", "stroke-width": "2.3" }); add("path", { d: "M32 13V8M29 8h6", fill: "none", stroke: "currentColor", "stroke-width": "2.3", "stroke-linecap": "round" }); add("circle", { cx: "32", cy: "6.5", r: "2.5", fill: "var(--pink)" }); add("path", { class: "bot-eye", d: "M26 31v4M38 31v4M27 41c3 2.4 7 2.4 10 0", fill: "none", stroke: "currentColor", "stroke-width": "2.8", "stroke-linecap": "round" }); avatar.append(svg); return avatar; }
  function topicSuggestions(id) { return ({ 1: ["¿Cómo funciona una red neuronal?", "¿Qué es el aprendizaje automático?"], 2: ["¿Qué es una VPC?", "¿Cómo funciona una dirección IP?"], 3: ["¿Qué es una función?", "¿Cómo funcionan los ciclos?"], 4: ["¿Qué tipos de bases de datos existen?", "¿SQL o NoSQL?"], 5: ["¿Qué es un sensor IoT?", "¿Cómo se comunican los dispositivos?"] })[Number(id)] || ["¿Por dónde empezamos?", "Explícame una idea sencilla."]; }

  async function readResponse(response) { const raw = await response.text(); if (!raw) return null; try { return JSON.parse(raw); } catch (_) { return { __nonJson: true, raw: raw.slice(0, 240) }; } }
  async function postWebhook(payload, options = {}) {
    const controller = new AbortController(); const timeout = window.setTimeout(() => controller.abort(), CONFIG.requestTimeoutMs || 15000);
    try { const response = await fetch(CONFIG.chatWebhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: controller.signal }); return { response, data: await readResponse(response) }; }
    catch (error) { if (error.name === "AbortError") throw new AppError("La solicitud tardó demasiado. Conservé su identificador para consultar el resultado.", 504, { uncertain: options.uncertain, code: "timeout" }); throw new AppError("No se pudo conectar con el servicio. Conservé la solicitud para consultar su resultado.", 0, { uncertain: options.uncertain, code: "network" }); }
    finally { window.clearTimeout(timeout); }
  }
  function requireJson(data) { if (!data || data.__nonJson) throw new AppError("El servicio devolvió una respuesta no JSON. Verifica el estado.", 502); return data; }
  function showAlert(message, type = "error") { els.alert.textContent = message; els.alert.className = `${type === "notice" ? "notice" : "error-box"} chat-alert`; els.alert.hidden = !message; }
  function hideAlert() { els.alert.hidden = true; els.alert.textContent = ""; }
  function toast(message) { els.toast.textContent = message; els.toast.hidden = false; window.clearTimeout(toast.timer); toast.timer = window.setTimeout(() => { els.toast.hidden = true; }, 2800); }

  function populateTopics() { els.topic.replaceChildren(); TOPICS.forEach((topic) => { const option = document.createElement("option"); option.value = topic.id; option.textContent = topic.name; els.topic.append(option); }); }
  function renderConversationList() {
    els.list.replaceChildren(); const query = state.query.toLowerCase(); const visible = state.conversations.filter((conversation) => `${conversation.titulo || ""} ${conversation.tema || topicName(conversation.tema_id)}`.toLowerCase().includes(query));
    if (!visible.length) { const empty = document.createElement("li"); empty.className = "empty-state"; empty.textContent = state.listError ? "No pudimos cargar tus conversaciones." : state.conversations.length ? "No encontramos esa conversación." : "Aún no hay conversaciones. Crea la primera."; els.list.append(empty); }
    visible.forEach((conversation) => {
      const item = document.createElement("li"); item.className = `conversation-item${String(conversation.id) === String(state.selectedId) ? " selected" : ""}`;
      const button = document.createElement("button"); button.type = "button"; button.dataset.conversationId = conversation.id;
      const title = document.createElement("span"); title.className = "conversation-title"; const topicIcon = document.createElement("span"); topicIcon.className = `topic-icon topic-${conversation.tema_id || 0}`; topicIcon.append(iconElement(topicSymbol(conversation.tema_id))); title.append(topicIcon, document.createTextNode(conversation.titulo || "Conversación sin título"));
      const meta = document.createElement("span"); meta.className = "conversation-item-meta"; const subject = document.createElement("span"); subject.textContent = conversation.tema || topicName(conversation.tema_id); const info = document.createElement("span"); info.textContent = `${Number(conversation.total_mensajes || 0)} msg. · ${formatCompactDate(conversation.actualizada_en || conversation.creada_en)}`; meta.append(subject, info); button.append(title, meta); item.append(button); els.list.append(item);
    });
    const size = CONFIG.pageSize || 20; const hasPages = state.offset > 0 || state.conversations.length >= size; els.pagination.hidden = !hasPages; els.previous.disabled = state.offset === 0; els.next.disabled = state.conversations.length < size; els.pageLabel.textContent = `Página ${Math.floor(state.offset / size) + 1}`;
  }
  function renderConversationHeader() {
    const conversation = state.conversations.find((item) => String(item.id) === String(state.selectedId)); const selected = conversation || (state.selectedId ? { titulo: "Conversación", tema: "" } : null);
    els.conversationTitle.textContent = selected ? (selected.titulo || "Conversación sin título") : "Selecciona una conversación"; els.conversationMeta.textContent = selected ? `${selected.tema || topicName(selected.tema_id)}${selected.actualizada_en ? ` · Actualizada ${formatDate(selected.actualizada_en)}` : ""}` : "Elige un hilo o crea uno nuevo para comenzar.";
    const enabled = Boolean(selected && state.selectedId); els.input.disabled = !enabled || state.isSending; els.sendButton.disabled = !enabled || state.isSending; els.input.placeholder = enabled ? "Escribe una pregunta sobre el tema elegido…" : "Selecciona una conversación para escribir…";
  }
  function messageKey(message) { return message.id != null ? `id:${message.id}` : `${message.request_id || "no-request"}:${message.rol}:${message.contenido}`; }
  function localMessageList() { return Array.from(state.localMessages.values()).filter((message) => String(message.conversation_id) === String(state.selectedId)); }
  function createWelcomeState(hasConversation) { const empty = document.createElement("div"); empty.className = "empty-state chat-empty"; empty.append(createBotAvatar("thinking")); const title = document.createElement("h3"); title.textContent = hasConversation ? "¿Qué vamos a aprender hoy?" : "¡Hola! ¿Qué vamos a aprender hoy?"; const copy = document.createElement("p"); copy.textContent = hasConversation ? "Elige una pregunta sugerida o escribe tu propia curiosidad." : "Selecciona una conversación del lateral o crea una nueva para empezar."; empty.append(title, copy); if (hasConversation) { const suggestions = document.createElement("div"); suggestions.className = "welcome-suggestions"; const conversation = state.conversations.find((item) => String(item.id) === String(state.selectedId)); topicSuggestions(conversation && conversation.tema_id).forEach((question) => { const button = document.createElement("button"); button.type = "button"; button.className = "welcome-suggestion"; button.dataset.suggestion = question; button.textContent = question; suggestions.append(button); }); empty.append(suggestions); } return empty; }
  function createTypingContent(message) { const wrap = document.createElement("div"); wrap.className = "typing-indicator"; const dots = [1, 2, 3].map(() => document.createElement("i")); dots.forEach((dot) => wrap.append(dot)); if (message.slow) { const label = document.createElement("span"); label.className = "typing-copy"; label.textContent = "Estoy preparando tu respuesta…"; wrap.append(label); } return wrap; }
  function createMessageElement(message) {
    const role = message.rol === "user" ? "user" : "assistant"; const article = document.createElement("article"); article.className = `message message-${role}${String(message.id || "").startsWith("local-") || message.pending ? " is-new" : ""}`; article.dataset.messageId = message.id || message.request_id || "";
    if (role === "assistant") { const avatar = document.createElement("div"); avatar.className = "assistant-message-avatar"; avatar.append(createBotAvatar("small")); article.append(avatar); }
    const card = document.createElement("div"); card.className = "message-card"; const roleLine = document.createElement("div"); roleLine.className = "message-role"; const roleName = document.createElement("span"); roleName.textContent = role === "user" ? "Tú" : "PC35"; roleLine.append(roleName);
    if (role === "assistant" && message.contenido && !message.pending) { const copy = document.createElement("button"); copy.className = "copy-message"; copy.type = "button"; copy.dataset.copyText = message.contenido; copy.append(iconElement("icon-copy")); const label = document.createElement("span"); label.textContent = "Copiar"; copy.append(label); roleLine.append(copy); }
    card.append(roleLine); const content = document.createElement("div"); content.className = "message-content";
    if (role === "assistant" && (message.pending || message.estado === "recibido")) content.append(createTypingContent(message));
    else if (role === "assistant" && window.PC35Markdown) { content.classList.add("markdown-body"); content.append(window.PC35Markdown.render(message.contenido || "")); }
    else content.textContent = message.contenido || "";
    card.append(content); const meta = document.createElement("div"); meta.className = "message-meta"; const date = document.createElement("span"); date.textContent = formatDate(message.creado_en, { dateStyle: "short", timeStyle: "short" }); meta.append(date); if (message.estado === "completado") { const check = document.createElement("span"); check.className = "message-status"; check.title = "Completado"; check.textContent = "✓"; meta.append(check); } card.append(meta); article.append(card);
    if (message.error_message) { const error = document.createElement("div"); error.className = "message-error"; error.textContent = message.error_message; article.append(error); } return article;
  }
  function renderMessages(scroll = false) {
    els.messages.replaceChildren(); if (!state.selectedId) { els.messages.append(createWelcomeState(false)); renderConversationHeader(); return; }
    const known = new Set(state.messages.map(messageKey)); const combined = state.messages.slice(); localMessageList().forEach((message) => { const duplicateUser = message.rol === "user" && message.request_id && state.messages.some((server) => server.request_id === message.request_id && server.rol === "user"); const duplicateAssistant = message.rol === "assistant" && message.contenido && state.messages.some((server) => server.rol === "assistant" && (server.id === message.id || server.contenido === message.contenido)); if (!known.has(messageKey(message)) && !duplicateUser && !duplicateAssistant) combined.push(message); });
    pendingForConversation(state.selectedId).forEach((request) => { if (!combined.some((message) => message.request_id === request.request_id && message.rol === "user")) combined.push({ id: `pending-user-${request.request_id}`, conversation_id: request.conversation_id, request_id: request.request_id, rol: "user", contenido: request.pregunta, estado: "recibido", creado_en: request.created_at }); if (!combined.some((message) => message.request_id === request.request_id && message.rol === "assistant")) combined.push({ id: `pending-assistant-${request.request_id}`, conversation_id: request.conversation_id, request_id: request.request_id, rol: "assistant", contenido: "", estado: "recibido", pending: true, slow: Boolean(request.slow || request.attempts >= 2), creado_en: request.created_at }); });
    combined.sort((a, b) => new Date(a.creado_en || 0).getTime() - new Date(b.creado_en || 0).getTime());
    if (!combined.length) els.messages.append(createWelcomeState(true)); else { const list = document.createElement("div"); list.className = "message-list"; combined.forEach((message) => list.append(createMessageElement(message))); els.messages.append(list); }
    pendingForConversation(state.selectedId).filter((request) => request.exhausted).forEach((request) => { const note = document.createElement("div"); note.className = "message-pending"; const text = document.createElement("p"); text.textContent = "La respuesta está tardando un poco más de lo habitual."; const button = document.createElement("button"); button.type = "button"; button.className = "button button-small"; button.dataset.checkRequest = request.request_id; button.textContent = request.polling ? "Consultando…" : "Consultar estado"; button.disabled = Boolean(request.polling); note.append(text, button); els.messages.append(note); });
    renderConversationHeader(); if (scroll) els.messages.scrollTop = els.messages.scrollHeight;
  }

  async function loadConversations() {
    els.listStatus.textContent = "Cargando…";
    try { const { response, data: raw } = await postWebhook({ action: "listar_conversaciones", limit: CONFIG.pageSize || 20, offset: state.offset }); const data = requireJson(raw); if (!response.ok || !Array.isArray(data.conversaciones)) throw new AppError(response.ok ? "La respuesta no contiene una lista válida." : statusExplanation(response.status), response.status); state.listError = false; state.conversations = data.conversaciones; els.listStatus.textContent = state.conversations.length ? "" : "Sin conversaciones"; renderConversationList(); const selectedExists = state.conversations.some((conversation) => String(conversation.id) === String(state.selectedId)); if (!selectedExists && state.offset === 0 && state.conversations[0] && !state.selectedId) state.selectedId = state.conversations[0].id; if (state.selectedId) { writeStorage(STORAGE.selected, state.selectedId); renderConversationList(); await selectConversation(state.selectedId, false); } else { renderConversationHeader(); renderMessages(); } }
    catch (_) { state.listError = true; els.listStatus.textContent = "No se pudo cargar"; showAlert("No pudimos cargar tus conversaciones."); renderConversationList(); }
  }

  function syncNewConversationModal(open) {
    els.newForm.hidden = !open;
    els.newBackdrop.hidden = !open;
    els.newForm.setAttribute("aria-hidden", String(!open));
    document.body.style.overflow = open ? "hidden" : "";
  }
  function openNewConversation() {
    if (state.isCreating) return;
    els.createHelp.textContent = "Se guardará en tu espacio educativo de demostración.";
    syncNewConversationModal(true);
    els.title.focus();
  }
  function hideNewConversation() {
    syncNewConversationModal(false);
    els.newButton.focus();
  }
  function closeNewConversation() {
    if (state.isCreating) return;
    hideNewConversation();
  }

  async function selectConversation(id, closeOnMobile = true) {
    if (!id) return; state.selectedId = id; writeStorage(STORAGE.selected, id); renderConversationList(); renderConversationHeader(); hideAlert(); if (closeOnMobile) els.sidebar.classList.remove("is-open"); els.messages.replaceChildren(); const loading = document.createElement("div"); loading.className = "empty-state chat-empty"; loading.textContent = "Cargando mensajes…"; els.messages.append(loading);
    try { const { response, data: raw } = await postWebhook({ action: "obtener_mensajes", conversation_id: id, limit: CONFIG.messagePageSize || 100, offset: 0 }); const data = requireJson(raw); if (!response.ok || !Array.isArray(data.mensajes)) throw new AppError(response.ok ? "La respuesta no contiene mensajes válidos." : statusExplanation(response.status), response.status); state.messages = data.mensajes; renderMessages(true); recoverPending(); }
    catch (error) { state.messages = []; showAlert(error.message || "No se pudieron cargar los mensajes."); renderMessages(); }
  }
  function recoverPending() { pendingForConversation(state.selectedId).filter((item) => !item.polling).forEach((item) => pollStatus(item, 0)); }
  async function createConversation(event) {
    event.preventDefault(); if (els.createButton.disabled) return; const title = els.title.value.trim(); const topicId = Number(els.topic.value); if (!title) { els.createHelp.textContent = "Escribe un título para la conversación."; return; } els.createButton.disabled = true; els.createHelp.textContent = "Creando…"; hideAlert();
    state.isCreating = true;
    try { const { response, data: raw } = await postWebhook({ action: "crear_conversacion", tema_id: topicId, titulo: title }); const data = requireJson(raw); if (response.status !== 201 || !data.id) throw new AppError(response.ok ? "La respuesta de creación no incluye un identificador." : statusExplanation(response.status), response.status); state.selectedId = data.id; state.offset = 0; hideNewConversation(); els.title.value = ""; await loadConversations(); toast("Conversación creada."); }
    catch (error) { showAlert(error.message || "No se pudo crear la conversación."); els.createHelp.textContent = "Revisa la conexión y vuelve a intentarlo."; }
    finally { state.isCreating = false; els.createButton.disabled = false; }
  }
  function setLocalUserStatus(requestId, status, errorMessage = "") { const message = state.localMessages.get(`${requestId}:user`); if (message) { message.estado = status; message.error_message = errorMessage; state.localMessages.set(`${requestId}:user`, message); } }
  function addLocalAssistant(request, response) { if (!response || !response.respuesta) return; state.localMessages.set(`${request.request_id}:assistant`, { id: response.message_assistant_id || `local-${request.request_id}`, conversation_id: request.conversation_id, request_id: request.request_id, rol: "assistant", contenido: response.respuesta, estado: response.estado || "completado", creado_en: response.creada_en || new Date().toISOString() }); }
  function completeRequest(request, response) { removePending(request.request_id); state.localMessages.delete(`${request.request_id}:assistant`); setLocalUserStatus(request.request_id, "completado"); addLocalAssistant(request, response); renderMessages(true); toast(response.duplicado ? "Solicitud recuperada sin generar una respuesta nueva." : "Respuesta guardada."); loadConversations().catch(() => {}); }
  function failRequest(request, message) { removePending(request.request_id); state.localMessages.delete(`${request.request_id}:assistant`); setLocalUserStatus(request.request_id, "error", message); renderMessages(); showAlert(message); }
  function savePendingRequest(request, extra = {}) { upsertPending({ conversation_id: request.conversation_id, request_id: request.request_id, pregunta: request.pregunta, created_at: request.created_at || new Date().toISOString(), ...extra }); }
  async function sendMessage(event) {
    event.preventDefault(); if (state.isSending || !state.selectedId) return; if (Date.now() - state.lastSentAt < 800) { showAlert("Espera un momento antes de enviar otra pregunta.", "notice"); return; } const question = els.input.value.trim(); const max = CONFIG.maxQuestionLength || 4000; if (!question) return; if (question.length > max) { showAlert(`La pregunta no puede superar ${max} caracteres.`); return; }
    const request = { conversation_id: state.selectedId, request_id: uuid(), pregunta: question, created_at: new Date().toISOString() }; state.lastSentAt = Date.now(); state.isSending = true; hideAlert(); savePendingRequest(request); state.localMessages.set(`${request.request_id}:user`, { id: `local-${request.request_id}`, conversation_id: request.conversation_id, request_id: request.request_id, rol: "user", contenido: question, estado: "recibido", creado_en: request.created_at }); state.localMessages.set(`${request.request_id}:assistant`, { id: `local-generating-${request.request_id}`, conversation_id: request.conversation_id, request_id: request.request_id, rol: "assistant", contenido: "", estado: "recibido", pending: true, creado_en: request.created_at }); els.input.value = ""; resizeComposer(); updateCharacterCount(); renderMessages(true); renderConversationHeader();
    try { const result = await postWebhook({ action: "enviar_mensaje", conversation_id: request.conversation_id, request_id: request.request_id, pregunta: request.pregunta, historial_limit: 20 }, { uncertain: true }); const data = requireJson(result.data); if (result.response.status === 200 && (data.respuesta || data.estado === "completado" || data.duplicado)) completeRequest(request, data); else if (result.response.status === 202 || data.estado === "recibido" || result.response.status === 503) { savePendingRequest(request, { status: "recibido" }); renderMessages(); pollStatus(request, 0); } else throw new AppError(result.response.ok ? textFromData(data, "La respuesta no quedó completada.") : statusExplanation(result.response.status), result.response.status); }
    catch (error) { if (error.uncertain) { savePendingRequest(request, { status: "recibido", last_error: error.message }); showAlert(`${error.message} No se enviará otra vez automáticamente.`, "notice"); renderMessages(); pollStatus(request, 0); } else failRequest(request, error.message || "No se pudo enviar la pregunta."); }
    finally { state.isSending = false; renderConversationHeader(); }
  }
  async function pollStatus(request, attempt) {
    const stored = state.pending.find((item) => item.request_id === request.request_id); if (!stored) return; stored.polling = true; stored.exhausted = false; stored.slow = attempt >= 2; upsertPending(stored); renderMessages(); const delays = [650, 950, 1400, 2100, 3200, 4800]; if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, delays[Math.min(attempt - 1, delays.length - 1)]));
    try { const result = await postWebhook({ action: "consultar_estado", conversation_id: request.conversation_id, request_id: request.request_id }); const data = requireJson(result.data); if (!result.response.ok && result.response.status !== 202) throw new AppError(statusExplanation(result.response.status), result.response.status); if (data.estado === "completado" || data.respuesta) completeRequest(request, data); else if (data.estado === "error") failRequest(request, data.error_message || "La generación de la respuesta terminó con error."); else if (attempt + 1 < 6) { savePendingRequest(request, { polling: false, attempts: attempt + 1 }); pollStatus(request, attempt + 1); } else { savePendingRequest(request, { polling: false, exhausted: true, attempts: 6 }); renderMessages(); } }
    catch (error) { if (attempt + 1 < 6) { savePendingRequest(request, { polling: false, attempts: attempt + 1, last_error: error.message }); pollStatus(request, attempt + 1); } else { savePendingRequest(request, { polling: false, exhausted: true, last_error: error.message }); renderMessages(); showAlert("No fue posible confirmar el estado tras seis consultas. Usa el botón manual para reintentar.", "notice"); } }
  }
  function resizeComposer() { els.input.style.height = "auto"; els.input.style.height = `${Math.min(els.input.scrollHeight, 130)}px`; }
  function updateCharacterCount() { const length = els.input.value.length; els.characterCount.textContent = `${length} / ${CONFIG.maxQuestionLength || 4000}`; els.characterCount.style.color = length > (CONFIG.maxQuestionLength || 4000) ? "var(--coral)" : ""; }
  async function copyText(button, value) { try { await navigator.clipboard.writeText(value); const label = button.querySelector("span") || button; const before = label.textContent; label.textContent = "Copiado"; window.setTimeout(() => { label.textContent = before; }, 1400); } catch (_) { toast("No se pudo copiar automáticamente."); } }

  els.list.addEventListener("click", (event) => { const button = event.target.closest("button[data-conversation-id]"); if (button) selectConversation(button.dataset.conversationId); });
  els.messages.addEventListener("click", (event) => { const copy = event.target.closest("button[data-copy-text], button[data-copy-markdown]"); if (copy) copyText(copy, copy.dataset.copyText || copy.dataset.copyMarkdown); const check = event.target.closest("button[data-check-request]"); if (check) { const pending = state.pending.find((item) => item.request_id === check.dataset.checkRequest); if (pending && !pending.polling) pollStatus(pending, 0); } const suggestion = event.target.closest("button[data-suggestion]"); if (suggestion && !els.input.disabled) { els.input.value = suggestion.dataset.suggestion; resizeComposer(); updateCharacterCount(); els.input.focus(); } });
  els.search.addEventListener("input", () => { state.query = els.search.value.trim(); renderConversationList(); }); els.newButton.addEventListener("click", openNewConversation); els.cancelNew.addEventListener("click", closeNewConversation); els.cancelNewSecondary.addEventListener("click", closeNewConversation); els.newBackdrop.addEventListener("click", closeNewConversation); els.newForm.addEventListener("submit", createConversation); els.form.addEventListener("submit", sendMessage); els.input.addEventListener("input", () => { resizeComposer(); updateCharacterCount(); }); els.input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); els.form.requestSubmit(); } });
  els.previous.addEventListener("click", () => { state.offset = Math.max(0, state.offset - (CONFIG.pageSize || 20)); loadConversations(); }); els.next.addEventListener("click", () => { if (!els.next.disabled) { state.offset += CONFIG.pageSize || 20; loadConversations(); } }); els.openSidebar.addEventListener("click", () => els.sidebar.classList.add("is-open")); els.closeSidebar.addEventListener("click", () => els.sidebar.classList.remove("is-open"));
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !els.newForm.hidden) closeNewConversation(); });
  syncNewConversationModal(false); populateTopics(); resizeComposer(); updateCharacterCount(); loadConversations();
})();
