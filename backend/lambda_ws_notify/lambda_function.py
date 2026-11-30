
import json
import os
import hmac
import base64
import boto3

from botocore.exceptions import ClientError
from botocore.config import Config


# ==========================================
# CONFIGURACION
# ==========================================

MAX_CONEXIONES = 50
MAX_BYTES = 32000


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


def error(status, codigo, mensaje):

    return responder(status, {
        "ok": False,
        "error": {
            "code": codigo,
            "message": mensaje
        }
    })


# ==========================================
# VALIDACION DE CLAVE INTERNA
# ==========================================

def clave_valida(event):

    headers = {
        str(k).lower(): str(v)
        for k, v in (event.get("headers") or {}).items()
    }

    recibida = headers.get("x-lab-key", "")
    esperada = os.environ.get("LAB_KEY", "")

    return bool(esperada) and hmac.compare_digest(
        recibida.encode("utf-8"),
        esperada.encode("utf-8")
    )


# ==========================================
# LEER CUERPO JSON
# ==========================================

def leer_body(event):

    cuerpo = event.get("body")

    if event.get("isBase64Encoded"):

        cuerpo = base64.b64decode(
            cuerpo,
            validate=True
        ).decode("utf-8")

    if isinstance(cuerpo, str):
        cuerpo = json.loads(cuerpo)

    if not isinstance(cuerpo, dict):
        raise ValueError("JSON invalido")

    return cuerpo


# ==========================================
# FUNCION PRINCIPAL
# ==========================================

def lambda_handler(event, context):

    try:

        # Validar clave privada

        if not clave_valida(event):

            return error(
                401,
                "UNAUTHORIZED",
                "Clave interna no valida"
            )

        # Leer solicitud

        try:
            cuerpo = leer_body(event)

        except (ValueError, TypeError):

            return error(
                400,
                "INVALID_JSON",
                "Cuerpo JSON no valido"
            )

        evento = cuerpo.get("event")
        conexiones = cuerpo.get("connection_ids")

        # Validar evento

        if not isinstance(evento, dict) or not evento:

            return error(
                400,
                "INVALID_EVENT",
                "El evento debe ser un objeto JSON"
            )

        # Validar conexiones

        if not isinstance(conexiones, list):

            return error(
                400,
                "INVALID_CONNECTION_IDS",
                "connection_ids debe ser una lista"
            )

        if len(conexiones) > MAX_CONEXIONES:

            return error(
                400,
                "TOO_MANY_CONNECTIONS",
                "Demasiadas conexiones por solicitud"
            )

        for connection_id in conexiones:

            if (
                not isinstance(connection_id, str)
                or not connection_id.strip()
                or len(connection_id) > 200
            ):

                return error(
                    400,
                    "INVALID_CONNECTION_ID",
                    "Identificador de conexion no valido"
                )

        # Eliminar identificadores duplicados

        conexiones = list(dict.fromkeys(conexiones))

        # Serializar evento

        mensaje = json.dumps(
            evento,
            ensure_ascii=False
        ).encode("utf-8")

        if len(mensaje) > MAX_BYTES:

            return error(
                400,
                "PAYLOAD_TOO_LARGE",
                "El evento supera el tamano permitido"
            )

        # Contadores

        enviados = 0
        expiradas = []
        fallidas = []

        # No hay conexiones activas

        if not conexiones:

            return responder(200, {
                "ok": True,
                "total_conexiones": 0,
                "enviados": 0,
                "expiradas": [],
                "fallidas": []
            })

        # Cliente de API Gateway WebSocket

        cliente = boto3.client(
            "apigatewaymanagementapi",
            endpoint_url=os.environ["WS_ENDPOINT"],
            config=Config(
                connect_timeout=2,
                read_timeout=2,
                retries={"total_max_attempts": 1}
            )
        )

        # Enviar evento a cada conexion

        for connection_id in conexiones:

            if context.get_remaining_time_in_millis() < 5000:

                fallidas.append({
                    "connection_id": connection_id,
                    "codigo": "TIME_BUDGET_EXCEEDED"
                })

                continue

            try:

                cliente.post_to_connection(
                    ConnectionId=connection_id,
                    Data=mensaje
                )

                enviados += 1

            except cliente.exceptions.GoneException:

                expiradas.append(connection_id)

            except ClientError as e:

                codigo = e.response.get(
                    "Error", {}
                ).get("Code", "UNKNOWN")

                fallidas.append({
                    "connection_id": connection_id,
                    "codigo": codigo
                })

                print(
                    "ERROR pc35-ws-notify:",
                    codigo
                )

        # Resultado de la difusion

        return responder(
            200 if not fallidas else 502,
            {
                "ok": not fallidas,
                "total_conexiones": len(conexiones),
                "enviados": enviados,
                "expiradas": expiradas,
                "fallidas": fallidas
            }
        )

    except Exception as e:

        # No registrar claves ni contenido del evento

        print(
            "ERROR pc35-ws-notify:",
            type(e).__name__
        )

        return error(
            500,
            "INTERNAL_ERROR",
            "Error enviando notificacion WebSocket"
        )
