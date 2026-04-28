"""
VAR-IA-JUDO — Pipeline de Inferencia
RF-DETR → ffmpeg crop → YOLOv8m-pose → Hydra (JudoEnsembleModel)

Rutas de modelos relativas a la raíz del repo (un nivel arriba de backend/).
"""

import json
import logging
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn as nn
from PIL import Image
from transformers import VideoMAEModel

logger = logging.getLogger(__name__)

# ── Rutas de modelos ──────────────────────────────────────────────────────────
ROOT = Path(__file__).parent.parent
HYDRA_CKPT   = ROOT / "models" / "judo_ensemble_decoder.pth"
RFDETR_CKPT  = ROOT / "models" / "rfdetr_checkpoint.pth"
FFMPEG_BIN   = ROOT / "Referencias" / "LossesCut" / "resources" / "ffmpeg.exe"

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"

# Clases de salida
CLASES = ["Sin Puntuacion", "Waza-ari", "Ippon"]
UKES   = ["azul", "blanco"]

# ── Arquitectura Hydra (debe coincidir exactamente con el entrenamiento) ──────

class JudoEnsembleModel(nn.Module):
    def __init__(self, hidden_dim: int = 768, num_classes: int = 3):
        super().__init__()

        # A. Rama visual — VideoMAE (se carga por separado, aquí solo el decoder)
        self.mae_proj = nn.Linear(hidden_dim, 256)

        # B. Rama biométrica — GRU sobre keypoints YOLO
        # Entrada: 2 judokas × 17 keypoints × 3 (x, y, conf) = 102 features por frame
        self.biometry_gru = nn.GRU(
            input_size=2 * 17 * 3,
            hidden_size=256,
            num_layers=2,
            batch_first=True,
            dropout=0.3,
        )

        # C. Fusión por Cross-Attention (query=MAE, key/value=GRU)
        self.cross_attention = nn.MultiheadAttention(
            embed_dim=256,
            num_heads=8,
            batch_first=True,
        )

        # D. Cabezas de clasificación
        self.decoder  = nn.Sequential(nn.LayerNorm(256), nn.Linear(256, num_classes))
        self.uke_head = nn.Sequential(nn.LayerNorm(256), nn.Linear(256, 2))

    def forward(self, mae_cls: torch.Tensor, biometry_seq: torch.Tensor):
        """
        mae_cls      [B, 768]              — CLS token de VideoMAE
        biometry_seq [B, seq, 2, 17, 3]   — keypoints por frame
        """
        # Rama MAE
        query = self.mae_proj(mae_cls).unsqueeze(1)          # [B, 1, 256]

        # Rama GRU
        B, seq, judokas, kp, dims = biometry_seq.shape
        bio_flat = biometry_seq.reshape(B, seq, judokas * kp * dims)  # [B, seq, 102]
        _, h_n = self.biometry_gru(bio_flat)                 # h_n: [2, B, 256]
        kv = h_n[-1].unsqueeze(1)                            # [B, 1, 256]

        # Cross-Attention
        fused, _ = self.cross_attention(query=query, key=kv, value=kv)
        fused = fused.squeeze(1)                             # [B, 256]

        return self.decoder(fused), self.uke_head(fused)


# ── Carga lazy de modelos (se inicializan al primer uso) ─────────────────────
_videomae   = None
_hydra      = None
_rfdetr     = None
_pose_model = None


