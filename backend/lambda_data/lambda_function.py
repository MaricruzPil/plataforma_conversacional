
import json
import os
import ssl
import hmac
import uuid
import base64
import pymysql

from datetime import datetime, date, timezone
from decimal import Decimal


def serializar(valor):
    if isinstance(valor, datetime):
        return valor.replace(
            tzinfo=timezone.utc
        ).isoformat().replace("+00:00", "Z")

    if isinstance(valor, date):
        return valor.isoformat()

    if isinstance(valor, Decimal):
        return float(valor)

    raise TypeError("Tipo no serializable")


def responder(status, datos):
    return {
        "statusCode": status,
        "headers": {
            "Content-Type": "application/json; charset=utf-8"
        },
        "body": json.dumps(
            datos,
            ensure_ascii=False,
            default=serializar
        )
    }


def error(status, codigo, mensaje):
    return responder(status, {
        "ok": False,
        "error": {
            "code": codigo,
            "message": mensaje
        }
    })


def conectar():
    contexto_tls = ssl.create_default_context(
        cafile="/opt/certs/global-bundle.pem"
    )

    return pymysql.connect(
        host=os.environ["DB_HOST"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        database=os.environ["DB_NAME"],
        port=int(os.environ["DB_PORT"]),
        ssl=contexto_tls,
        connect_timeout=5,
        read_timeout=10,
        write_timeout=10,
        charset="utf8mb4",
        autocommit=True,
        cursorclass=pymysql.cursors.DictCursor
    )


def ejecutar_sp(conn, nombre, parametros=()):
    resultados = []

    with conn.cursor() as cur:
        cur.callproc(nombre, parametros)

        while True:
            if cur.description is not None:
                resultados.append(cur.fetchall())

            if not cur.nextset():
                break

    return resultados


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


def leer_body(event):
    cuerpo = event.get("body")

    if event.get("isBase64Encoded"):
        cuerpo = base64.b64decode(
            cuerpo, validate=True
        ).decode("utf-8")

    if isinstance(cuerpo, str):
        cuerpo = json.loads(cuerpo)

    if not isinstance(cuerpo, dict):
        raise ValueError("JSON invalido")

    return cuerpo


def uuid_valido(valor):
    try:
        identificador = uuid.UUID(valor)

        return (
            str(identificador) == valor.lower()
            and identificador.variant == uuid.RFC_4122
            and identificador.version in range(1, 9)
        )

    except (ValueError, TypeError, AttributeError):
        return False


def fecha_utc(valor):
    if valor is None:
        return None

    if not isinstance(valor, str) or not valor.strip():
        raise ValueError("Fecha no valida")

    fecha = datetime.fromisoformat(
        valor.replace("Z", "+00:00")
    )

    if fecha.tzinfo is None:
        fecha = fecha.replace(tzinfo=timezone.utc)

    return fecha.astimezone(
        timezone.utc
    ).replace(tzinfo=None)


def paginacion(query):
    limite = int(query.get("limit", 20))
    offset = int(query.get("offset", 0))

    if not 1 <= limite <= 100:
        raise ValueError("Limite invalido")

    if not 0 <= offset <= 2147483647:
        raise ValueError("Offset invalido")

    return limite, offset


def notificacion(
    conn,
    tipo,
    event_id,
    conversation_id,
    **metadatos
):
    if event_id is None:
        return {
            "event": None,
            "connection_ids": []
        }

    evento = {
        "type": tipo,
        "event_id": str(event_id),
        "conversation_id": conversation_id,
        "timestamp": datetime.now(
            timezone.utc
        ).isoformat().replace("+00:00", "Z"),
        **metadatos
    }

    try:
        resultados = ejecutar_sp(
            conn,
            "sp_pc35_ws_listar_activas"
        )

        ids = list(dict.fromkeys(
            fila["connection_id"]
            for fila in (
                resultados[0] if resultados else []
            )
        ))

    except Exception as e:
        print(
            "Error consultando conexiones WS:",
            type(e).__name__
        )
        ids = []

    return {
        "event": evento,
        "connection_ids": ids
    }


def lambda_handler(event, context):
    conn = None

    try:
        http = event.get(
            "requestContext", {}
        ).get("http", {})

        metodo = http.get(
            "method",
            event.get("httpMethod", "GET")
        ).upper()

        ruta = event.get(
            "rawPath",
            event.get("path", "/health")
        ).rstrip("/") or "/"

        partes = ruta.strip("/").split("/")
        solicitud = (metodo, ruta)

        # =====================================
        # IDENTIFICACION DE RUTAS
        # =====================================

        rutas_publicas = {
            ("GET", "/health"),
            ("GET", "/monitor/stats"),
            ("GET", "/monitor/topics"),
            ("GET", "/monitor/conversations")
        }

        rutas_privadas = {
            ("GET", "/conversations"),
            ("POST", "/conversations")
        }

        consulta_individual = (
            metodo == "GET"
            and len(partes) == 2
            and partes[0] == "conversations"
        )

        consulta_mensajes = (
            metodo == "GET"
            and len(partes) == 3
            and partes[0] == "conversations"
            and partes[2] == "messages"
        )

        preparar_mensaje = (
            metodo == "POST"
            and len(partes) == 3
            and partes[0] == "conversations"
            and partes[2] == "messages"
        )

        consultar_estado = (
            metodo == "GET"
            and len(partes) == 4
            and partes[0] == "conversations"
            and partes[2] == "requests"
        )

        completar_mensaje = (
            metodo == "POST"
            and len(partes) == 5
            and partes[0] == "conversations"
            and partes[2] == "requests"
            and partes[4] == "complete"
        )

        # NUEVA RUTA PARA REGISTRAR ERRORES

        fallar_mensaje = (
            metodo == "POST"
            and len(partes) == 5
            and partes[0] == "conversations"
            and partes[2] == "requests"
            and partes[4] == "fail"
        )

        monitor_mensajes = (
            metodo == "GET"
            and len(partes) == 4
            and partes[0] == "monitor"
            and partes[1] == "conversations"
            and partes[3] == "messages"
        )

        # =====================================
        # VALIDACION DE CLAVE INTERNA
        # =====================================

        if (
            solicitud not in rutas_publicas
            and not monitor_mensajes
        ):
            if not clave_valida(event):
                return error(
                    401,
                    "UNAUTHORIZED",
                    "Clave interna no valida"
                )

        rutas_implementadas = (
            rutas_publicas | rutas_privadas
        )

        if (
            solicitud not in rutas_implementadas
            and not consulta_individual
            and not consulta_mensajes
            and not preparar_mensaje
            and not consultar_estado
            and not completar_mensaje
            and not fallar_mensaje
            and not monitor_mensajes
        ):
            return error(
                404,
                "NOT_FOUND",
                "Ruta no implementada"
            )

        # =====================================
        # VALIDACION DE UUID
        # =====================================

        if (
            consulta_individual
            or consulta_mensajes
            or preparar_mensaje
            or consultar_estado
            or completar_mensaje
            or fallar_mensaje
        ):
            conversation_id = partes[1]

            if not uuid_valido(conversation_id):
                return error(
                    400,
                    "INVALID_CONVERSATION_ID",
                    "UUID de conversacion no valido"
                )

            conversation_id = conversation_id.lower()

        if (
            consultar_estado
            or completar_mensaje
            or fallar_mensaje
        ):
            request_id = partes[3]

            if not uuid_valido(request_id):
                return error(
                    400,
                    "INVALID_REQUEST_ID",
                    "UUID de solicitud no valido"
                )

            request_id = request_id.lower()

        # =====================================
        # CONEXION SEGURA CON RDS
        # =====================================

        conn = conectar()

        with conn.cursor() as cur:
            cur.execute("SET time_zone = '+00:00'")

        # =====================================
        # GET /health
        # =====================================

        if solicitud == ("GET", "/health"):
            with conn.cursor() as cur:
                cur.execute("SELECT 1 AS disponible")
                cur.fetchone()

            return responder(200, {
                "ok": True,
                "servicio": "pc35-data",
                "estado": "disponible",
                "base_de_datos": "disponible"
            })

        # =====================================
        # GET /monitor/stats
        # =====================================

        if solicitud == ("GET", "/monitor/stats"):
            resultados = ejecutar_sp(
                conn,
                "sp_pc35_resumen_monitor"
            )

            return responder(200, {
                "ok": True,
                "resumen": resultados[0][0],
                "actividad_diaria": resultados[1]
            })

        # =====================================
        # GET /monitor/topics
        # =====================================

        if solicitud == ("GET", "/monitor/topics"):
            resultados = ejecutar_sp(
                conn,
                "sp_pc35_resumen_temas"
            )

            return responder(200, {
                "ok": True,
                "temas": resultados[0]
            })

        # =====================================
        # GET /conversations
        # =====================================

        if solicitud == ("GET", "/conversations"):
            query = event.get(
                "queryStringParameters"
            ) or {}

            try:
                limite, offset = paginacion(query)

            except (ValueError, TypeError):
                return error(
                    400,
                    "INVALID_INPUT",
                    "Parametros de paginacion invalidos"
                )

            resultados = ejecutar_sp(
                conn,
                "sp_pc35_listar_conversaciones",
                (limite, offset)
            )

            return responder(200, {
                "ok": True,
                "conversaciones": (
                    resultados[0] if resultados else []
                ),
                "limit": limite,
                "offset": offset
            })

        # =====================================
        # POST /conversations
        # =====================================

        if solicitud == ("POST", "/conversations"):

            try:
                datos = leer_body(event)

            except (ValueError, TypeError):
                return error(
                    400,
                    "INVALID_INPUT",
                    "Cuerpo JSON invalido"
                )

            tema_id = datos.get("tema_id")
            titulo = datos.get("titulo")

            if "usuario_id" in datos:
                return error(
                    400,
                    "INVALID_INPUT",
                    "No se permite elegir usuario_id"
                )

            if (
                type(tema_id) is not int
                or not 1 <= tema_id <= 65535
            ):
                return error(
                    400,
                    "INVALID_INPUT",
                    "tema_id no valido"
                )

            if not isinstance(titulo, str):
                return error(
                    400,
                    "INVALID_INPUT",
                    "El titulo debe ser texto"
                )

            titulo = titulo.strip()

            if not titulo or len(titulo) > 180:
                return error(
                    400,
                    "INVALID_INPUT",
                    "El titulo debe tener entre 1 y 180 caracteres"
                )

            conversation_id = str(uuid.uuid4())

            try:
                resultados = ejecutar_sp(
                    conn,
                    "sp_pc35_crear_conversacion",
                    (
                        conversation_id,
                        tema_id,
                        titulo
                    )
                )

            except pymysql.MySQLError as e:

                if (
                    len(e.args) >= 2
                    and e.args[0] == 1644
                    and e.args[1] == "INVALID_TOPIC"
                ):
                    return error(
                        400,
                        "INVALID_TOPIC",
                        "El tema indicado no existe"
                    )

                raise

            if not resultados or not resultados[0]:
                raise RuntimeError(
                    "Procedimiento sin resultado"
                )

            conversacion = resultados[0][0]

            return responder(201, {
                "id": conversacion["id"],
                "tema_id": conversacion["tema_id"],
                "titulo": conversacion["titulo"],
                "estado": conversacion["estado"],
                "creada_en": conversacion["creada_en"],
                **notificacion(
                    conn,
                    "conversation.created",
                    conversacion["event_id"],
                    conversation_id,
                    tema_id=tema_id
                )
            })

        # =====================================
        # GET /conversations/{id}
        # =====================================

        if consulta_individual:

            resultados = ejecutar_sp(
                conn,
                "sp_pc35_obtener_conversacion",
                (conversation_id,)
            )

            if not resultados or not resultados[0]:
                return error(
                    404,
                    "CONVERSATION_NOT_FOUND",
                    "Conversacion no encontrada"
                )

            return responder(200, {
                "ok": True,
                "conversacion": resultados[0][0]
            })

        # =====================================
        # GET /conversations/{id}/messages
        # =====================================

        if consulta_mensajes:

            query = event.get(
                "queryStringParameters"
            ) or {}

            try:
                limite, offset = paginacion(query)

            except (ValueError, TypeError):
                return error(
                    400,
                    "INVALID_INPUT",
                    "Parametros de paginacion invalidos"
                )

            conversacion = ejecutar_sp(
                conn,
                "sp_pc35_obtener_conversacion",
                (conversation_id,)
            )

            if not conversacion or not conversacion[0]:
                return error(
                    404,
                    "CONVERSATION_NOT_FOUND",
                    "Conversacion no encontrada"
                )

            resultados = ejecutar_sp(
                conn,
                "sp_pc35_listar_mensajes",
                (
                    conversation_id,
                    limite,
                    offset
                )
            )

            return responder(200, {
                "ok": True,
                "conversacion_id": conversation_id,
                "mensajes": (
                    resultados[0] if resultados else []
                ),
                "limit": limite,
                "offset": offset
            })

        # =====================================
        # POST /conversations/{id}/messages
        # =====================================

        if preparar_mensaje:

            try:
                datos = leer_body(event)

            except (ValueError, TypeError):
                return error(
                    400,
                    "INVALID_INPUT",
                    "Cuerpo JSON invalido"
                )

            request_id = datos.get("request_id")
            pregunta = datos.get("pregunta")
            historial_limit = datos.get(
                "historial_limit", 20
            )

            if not uuid_valido(request_id):
                return error(
                    400,
                    "INVALID_REQUEST_ID",
                    "request_id no valido"
                )

            request_id = request_id.lower()

            if (
                not isinstance(pregunta, str)
                or not pregunta.strip()
                or len(pregunta) > 4000
            ):
                return error(
                    400,
                    "INVALID_QUESTION",
                    "La pregunta debe tener entre 1 y 4000 caracteres"
                )

            pregunta = pregunta.strip()

            if (
                type(historial_limit) is not int
                or not 1 <= historial_limit <= 100
            ):
                return error(
                    400,
                    "INVALID_HISTORY_LIMIT",
                    "Limite de historial no valido"
                )

            try:
                resultados = ejecutar_sp(
                    conn,
                    "sp_pc35_preparar_mensaje",
                    (
                        conversation_id,
                        request_id,
                        pregunta,
                        historial_limit
                    )
                )

            except pymysql.MySQLError as e:

                if len(e.args) >= 2 and e.args[0] == 1644:

                    codigo = e.args[1]

                    if codigo == "CONVERSATION_NOT_FOUND":
                        return error(
                            404,
                            codigo,
                            "Conversacion no encontrada o inactiva"
                        )

                    if codigo == "REQUEST_ID_CONFLICT":
                        return error(
                            409,
                            codigo,
                            "request_id utilizado con otros datos"
                        )

                    if codigo in (
                        "INVALID_REQUEST_ID",
                        "INVALID_QUESTION",
                        "INVALID_HISTORY_LIMIT"
                    ):
                        return error(
                            400,
                            codigo,
                            "Parametros no validos"
                        )

                raise

            if (
                len(resultados) < 2
                or not resultados[0]
            ):
                raise RuntimeError(
                    "Resultado incompleto del procedimiento"
                )

            solicitud_mensaje = resultados[0][0]
            historial = resultados[1]

            es_nuevo = (
                solicitud_mensaje["event_id"] is not None
            )

            return responder(200, {
                "ok": True,
                "conversation_id": conversation_id,
                "request_id": request_id,
                "message_user_id": solicitud_mensaje[
                    "message_user_id"
                ],
                "estado": solicitud_mensaje["estado"],
                "tema": solicitud_mensaje["tema"],
                "event_id": solicitud_mensaje["event_id"],
                "duplicado": not es_nuevo,
                "debe_llamar_openai": (
                    es_nuevo
                    and solicitud_mensaje["estado"] == "recibido"
                ),
                "pregunta": pregunta,
                "historial": historial,
                **notificacion(
                    conn,
                    "message.created",
                    solicitud_mensaje["event_id"],
                    conversation_id,
                    request_id=request_id,
                    message_user_id=solicitud_mensaje[
                        "message_user_id"
                    ]
                )
            })

        # =====================================
        # GET /conversations/{id}/requests/{rid}
        # ACTUALIZADO PARA CONSULTAR ERRORES
        # =====================================

        if consultar_estado:

            resultados = ejecutar_sp(
                conn,
                "sp_pc35_estado_solicitud",
                (
                    conversation_id,
                    request_id
                )
            )

            if not resultados or not resultados[0]:
                return error(
                    404,
                    "REQUEST_NOT_FOUND",
                    "Solicitud no encontrada"
                )

            estado_solicitud = resultados[0][0]

            return responder(200, {
                "ok": True,
                "conversation_id": conversation_id,
                "request_id": request_id,
                "message_user_id": estado_solicitud[
                    "message_user_id"
                ],
                "estado": estado_solicitud["estado"],
                "event_id": estado_solicitud["event_id"],
                "message_assistant_id": estado_solicitud[
                    "message_assistant_id"
                ],
                "respuesta": estado_solicitud["respuesta"],
                "creada_en": estado_solicitud["creada_en"],
                "error_code": estado_solicitud.get(
                    "error_code"
                ),
                "error_message": estado_solicitud.get(
                    "error_message"
                )
            })

        # =====================================
        # POST /conversations/{id}/requests/{rid}/complete
        # =====================================

        if completar_mensaje:

            try:
                datos = leer_body(event)

            except (ValueError, TypeError):
                return error(
                    400,
                    "INVALID_INPUT",
                    "Cuerpo JSON invalido"
                )

            respuesta = datos.get("respuesta")
            modelo = datos.get(
                "modelo", "no_especificado"
            )

            if (
                not isinstance(respuesta, str)
                or not respuesta.strip()
                or len(respuesta) > 16000
            ):
                return error(
                    400,
                    "INVALID_ANSWER",
                    "La respuesta debe tener entre 1 y 16000 caracteres"
                )

            respuesta = respuesta.strip()

            if (
                not isinstance(modelo, str)
                or not modelo.strip()
                or len(modelo) > 120
            ):
                return error(
                    400,
                    "INVALID_MODEL",
                    "Nombre de modelo no valido"
                )

            modelo = modelo.strip()

            previo = ejecutar_sp(
                conn,
                "sp_pc35_estado_solicitud",
                (conversation_id, request_id)
            )

            ya_completado = bool(
                previo
                and previo[0]
                and previo[0][0]["estado"] == "completado"
            )

            try:
                resultados = ejecutar_sp(
                    conn,
                    "sp_pc35_completar_mensaje",
                    (
                        conversation_id,
                        request_id,
                        respuesta,
                        modelo
                    )
                )

            except pymysql.MySQLError as e:

                if len(e.args) >= 2 and e.args[0] == 1644:

                    codigo = e.args[1]

                    if codigo == "REQUEST_NOT_FOUND":
                        return error(
                            404,
                            codigo,
                            "Solicitud no encontrada"
                        )

                    if codigo == "REQUEST_NOT_COMPLETABLE":
                        return error(
                            409,
                            codigo,
                            "La solicitud no puede completarse"
                        )

                    if codigo == "INVALID_ANSWER":
                        return error(
                            400,
                            codigo,
                            "Respuesta no valida"
                        )

                raise

            if not resultados or not resultados[0]:
                raise RuntimeError(
                    "Procedimiento sin resultado"
                )

            mensaje = resultados[0][0]

            return responder(200, {
                "ok": True,
                "conversation_id": mensaje[
                    "conversation_id"
                ],
                "request_id": mensaje["request_id"],
                "estado": mensaje["estado"],
                "event_id": mensaje["event_id"],
                "message_assistant_id": mensaje[
                    "message_assistant_id"
                ],
                "respuesta": mensaje["respuesta"],
                "creada_en": mensaje["creado_en"],
                **notificacion(
                    conn,
                    "message.completed",
                    None if ya_completado
                    else mensaje["event_id"],
                    conversation_id,
                    request_id=request_id,
                    message_assistant_id=mensaje[
                        "message_assistant_id"
                    ]
                )
            })

        # =====================================
        # NUEVA RUTA
        # POST /conversations/{id}/requests/{rid}/fail
        # =====================================

        if fallar_mensaje:

            try:
                datos = leer_body(event)

            except (ValueError, TypeError):
                return error(
                    400,
                    "INVALID_INPUT",
                    "Cuerpo JSON invalido"
                )

            error_code = datos.get("error_code")
            error_message = datos.get("error_message")

            # Validar codigo de error

            if (
                not isinstance(error_code, str)
                or not error_code.strip()
                or len(error_code) > 80
            ):
                return error(
                    400,
                    "INVALID_ERROR_CODE",
                    "El codigo de error debe tener entre 1 y 80 caracteres"
                )

            # Validar descripcion del error

            if (
                not isinstance(error_message, str)
                or not error_message.strip()
                or len(error_message) > 500
            ):
                return error(
                    400,
                    "INVALID_ERROR_MESSAGE",
                    "El mensaje de error debe tener entre 1 y 500 caracteres"
                )

            error_code = error_code.strip()
            error_message = error_message.strip()

            # Registrar el error en MySQL

            try:
                resultados = ejecutar_sp(
                    conn,
                    "sp_pc35_fallar_mensaje",
                    (
                        conversation_id,
                        request_id,
                        error_code,
                        error_message
                    )
                )

            except pymysql.MySQLError as e:

                if len(e.args) >= 2 and e.args[0] == 1644:

                    codigo = e.args[1]

                    if codigo == "REQUEST_NOT_FOUND":
                        return error(
                            404,
                            codigo,
                            "Solicitud no encontrada"
                        )

                    if codigo == "REQUEST_ALREADY_COMPLETED":
                        return error(
                            409,
                            codigo,
                            "La solicitud ya fue completada"
                        )

                    if codigo == "REQUEST_NOT_FAILABLE":
                        return error(
                            409,
                            codigo,
                            "La solicitud no admite un cambio a error"
                        )

                    if codigo in (
                        "INVALID_ERROR_CODE",
                        "INVALID_ERROR_MESSAGE"
                    ):
                        return error(
                            400,
                            codigo,
                            "Datos del error no validos"
                        )

                    if codigo == "FAILURE_EVENT_MISSING":
                        return error(
                            500,
                            "INTERNAL_ERROR",
                            "No fue posible recuperar el evento de error"
                        )

                raise

            if not resultados or not resultados[0]:
                raise RuntimeError(
                    "Procedimiento sin resultado"
                )

            mensaje = resultados[0][0]

            duplicado = bool(mensaje["duplicado"])

            return responder(200, {
                "ok": True,
                "conversation_id": mensaje[
                    "conversation_id"
                ],
                "request_id": mensaje["request_id"],
                "message_user_id": mensaje[
                    "message_user_id"
                ],
                "estado": mensaje["estado"],
                "event_id": mensaje["event_id"],
                "error_code": mensaje["error_code"],
                "error_message": mensaje["error_message"],
                "creada_en": mensaje["creada_en"],
                "duplicado": duplicado,
                **notificacion(
                    conn,
                    "message.failed",
                    None if duplicado
                    else mensaje["event_id"],
                    conversation_id,
                    request_id=request_id,
                    message_user_id=mensaje[
                        "message_user_id"
                    ],
                    estado="error"
                )
            })

        # =====================================
        # GET /monitor/conversations
        # =====================================

        if solicitud == ("GET", "/monitor/conversations"):

            query = event.get(
                "queryStringParameters"
            ) or {}

            try:
                limite, offset = paginacion(query)

                tema_id = query.get("tema_id")

                if tema_id is not None:
                    tema_id = int(tema_id)

                    if not 1 <= tema_id <= 65535:
                        raise ValueError()

                desde = fecha_utc(query.get("desde"))
                hasta = fecha_utc(query.get("hasta"))

                if (
                    desde is not None
                    and hasta is not None
                    and desde > hasta
                ):
                    raise ValueError()

            except (ValueError, TypeError, OverflowError):
                return error(
                    400,
                    "INVALID_INPUT",
                    "Filtros o paginacion no validos"
                )

            resultados = ejecutar_sp(
                conn,
                "sp_pc35_monitor_conversaciones",
                (
                    tema_id,
                    desde,
                    hasta,
                    limite,
                    offset
                )
            )

            return responder(200, {
                "ok": True,
                "conversaciones": (
                    resultados[0] if resultados else []
                ),
                "limit": limite,
                "offset": offset
            })

        # =====================================
        # GET /monitor/conversations/{id}/messages
        # =====================================

        if monitor_mensajes:

            conversation_id = partes[2]

            if not uuid_valido(conversation_id):
                return error(
                    400,
                    "INVALID_CONVERSATION_ID",
                    "UUID de conversacion no valido"
                )

            conversation_id = conversation_id.lower()

            query = event.get(
                "queryStringParameters"
            ) or {}

            try:
                limite, offset = paginacion(query)

            except (ValueError, TypeError):
                return error(
                    400,
                    "INVALID_INPUT",
                    "Parametros de paginacion invalidos"
                )

            conversacion = ejecutar_sp(
                conn,
                "sp_pc35_obtener_conversacion",
                (conversation_id,)
            )

            if not conversacion or not conversacion[0]:
                return error(
                    404,
                    "CONVERSATION_NOT_FOUND",
                    "Conversacion no encontrada"
                )

            resultados = ejecutar_sp(
                conn,
                "sp_pc35_listar_mensajes",
                (
                    conversation_id,
                    limite,
                    offset
                )
            )

            return responder(200, {
                "ok": True,
                "conversation_id": conversation_id,
                "mensajes": (
                    resultados[0] if resultados else []
                ),
                "limit": limite,
                "offset": offset
            })

        return error(
            404,
            "NOT_FOUND",
            "Ruta no encontrada"
        )

    except Exception as e:

        print("Error interno:", type(e).__name__)

        if isinstance(e, KeyError):
            print("Campo faltante:", repr(e.args[0]))

        return error(
            500,
            "INTERNAL_ERROR",
            "Error interno del servicio"
        )

    finally:
        if conn is not None:
            conn.close()
