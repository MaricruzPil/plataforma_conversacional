# Workflow de n8n

El workflow de producción vive en `https://maricruzproyectos.app.n8n.cloud` y el frontend usa únicamente su webhook público:

`POST https://maricruzproyectos.app.n8n.cloud/webhook/pc35-chat`

El workflow orquesta las operaciones del chat, las llamadas al modelo `gpt-4o-mini` y la solicitud de persistencia en la API de datos. El navegador nunca llama a OpenAI ni envía `X-Lab-Key`.

## Exportar una copia saneada

1. En n8n, abrir el workflow de producción y exportarlo desde el menú autorizado.
2. Elegir la opción de exportación que no incluya credenciales o editar el JSON exportado para eliminar secretos.
3. Revisar headers, variables, URLs privadas, claves de OpenAI y credenciales de MySQL antes de guardarlo.
4. Documentar la fecha de exportación y la versión del workflow.

No afirmar que un JSON local es idéntico al workflow desplegado hasta compararlo con una exportación verificada.

## Contratos usados por el frontend

Todas las operaciones son `POST` con `Content-Type: application/json`. La propiedad de operación es `action`.

- `crear_conversacion`: `tema_id`, `titulo`; espera `201` y un `id`.
- `listar_conversaciones`: `limit`, `offset`; espera `conversaciones`.
- `obtener_mensajes`: `conversation_id`, `limit`, `offset`; espera `mensajes`.
- `enviar_mensaje`: `conversation_id`, `request_id`, `pregunta`, `historial_limit`.
- `consultar_estado`: `conversation_id`, `request_id`.

El frontend conserva el mismo `request_id` cuando el resultado de `enviar_mensaje` es incierto.