def _load_models():
    global _videomae, _hydra, _rfdetr, _pose_model

    if _hydra is not None:
        return  # ya cargados

    logger.info("Cargando modelos en %s...", DEVICE)

    # VideoMAE
    logger.info("  → VideoMAE")
    _videomae = VideoMAEModel.from_pretrained("MCG-NJU/videomae-base-finetuned-kinetics")
    _videomae.eval().to(DEVICE)

    # Hydra
    logger.info("  → Hydra (JudoEnsembleModel)")
    _hydra = JudoEnsembleModel().to(DEVICE)
    if HYDRA_CKPT.exists():
        state = torch.load(HYDRA_CKPT, map_location=DEVICE, weights_only=True)
        # El checkpoint puede estar envuelto en un dict
        if "model_state_dict" in state:
            state = state["model_state_dict"]
        _hydra.load_state_dict(state, strict=False)
        logger.info("  → Hydra cargado desde %s", HYDRA_CKPT)
    else:
        logger.warning("  ⚠ Checkpoint Hydra no encontrado en %s — usando pesos aleatorios", HYDRA_CKPT)
    _hydra.eval()

    # RF-DETR
    logger.info("  → RF-DETR")
    try:
        from rfdetr import RFDETRNano
        _rfdetr = RFDETRNano(pretrain_weights=str(RFDETR_CKPT))
        _rfdetr.optimize_for_inference()
    except Exception as e:
        logger.warning("  ⚠ RF-DETR no disponible: %s", e)
        _rfdetr = None

    # YOLOv8m-pose
    logger.info("  → YOLOv8m-pose")
    try:
        from ultralytics import YOLO
        _pose_model = YOLO("yolov8m-pose.pt")
    except Exception as e:
        logger.warning("  ⚠ YOLOv8m-pose no disponible: %s", e)
        _pose_model = None

    logger.info("Modelos listos.")


# ── Utilidades de video ───────────────────────────────────────────────────────

