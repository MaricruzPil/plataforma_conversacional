# PC35 · Plataforma Conversacional

Plataforma conversacional educativa para explorar inteligencia artificial, redes, programación, bases de datos e internet de las cosas. Esta entrega implementa el sitio estático en `docs/` y documenta la infraestructura AWS, RDS y n8n que ya existe.

La modalidad es simplificada: no hay autenticación para usuarios finales y el usuario ficticio de aplicación es `id=1`. El Monitor es público; por eso solo deben utilizarse conversaciones de demostración.

## Arquitectura

```mermaid
flowchart LR
  U[Persona en navegador] --> C[Chat · HTML/CSS/JS]
  C -->|POST action| N[n8n · webhook pc35-chat]
  N -->|HTTP + X-Lab-Key interno| H[API Gateway HTTP]
  H --> D[Lambda pc35-data]
  D --> R[(RDS MySQL privado)]
  N --> O[OpenAI · gpt-4o-mini]
  M[Monitor · HTML/CSS/JS] -->|GET público| H
  H --> W[Lambda pc35-ws-notify]
  W --> S[API Gateway WebSocket]
  S --> M
```

El navegador no accede a RDS, OpenAI ni a rutas privadas. `X-Lab-Key` solo pertenece al tramo n8n → AWS y no está en el frontend.

## Tecnologías

- HTML5, CSS3 y JavaScript sin framework ni compilación.
- AWS Lambda, API Gateway HTTP/WebSocket y RDS MySQL existentes.
- n8n y el modelo `gpt-4o-mini` existentes.
- GitHub Pages desde la carpeta `docs`.
- SVG y Canvas nativos para visualizaciones.

## Estructura

```text
backend/                   Documentación de Lambdas existentes
database/                  Documentación para exportar el esquema real
n8n/                       Contrato y exportación saneada del workflow
tests/                     Prueba PowerShell de lectura por defecto
docs/
  index.html               Inicio
  config.js                URLs públicas y parámetros no secretos
  assets/                  CSS común e iconos SVG
  chat/                    Interfaz y contrato del webhook n8n
  monitor/                 Dashboard y contrato del API público
```

## Configuración pública

`docs/config.js` centraliza:

- Webhook n8n: `https://maricruzproyectos.app.n8n.cloud/webhook/pc35-chat`.
- API Gateway HTTP: `https://ldkkwpyeui.execute-api.us-east-1.amazonaws.com`.
- WebSocket provisional: `wss://trmdrmad3h.execute-api.us-east-1.amazonaws.com/prod/`.

El Monitor usa el WebSocket público configurado en `docs/config.js` y conserva el polling HTTP de 30 segundos como respaldo cuando la conexión no está disponible. No hay credenciales en el archivo.

## Contratos HTTP

El Chat usa solo `POST` JSON contra n8n y la propiedad `action`:

| Acción | Campos principales | Resultado esperado |
| --- | --- | --- |
| `crear_conversacion` | `tema_id`, `titulo` | `201` y `id` |
| `listar_conversaciones` | `limit`, `offset` | `conversaciones` |
| `obtener_mensajes` | `conversation_id`, `limit`, `offset` | `mensajes` |
| `enviar_mensaje` | `conversation_id`, `request_id`, `pregunta`, `historial_limit` | `200` o `202` |
| `consultar_estado` | `conversation_id`, `request_id` | `recibido`, `completado` o `error` |

El Monitor usa exclusivamente:

- `GET /health`
- `GET /monitor/stats`
- `GET /monitor/topics`
- `GET /monitor/conversations?tema_id=&desde=&hasta=&limit=&offset=`
- `GET /monitor/conversations/{id}/messages?limit=&offset=`

No se asume que las respuestas siempre son JSON: una respuesta HTML se presenta como error comprensible.

## Idempotencia y errores

Cada envío crea un `request_id` con `crypto.randomUUID()`. Si el envío responde con timeout, error de red, `202` o almacenamiento no confirmado, el navegador conserva la solicitud mínima en `localStorage` y consulta `consultar_estado` con el mismo identificador. Nunca reenvía automáticamente `enviar_mensaje` ni genera otro UUID para resolver una respuesta incierta.

