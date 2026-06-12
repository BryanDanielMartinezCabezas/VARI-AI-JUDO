"""
VAR-IA-JUDO — Backend FastAPI
H-01: endpoint de inferencia + WebSocket para árbitros
"""

import asyncio
import logging
import uuid
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from pipeline import run_pipeline, PipelineResult

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

app = FastAPI(title="VAR-IA-JUDO Backend", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # red local, sin internet
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Configuración de tatamis ─────────────────────────────────────────────────
TATAMIS = ["TATAMI_1", "TATAMI_2", "TATAMI_3"]

# ── Conexiones WebSocket activas: websocket → nombre del árbitro ─────────────
active_connections: dict[WebSocket, str] = {}

# ── Votos por revisión: id → {accion: [nombres que votaron]} ────────────────
revision_votes: dict[str, dict[str, list[str]]] = {}


async def broadcast(payload: dict):
    """Envía el payload a todos los árbitros conectados."""
    dead = []
    for ws in list(active_connections.keys()):
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        active_connections.pop(ws, None)


# ── Warmup: cargar modelos al arrancar, no en la primera petición ────────────

def _warmup_models():
    try:
        from pipeline import _load_models
        logger.info("Warmup: cargando modelos de IA en background...")
        _load_models()
        logger.info("Warmup: modelos listos ✔ — primera inferencia será rápida")
    except Exception as e:
        logger.error("Warmup falló (los modelos cargarán en la primera petición): %s", e)


@app.on_event("startup")
async def warmup():
    # En executor para no bloquear el arranque del servidor (~20-30 s de carga)
    asyncio.get_event_loop().run_in_executor(None, _warmup_models)


# ── Endpoints ────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok", "version": "0.1.0"}


@app.get("/tatamis")
def get_tatamis():
    return {"tatamis": TATAMIS}


@app.get("/clips/{filename}")
def get_clip(filename: str):
    path = Path("tmp") / filename
    if not path.exists() or not path.suffix == ".mp4":
        raise HTTPException(status_code=404, detail="Clip no encontrado")
    return FileResponse(path, media_type="video/mp4")


@app.post("/inferencia")
async def inferencia(
    clip: UploadFile = File(..., description="Video clip MP4 del segmento I→O"),
    tatami: str = Form("TATAMI_1"),
):
    """
    Recibe el clip recortado, corre el pipeline completo y devuelve el veredicto.

    Respuesta:
        {
          "tipo": "veredicto",
          "id": "uuid",
          "tatami": "TATAMI_1",
          "clase": "Ippon" | "Waza-ari" | "Sin Puntuacion",
          "confianza": 0.0–1.0,
          "uke": "azul" | "blanco" | "desconocido",
          "logs": ["...", ...]
        }
    """
    revision_id = str(uuid.uuid4())[:8]
    logger.info("[%s] Revisión recibida — tatami=%s archivo=%s", revision_id, tatami, clip.filename)

    tmp_dir = Path("tmp")
    tmp_dir.mkdir(exist_ok=True)
    # Guardar clip crudo con nombre fijo — se sirve al árbitro sin overlays
    raw_path = tmp_dir / f"{revision_id}_raw.mp4"

    try:
        content = await clip.read()
        raw_path.write_bytes(content)
        logger.info("[%s] Clip guardado en %s (%d bytes)", revision_id, raw_path, len(content))

        result: PipelineResult = await asyncio.get_event_loop().run_in_executor(
            None, run_pipeline, str(raw_path), revision_id
        )

        veredicto = {
            "tipo": "veredicto",
            "id": revision_id,
            "tatami": tatami,
            "clase": result.clase,
            "confianza": round(result.confianza, 4),
            "uke": result.uke,
            "maniqui_png": result.maniqui_png,
            "clip_url": f"/clips/{revision_id}_raw.mp4",
            # URL para tablets de árbitros (vía HTTP en la red local)
            "annotated_url": f"/clips/{revision_id}_annotated.mp4"
                if result.annotated_clip_path else None,
            # Path absoluto: el operador corre en la misma máquina y lo abre con file://
            "annotated_clip_path": str(Path(result.annotated_clip_path).resolve())
                if result.annotated_clip_path else None,
            "logs": result.logs,
        }

        revision_votes[revision_id] = {
            "aceptar": [],
            "rechazar": [],
            "otra_vista": [],
        }

        logger.info("[%s] Veredicto: %s (%.1f%%) uke=%s", revision_id, result.clase, result.confianza * 100, result.uke)
        await broadcast(veredicto)
        return JSONResponse(content=veredicto)

    except Exception:
        if raw_path.exists():
            raw_path.unlink()
        raise


@app.websocket("/ws/arbitro/{nombre}")
async def ws_arbitro(websocket: WebSocket, nombre: str):
    """Canal WebSocket para árbitros — reciben veredictos y envían votos."""
    await websocket.accept()
    active_connections[websocket] = nombre
    logger.info("Árbitro conectado: %s (total=%d)", nombre, len(active_connections))

    try:
        while True:
            data = await websocket.receive_json()
            tipo = data.get("tipo", "")

            if tipo == "solicitar_revision":
                descripcion = data.get("descripcion", "")
                tatami = data.get("tatami", "TATAMI_1")
                notif = {
                    "tipo": "notificacion",
                    "mensaje": f"{nombre} ha solicitado una revisión",
                    "nombre": nombre,
                    "descripcion": descripcion,
                    "tatami": tatami,
                }
                logger.info("[solicitar_revision] %s — %s", nombre, descripcion)
                await broadcast(notif)

            elif tipo == "voto":
                revision_id = data.get("id", "")
                accion = data.get("accion", "")

                if revision_id not in revision_votes:
                    continue
                votes = revision_votes[revision_id]
                if accion not in votes:
                    continue

                # Un árbitro solo vota una vez por revisión
                ya_voto = any(nombre in lista for lista in votes.values())
                if ya_voto:
                    continue

                votes[accion].append(nombre)

                total = len(active_connections)
                mayoria = len(votes[accion]) > total / 2

                resultado = {
                    "tipo": "resultado_voto",
                    "id": revision_id,
                    "accion": accion,
                    "nombre": nombre,
                    "votos": {k: len(v) for k, v in votes.items()},
                    "mayoria": mayoria,
                }
                await broadcast(resultado)

                if mayoria:
                    logger.info("[voto] Mayoría: %s → %s", revision_id, accion)
                    revision_votes.pop(revision_id, None)

            elif tipo == "cancelar_revision":
                await broadcast({
                    "tipo": "cancelar_revision",
                    "nombre": nombre,
                    "tatami": data.get("tatami", ""),
                })
                logger.info("[cancelar_revision] %s", nombre)

    except WebSocketDisconnect:
        active_connections.pop(websocket, None)
        logger.info("Árbitro desconectado: %s (total=%d)", nombre, len(active_connections))
    except Exception as e:
        active_connections.pop(websocket, None)
        logger.error("Error en WS de %s: %s", nombre, e)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