def _sample_frames(video_path: str, n_frames: int = 16) -> list[np.ndarray]:
    """Muestrea n_frames uniformemente del clip."""
    cap = cv2.VideoCapture(video_path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    if total == 0:
        cap.release()
        return []

    indices = np.linspace(0, total - 1, n_frames, dtype=int)
    frames = []
    for idx in indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(idx))
        ret, frame = cap.read()
        if ret:
            frames.append(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
    cap.release()
    return frames


def _frames_to_mae_tensor(frames: list[np.ndarray]) -> torch.Tensor:
    """Convierte lista de frames RGB a tensor VideoMAE [1, T, C, H, W]."""
    resized = [cv2.resize(f, (224, 224)) for f in frames]
    arr = np.stack(resized).astype(np.float32) / 255.0
    # Normalización ImageNet
    mean = np.array([0.485, 0.456, 0.406])
    std  = np.array([0.229, 0.224, 0.225])
    arr  = (arr - mean) / std
    tensor = torch.from_numpy(arr).permute(0, 3, 1, 2)  # [T, C, H, W]
    return tensor.unsqueeze(0).to(DEVICE)               # [1, T, C, H, W]


def _detect_uke_rfdetr(frame_rgb: np.ndarray, logs: list[str]) -> int:
    """
    Usa RF-DETR para detectar judokas y determinar el uke.
    Clase 0 = azul, Clase 1 = blanco.
    Retorna: 0 (azul) o 1 (blanco), -1 si no detecta.
    """
    if _rfdetr is None:
        logs.append("RF-DETR no disponible — uke desconocido")
        return -1

    try:
        pil_img = Image.fromarray(frame_rgb)
        dets = _rfdetr.predict(pil_img, threshold=0.50)
        if len(dets) == 0:
            logs.append("RF-DETR: sin detecciones")
            return -1

        # Tomar la detección con menor confidence class 1 (blanco = uke más común)
        # Lógica simplificada: el que tiene bbox más centrado es el uke
        h, w = frame_rgb.shape[:2]
        center_x = w / 2
        best_idx = -1
        best_dist = float("inf")
        for i, det in enumerate(dets):
            bx = (det.xyxy[0] + det.xyxy[2]) / 2
            dist = abs(bx - center_x)
            if dist < best_dist:
                best_dist = dist
                best_idx = i

        uke_class = int(dets[best_idx].cls) if best_idx >= 0 else -1
        logs.append(f"RF-DETR: uke detectado como clase {uke_class}")
        return uke_class
    except Exception as e:
        logs.append(f"RF-DETR error: {e}")
        return -1


def _extract_pose_sequence(frames: list[np.ndarray], logs: list[str]) -> np.ndarray:
    """
    Extrae keypoints YOLO para cada frame.
    Retorna array [T, 2, 17, 3] (T frames, 2 judokas, 17 kp, x/y/conf).
    """
    T = len(frames)
    seq = np.zeros((T, 2, 17, 3), dtype=np.float32)

    if _pose_model is None:
        logs.append("YOLOv8-pose no disponible — usando keypoints cero")
        return seq

    h, w = frames[0].shape[:2] if frames else (224, 224)

    for i, frame in enumerate(frames):
        try:
            results = _pose_model(frame, verbose=False)[0]
            kps = results.keypoints  # [N, 17, 3]
            if kps is None or len(kps) == 0:
                continue
            for j in range(min(2, len(kps))):
                kp = kps[j].data[0].cpu().numpy()   # [17, 3]
                kp[:, 0] /= w
                kp[:, 1] /= h
                kp = np.clip(kp, 0.0, 1.0)
                seq[i, j] = kp
        except Exception as e:
            logs.append(f"Pose frame {i}: {e}")

    logs.append(f"Pose extraída: {T} frames, shape={seq.shape}")
    return seq


# ── Resultado del pipeline ────────────────────────────────────────────────────

@dataclass
class PipelineResult:
    clase:     str
    confianza: float
    uke:       str
    logs:      list[str] = field(default_factory=list)


# ── Pipeline principal ────────────────────────────────────────────────────────

def run_pipeline(clip_path: str, revision_id: str = "?") -> PipelineResult:
    """
    Ejecuta el pipeline completo sobre el clip y devuelve PipelineResult.
    Se llama desde un executor (hilo separado) para no bloquear FastAPI.
    """
    logs: list[str] = []

    def log(msg: str):
        logger.info("[%s] %s", revision_id, msg)
        logs.append(msg)

    log(f"Pipeline iniciado — clip: {clip_path}")

    try:
        _load_models()
    except Exception as e:
        log(f"ERROR cargando modelos: {e}")
        return PipelineResult("Sin Puntuacion", 0.0, "desconocido", logs)

    # 1. Muestrear frames
    log("Muestreando 16 frames...")
    frames = _sample_frames(clip_path, n_frames=16)
    if not frames:
        log("ERROR: no se pudieron leer frames del clip")
        return PipelineResult("Sin Puntuacion", 0.0, "desconocido", logs)
    log(f"Frames extraídos: {len(frames)}")

    # 2. Detectar uke con RF-DETR (en el frame central)
    log("Detectando uke con RF-DETR...")
    mid_frame = frames[len(frames) // 2]
    uke_idx = _detect_uke_rfdetr(mid_frame, logs)
    uke_str = UKES[uke_idx] if uke_idx in (0, 1) else "desconocido"

    # 3. Extraer keypoints YOLO
    log("Extrayendo pose con YOLOv8m-pose...")
    pose_seq = _extract_pose_sequence(frames, logs)  # [T, 2, 17, 3]

    # 4. Inferencia VideoMAE
    log("Ejecutando VideoMAE...")
    mae_tensor = _frames_to_mae_tensor(frames)  # [1, T, C, H, W]
    with torch.no_grad():
        mae_out = _videomae(pixel_values=mae_tensor)
        mae_cls = mae_out.last_hidden_state[:, 0, :]  # CLS token [1, 768]

    # 5. Inferencia Hydra
    log("Ejecutando Hydra...")
    bio_tensor = torch.from_numpy(pose_seq).unsqueeze(0).to(DEVICE)  # [1, T, 2, 17, 3]
    with torch.no_grad():
        logits_accion, logits_uke = _hydra(mae_cls, bio_tensor)
        probs_accion = torch.softmax(logits_accion, dim=1)[0]
        pred_clase   = int(torch.argmax(probs_accion).item())
        confianza    = float(probs_accion[pred_clase].item())

        # Uke desde Hydra si RF-DETR no detectó
        if uke_idx == -1:
            pred_uke = int(torch.argmax(logits_uke, dim=1)[0].item())
            uke_str  = UKES[pred_uke]
            log(f"Uke desde Hydra: {uke_str}")

    clase_str = CLASES[pred_clase]
    log(f"Resultado: {clase_str} ({confianza * 100:.1f}%) — uke={uke_str}")

    return PipelineResult(clase_str, confianza, uke_str, logs)
