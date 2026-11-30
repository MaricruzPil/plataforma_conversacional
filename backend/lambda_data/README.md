# Lambda `pc35-data`

Este directorio documenta la Lambda existente que atiende las operaciones de datos y las rutas HTTP públicas del proyecto. El código desplegado no está incluido porque no se dispone aquí de una exportación verificada desde AWS.

## Responsabilidad conocida

- Recibir operaciones HTTP del API Gateway `pc35-http-api`.
- Validar solicitudes y ejecutar operaciones contra Amazon RDS MySQL.
- Resolver conversaciones, mensajes, eventos y estados de solicitudes mediante los procedimientos almacenados existentes.
- Devolver códigos HTTP como `200`, `201`, `202`, `400`, `404`, `409`, `429`, `502` y `503` según el resultado.

## Recuperar el original

1. En AWS Lambda, abrir la función desplegada `pc35-data` en `us-east-1`.
2. Descargar el código desde la pestaña **Code** o crear un paquete de exportación con la configuración autorizada del equipo.
3. Antes de versionarlo, retirar variables sensibles, capas privadas, certificados y valores de conexión.
4. Guardar el paquete o su documentación en este directorio y anotar fecha, versión y hash de la exportación.

No asumir que un archivo local es idéntico al despliegue hasta compararlo con la versión descargada de AWS.

## Variables y seguridad

La Lambda debe conservar sus secretos en variables protegidas o AWS Secrets Manager. No incluir contraseñas RDS, `X-Lab-Key`, claves AWS ni valores de OpenAI en este repositorio.
