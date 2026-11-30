# Pruebas

`test-api.ps1` comprueba rutas públicas y operaciones de lectura. Por defecto no crea conversaciones ni solicita respuestas a OpenAI.

## Ejecución

Desde la raíz del proyecto:

```powershell
.\tests\test-api.ps1
```

Para probar explícitamente el webhook de lectura:

```powershell
.\tests\test-api.ps1 -IncludeWebhookRead
```

Las pruebas de escritura están separadas y requieren una autorización expresa:

```powershell
.\tests\test-api.ps1 -EnableWrites -ConversationId "UUID existente" -RequestId "UUID nuevo" -Question "Pregunta de prueba"
```

Ese modo puede crear/generar datos y no se ejecuta por defecto. No usarlo en producción sin confirmar límites, costos y datos de demostración.

## Pruebas locales de interfaz

La aplicación no requiere un servidor de compilación. Para pruebas manuales, sustituir temporalmente `fetch` por respuestas simuladas en DevTools y comprobar contratos, duplicados, estados pendientes, respuestas no JSON, reconexión WebSocket, renderizado con texto sin HTML, paginación, filtros y fechas `es-MX`. No se afirma que una prueba manual fue realizada si no se ejecutó.