Se realizan como máximo seis consultas automáticas de estado con espera progresiva. Después queda un botón manual. Las respuestas duplicadas (`duplicado=true`, `debe_llamar_openai=false`) se muestran como recuperadas. Los mensajes de la interfaz se deduplican por identificador de mensaje o por `request_id`.

El Chat contempla `400`, `401`, `404`, `409`, `429`, `502`, `503`, timeout, red y respuestas no JSON. El Monitor no oculta errores con datos ficticios.

## WebSocket

El Monitor utiliza el constructor WebSocket nativo. Reconecta con espera exponencial limitada, evita conexiones simultáneas, deduplica `event_id`, agrupa las consultas HTTP que provocan varios eventos y cierra la conexión al salir. Los eventos conocidos son `conversation.created`, `message.created`, `message.completed` y `message.failed`; sirven para invalidar y actualizar datos, no para sustituir las respuestas HTTP.

## Fechas

Las fechas que devuelve AWS se tratan como UTC y se presentan en la zona horaria del navegador con `Intl.DateTimeFormat("es-MX")`. Los filtros de fecha conservan su valor original al construir la consulta HTTP.

## Ejecutar localmente

Desde la raíz:

```powershell
python -m http.server 8000 --directory docs
```

Abrir `http://localhost:8000/`. Las rutas relativas también funcionan al publicar bajo `/plataforma_conversacional/` porque no dependen de una raíz absoluta.

Si Python no está disponible, usar cualquier servidor estático local. Abrir `docs/index.html` directamente puede bloquear `fetch` por políticas del navegador.

## GitHub Pages

1. Crear o utilizar el repositorio `https://github.com/MaricruzPil/plataforma_conversacional.git`.
2. Publicar la rama `main` y la carpeta `/docs` desde la configuración de Pages.
3. Mantener `docs/.nojekyll` para que los archivos estáticos se sirvan sin procesamiento adicional.
4. Confirmar el sitio bajo la ruta del repositorio y verificar Chat, Monitor, filtros, enlaces relativos y WebSocket.

No se ejecutan `git push`, despliegues ni cambios en AWS desde esta entrega.

## Infraestructura que falta recuperar

Antes de afirmar equivalencia con producción se deben obtener, de fuentes autorizadas:

- Código y configuración de `pc35-data`.
- Código y rutas de `pc35-ws`.
- Código y configuración de `pc35-ws-notify`.
- Definición de `pc35-http-api` y del API WebSocket.
- Esquema real, tablas, rutinas y versión de `pc35-mysql`.
- Exportación saneada del workflow n8n.

Las instrucciones de recuperación están en `backend/`, `database/` y `n8n/`.

## Seguridad y costos

No se guardan contraseñas RDS, claves OpenAI/AWS, claves SSH, certificados ni `X-Lab-Key`. CORS no es autenticación: el webhook público necesita controles de consumo del lado servidor antes de usarse de manera general. Los controles de frecuencia del frontend solo mejoran la experiencia y no sustituyen límites del servidor.

No se ejecutan llamadas reales a OpenAI desde las pruebas automatizadas por defecto.

## Pruebas realizadas y pendientes

Realizado en el workspace:

- Inspección de la estructura local y confirmación de que Git aún no está inicializado en este directorio.
- Implementación estática de Inicio, Chat y Monitor.
- Verificación de sintaxis JavaScript con `node --check` (si Node está disponible).
- Verificación de rutas y archivos requeridos mediante listado local.

Pendiente de ejecutar con infraestructura autorizada:

- GET reales del API y lecturas del webhook.
- Creación de conversación y generación de respuesta.
- Duplicados, estados `202`, reconexión WebSocket y semántica exacta de `actividad_24h`.
- Prueba de publicación bajo `/plataforma_conversacional/`.

El script `tests/test-api.ps1` es de solo lectura por defecto. Las pruebas de escritura requieren `-EnableWrites` y parámetros explícitos.

## Comandos recomendados para publicar posteriormente

Después de revisar los archivos, configurar Git y confirmar el remoto:

```powershell
git init
git branch -M main
git remote add origin https://github.com/MaricruzPil/plataforma_conversacional.git
git add .
git commit -m "Construye plataforma conversacional PC35"
git push -u origin main
```

Verificar `git remote -v` y el contenido de `git status` antes de cualquier `push`. Estos comandos no fueron ejecutados por el agente.
