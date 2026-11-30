# Lambda `pc35-ws-notify`

Esta Lambda existente envía notificaciones a las conexiones WebSocket activas. Sus eventos conocidos para el Monitor son:

- `conversation.created`
- `message.created`
- `message.completed`
- `message.failed`

El Monitor trata estos eventos como invalidadores de caché: después de recibirlos vuelve a consultar HTTP para obtener datos autorizados y actualizados. No interpreta un evento como una fuente completa de métricas.

## Recuperar el original

Descargar desde AWS la versión desplegada de `pc35-ws-notify`, retirar secretos y documentar el API Gateway WebSocket, las rutas de administración y la política de reintentos. Este README no sustituye el código desplegado.
