/* Configuración pública del frontend. No añadir secretos aquí. */
(function () {
  "use strict";

  window.PC35_CONFIG = Object.freeze({
    appName: "Plataforma Conversacional PC35",
    apiBaseUrl: "https://ldkkwpyeui.execute-api.us-east-1.amazonaws.com",
    chatWebhookUrl: "https://maricruzproyectos.app.n8n.cloud/webhook/pc35-chat",
    websocketUrl: "wss://trmdrmad3h.execute-api.us-east-1.amazonaws.com/prod/",
    websocketEnabled: false,
    requestTimeoutMs: 15000,
    maxQuestionLength: 4000,
    pageSize: 20,
    messagePageSize: 100,
    apiPaths: Object.freeze({
      health: "/health",
      stats: "/monitor/stats",
      topics: "/monitor/topics",
      conversations: "/monitor/conversations"
    })
  });
})();
