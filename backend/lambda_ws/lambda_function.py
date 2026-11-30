
import json
import os
import ssl
import pymysql


# ==========================================
# CONFIGURACION
# ==========================================

VIDA_CONEXION_MINUTOS = 120
CERTIFICADO_RDS = "/opt/certs/global-bundle.pem"


# ==========================================
# RESPUESTAS
# ==========================================

def responder(status, datos):
    return {
        "statusCode": status,
        "headers": {
            "Content-Type": "application/json; charset=utf-8"
        },
        "body": json.dumps(datos, ensure_ascii=False)
    }


# ==========================================
# CONEXION SEGURA A RDS
# ==========================================

def conectar():

    contexto_tls = ssl.create_default_context(
        cafile=CERTIFICADO_RDS
    )

    return pymysql.connect(
        host=os.environ["DB_HOST"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        database=os.environ["DB_NAME"],
        port=int(os.environ.get("DB_PORT", "3306")),
        ssl=contexto_tls,
        connect_timeout=5,
        read_timeout=5,
        write_timeout=5,
        charset="utf8mb4",
        autocommit=True,
        cursorclass=pymysql.cursors.DictCursor
    )


# ==========================================
# PROCEDIMIENTOS ALMACENADOS
# ==========================================

def ejecutar_sp(conn, nombre, parametros=()):

    resultados = []

    with conn.cursor() as cursor:

        cursor.callproc(nombre, parametros)

        while True:

            if cursor.description is not None:
                resultados.append(cursor.fetchall())

            if not cursor.nextset():
                break

    return resultados


# ==========================================
# FUNCION PRINCIPAL
# ==========================================

def lambda_handler(event, context):


    conn = None

    try:

        request_context = event.get("requestContext") or {}

        ruta = request_context.get("routeKey")
        connection_id = request_context.get("connectionId")

        # Validar identificador de conexion

        if (
            not isinstance(connection_id, str)
            or not connection_id.strip()
            or len(connection_id) > 200
        ):
            return responder(400, {
                "ok": False,
                "error": "INVALID_WS_CONNECTION"
            })

        # ==================================
        # RUTA $default
        # ==================================

        if ruta == "$default":

            return responder(200, {
                "ok": True,
                "estado": "ignored",
                "mensaje": "Ruta predeterminada"
            })

        # Validar rutas permitidas

        if ruta not in ("$connect", "$disconnect"):

            return responder(400, {
                "ok": False,
                "error": "INVALID_WS_ROUTE"
            })

        # Conexion a MySQL

        conn = conectar()

        with conn.cursor() as cursor:

            cursor.execute("SET time_zone = '+00:00'")

        # ==================================
        # RUTA $connect
        # ==================================

        if ruta == "$connect":
            print("WS_CONNECT_ID:", connection_id)

            # Eliminar registros expirados

            ejecutar_sp(
                conn,
                "sp_pc35_ws_limpiar_expiradas"
            )

            # Registrar nueva conexion

            ejecutar_sp(
                conn,
                "sp_pc35_ws_conectar",
                (
                    connection_id,
                    VIDA_CONEXION_MINUTOS
                )
            )

            return responder(200, {
                "ok": True,
                "connection_id": connection_id,
                "estado": "connected",
                "vida_minutos": VIDA_CONEXION_MINUTOS
            })

        # ==================================
        # RUTA $disconnect
        # ==================================

        if ruta == "$disconnect":

            resultados = ejecutar_sp(
                conn,
                "sp_pc35_ws_desconectar",
                (connection_id,)
            )

            eliminadas = 0

            if resultados and resultados[0]:

                eliminadas = resultados[0][0].get(
                    "eliminadas", 0
                )

            return responder(200, {
                "ok": True,
                "connection_id": connection_id,
                "estado": "disconnected",
                "eliminadas": eliminadas
            })

    except Exception as e:

        # No registrar contrasenas ni credenciales

        print(
            "ERROR pc35-ws:",
            type(e).__name__
        )

        return responder(500, {
            "ok": False,
            "error": "INTERNAL_ERROR",
            "mensaje": "Error gestionando conexion WebSocket"
        })

    finally:

        if conn is not None:
            conn.close()





