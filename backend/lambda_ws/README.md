# Lambda `pc35-ws`

Este directorio documenta la Lambda existente que administra las conexiones del API Gateway WebSocket.

## Responsabilidad conocida

- Manejar las rutas de conexión, desconexión y mensajes del WebSocket configurado.
- Registrar o eliminar identificadores de conexión en la tabla `ws_conexiones` por medio del backend existente.
- Aplicar las reglas de autenticación y autorización definidas en AWS.

El frontend solo usa la URL que se confirme en AWS y no inventa tokens ni rutas privadas.

## Recuperar el original

Desde AWS Lambda en `us-east-1`, descargar el código de `pc35-ws`, documentar el API WebSocket asociado y revisar sus variables de entorno antes de guardar una copia saneada. No incluir secretos ni exportaciones con credenciales.
