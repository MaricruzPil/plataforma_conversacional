# Base de datos `plataforma_conversacional`

La base existente es una instancia privada de Amazon RDS MySQL en `us-east-1`. El esquema conocido contiene las tablas:

- `usuarios`
- `temas`
- `conversaciones`
- `mensajes`
- `eventos`
- `ws_conexiones`

También existen 16 procedimientos almacenados. Este proyecto no reproduce sus definiciones: sin una exportación oficial, inventarlas podría romper contratos o borrar diferencias importantes del despliegue.

## Recuperar el esquema original

Desde una conexión autorizada y de solo lectura, exportar estructura y rutinas del esquema `plataforma_conversacional`. Por ejemplo, adaptar el siguiente comando a la red privada y credenciales administradas por el equipo:

```bash
mysqldump --no-data --routines --triggers --databases plataforma_conversacional > plataforma_conversacional-schema.sql
```

Revisar el archivo para retirar contraseñas, endpoints privados y datos de usuarios antes de incorporarlo al repositorio. No ejecutar migraciones sobre RDS desde este proyecto.

## Datos y modalidad

La modalidad simplificada usa el usuario ficticio de aplicación `id=1` en el flujo ya desplegado. El navegador no debe conectarse a RDS.
