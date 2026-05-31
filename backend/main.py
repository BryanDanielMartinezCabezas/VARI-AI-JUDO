"""
VAR-IA-JUDO — Backend FastAPI
H-01: endpoint de inferencia + WebSocket para árbitros (Sprint 1: stub de WebSocket)
"""

import asyncio
import logging
import uuid
from pathlib import Path

from fastapi import FastAPI, File, Form, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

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

# ── Conexiones WebSocket activas (árbitros) ──────────────────────────────────
active_connections: list[WebSocket] = []


async def broadcast(payload: dict):
    """Envía el veredicto a todos los árbitros conectados."""
    dead = []
    for ws in active_connections:
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        active_connections.remove(ws)


# ── Endpoints ────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok", "version": "0.1.0"}


@app.post("/inferencia")
async def inferencia(
    clip: UploadFile = File(..., description="Video clip MP4 del segmento I→O"),
    tatami: str = Form("TATAMI_1"),
):
    """
    Recibe el clip recortado, corre el pipeline completo y devuelve el veredicto.

    Respuesta:
        {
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

    # Guardar clip temporal
    tmp_dir = Path("tmp")
    tmp_dir.mkdir(exist_ok=True)
    tmp_path = tmp_dir / f"{revision_id}_{clip.filename}"

    try:
        content = await clip.read()
        tmp_path.write_bytes(content)
        logger.info("[%s] Clip guardado en %s (%d bytes)", revision_id, tmp_path, len(content))

        result: PipelineResult = await asyncio.get_event_loop().run_in_executor(
            None, run_pipeline, str(tmp_path), revision_id
        )

        veredicto = {
            "id": revision_id,
            "tatami": tatami,
            "clase": result.clase,
            "confianza": round(result.confianza, 4),
            "uke": result.uke,
            "maniqui_png": result.maniqui_png,
            "annotated_clip_path": result.annotated_clip_path,
            "logs": result.logs,
        }

        logger.info("[%s] Veredicto: %s (%.1f%%) uke=%s", revision_id, result.clase, result.confianza * 100, result.uke)

        # Broadcast a árbitros conectados
        await broadcast(veredicto)

        return JSONResponse(content=veredicto)

    finally:
        if tmp_path.exists():
            tmp_path.unlink()


@app.websocket("/ws/arbitro/{nombre}")
async def ws_arbitro(websocket: WebSocket, nombre: str):
    """Canal WebSocket para árbitros — reciben veredictos en tiempo real."""
    await websocket.accept()
    active_connections.append(websocket)
    logger.info("Árbitro conectado: %s (total=%d)", nombre, len(active_connections))
    try:
        while True:
            # Mantener conexión viva; los árbitros reciben via broadcast
            data = await websocket.receive_text()
            # Sprint 2: procesar votos de árbitros aquí
            logger.debug("Mensaje de árbitro %s: %s", nombre, data)
    except WebSocketDisconnect:
        active_connections.remove(websocket)
        logger.info("Árbitro desconectado: %s (total=%d)", nombre, len(active_connections))


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
