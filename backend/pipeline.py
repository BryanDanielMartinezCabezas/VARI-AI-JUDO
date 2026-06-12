"""
VAR-IA-JUDO — Pipeline de Inferencia
Preprocesamiento y arquitectura idénticos al notebook Inferencias (1).ipynb
para garantizar resultados reproducibles.

Pipeline:
  1. RF-DETR crop  → union bbox de todos los frames + padding 40px → resize 224×224
  2. Muestreo 16 frames  → 5 de [0, 60%] + 11 de [60%, fin], deduplicados
  3. YOLO pose   → 17 kp por judoca en el frame 224×224; x/=224, y/=224, clamp [0,1]
  4. VideoMAE    → pixel_values [1, 16, 3, 224, 224]
  5. Hydra       → logits_accion [1,3]  logits_uke [1,2]
"""

import base64
import io
import logging
import pickle
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import matplotlib
matplotlib.use('Agg')  # headless — sin display
import matplotlib.pyplot as plt
from mpl_toolkits.mplot3d import Axes3D  # noqa: F401
import numpy as np
import torch
import torch.nn as nn
from PIL import Image
from transformers import VideoMAEModel

logger = logging.getLogger(__name__)

# ── Rutas ─────────────────────────────────────────────────────────────────────
ROOT        = Path(__file__).parent.parent
HYDRA_CKPT  = ROOT / "models" / "judovar_ai_v2_900clips.pth"
RFDETR_CKPT = ROOT / "models" / "rfdetr_checkpoint.pth"
FFMPEG_BIN  = ROOT / "Referencias" / "LossesCut" / "resources" / "ffmpeg.exe"
DECO_CKPT   = ROOT / "models" / "DECO" / "deco_model.pth"
SMPLX_PKL   = ROOT / "models" / "DECO" / "models" / "smplx" / "SMPLX_NEUTRAL.pkl"
DECO_REPO   = ROOT / "deco_repo"

# RTX 50xx (Blackwell sm_120) requiere PyTorch cu128 — detectar compatibilidad
def _detect_device() -> str:
    if not torch.cuda.is_available():
        return "cpu"
    try:
        torch.zeros(1).cuda()   # test rápido
        return "cuda"
    except Exception:
        return "cpu"

DEVICE = _detect_device()
import logging as _log
_log.getLogger(__name__).info("Device seleccionado: %s", DEVICE)

CLASES     = ["Ippon", "Waza_ari", "Sin_Puntuacion"]
UKES       = ["azul", "blanco"]
RFDETR_MAP = {1: 0, 2: 1}   # class_id RF-DETR → índice judoca (igual que notebook)
NUM_FRAMES = 16
PADDING    = 40


# ── Arquitectura Hydra — copia exacta del notebook ────────────────────────────
# El forward recibe video_pixels y llama VideoMAE internamente (igual que en
# el entrenamiento), para que los pesos del checkpoint carguen sin errores.

class JudoEnsembleModel(nn.Module):
    def __init__(self, hidden_dim: int = 768, num_classes: int = 3):
        super().__init__()
        self.visual_attention = nn.Sequential(nn.Linear(hidden_dim, 1), nn.Softmax(dim=1))
        self.frame_projector  = nn.Sequential(nn.Linear(102, 256), nn.ReLU(), nn.Dropout(0.2))
        self.biometry_gru     = nn.GRU(256, 256, num_layers=1, batch_first=True)
        self.biometry_out     = nn.Sequential(nn.Linear(256, hidden_dim), nn.ReLU())
        self.delta_projector  = nn.Sequential(nn.Linear(102, 256), nn.ReLU(), nn.Dropout(0.2))
        self.cross_attention  = nn.MultiheadAttention(hidden_dim, 8, batch_first=True, dropout=0.2)
        self.fusion_layer     = nn.Linear(1792, hidden_dim)
        self.decoder = nn.Sequential(
            nn.Linear(hidden_dim, 512), nn.ReLU(), nn.Dropout(0.3),
            nn.Linear(512, 256), nn.ReLU(), nn.Linear(256, num_classes),
        )    
        self.uke_head = nn.Sequential(
            nn.Linear(hidden_dim, 128), nn.ReLU(), nn.Dropout(0.2), nn.Linear(128, 2),
        )

    def forward(self, video_pixels: torch.Tensor, biometry_data: torch.Tensor):
        """
        video_pixels   [B, 16, 3, 224, 224]
        biometry_data  [B, 16, 2, 17, 3]
        """
        # Rama visual — VideoMAE (congelado)
        with torch.no_grad():
            raw = _videomae(pixel_values=video_pixels).last_hidden_state  # [B, T', 768]
        attn_w        = self.visual_attention(raw)           # [B, T', 1]
        video_features = (attn_w * raw).sum(dim=1)          # [B, 768]

        # Rama biométrica
        b, f, j, k, c = biometry_data.shape
        bio_seq = biometry_data.view(b, f, -1)              # [B, 16, 102]
        delta   = bio_seq[:, -1, :] - bio_seq[:, 0, :]     # [B, 102]

        delta_features = self.delta_projector(delta)        # [B, 256]
        frame_features = self.frame_projector(bio_seq)      # [B, 16, 256]
        gru_out, _     = self.biometry_gru(frame_features)  # [B, 16, 256]
        bio_seq_out    = self.biometry_out(gru_out)         # [B, 16, 768]

        # Cross-Attention
        query    = video_features.unsqueeze(1)              # [B, 1, 768]
        attn_out, _ = self.cross_attention(query=query, key=bio_seq_out, value=bio_seq_out)
        attended = attn_out.squeeze(1)                      # [B, 768]

        # Fusión: 768 + 768 + 256 = 1792
        combined = torch.cat((video_features, attended, delta_features), dim=1)
        fused    = self.fusion_layer(combined)              # [B, 768]

        return self.decoder(fused), self.uke_head(fused)


# ── Estado global de modelos (carga lazy) ─────────────────────────────────────
_videomae:   VideoMAEModel | None = None
_hydra:      JudoEnsembleModel | None = None
_rfdetr     = None
_pose_model = None
_deco       = None

# SMPL-X template (cargado junto con DECO, inmutable entre inferencias)
_smplx_verts:   np.ndarray | None = None   # [10475, 3]
_smplx_faces:   np.ndarray | None = None   # [20908, 3]
_smplx_mapeo:   np.ndarray | None = None   # [10475] — joint primario por vértice (0-25)


def _load_models():
    global _videomae, _hydra, _rfdetr, _pose_model
    if _hydra is not None:
        return

    logger.info("Cargando modelos en %s...", DEVICE)

    logger.info("  → VideoMAE")
    _videomae = VideoMAEModel.from_pretrained(
        "MCG-NJU/videomae-base-finetuned-kinetics"
    ).eval().to(DEVICE)

    logger.info("  → Hydra")
    _hydra = JudoEnsembleModel().to(DEVICE)
    if HYDRA_CKPT.exists():
        state = torch.load(HYDRA_CKPT, map_location=DEVICE, weights_only=True)
        if isinstance(state, dict) and "model_state_dict" in state:
            state = state["model_state_dict"]
        _hydra.load_state_dict(state, strict=True)
        logger.info("  ✓ Hydra cargado desde %s", HYDRA_CKPT)
    else:
        logger.warning("  ⚠ Checkpoint Hydra no encontrado — resultados aleatorios")
    _hydra.eval()

    logger.info("  → RF-DETR")
    try:
        from rfdetr import RFDETRNano
        _rfdetr = RFDETRNano(pretrain_weights=str(RFDETR_CKPT))
        _rfdetr.optimize_for_inference()
        logger.info("  ✓ RF-DETR listo")
    except Exception as e:
        logger.warning("  ⚠ RF-DETR no disponible: %s", e)
        _rfdetr = None

    logger.info("  → YOLOv8m-pose")
    try:
        from ultralytics import YOLO
        _pose_model = YOLO("yolov8m-pose.pt")
        logger.info("  ✓ YOLO listo")
    except Exception as e:
        logger.warning("  ⚠ YOLOv8m-pose no disponible: %s", e)
        _pose_model = None

    logger.info("  → DECO + SMPL-X")
    try:
        global _deco, _smplx_verts, _smplx_faces, _smplx_mapeo
        if str(DECO_REPO) not in sys.path:
            sys.path.insert(0, str(DECO_REPO))
        from models.deco import DECO as DECOModel
        _deco = DECOModel("hrnet", pretrained=False).to(DEVICE)
        ckpt = torch.load(DECO_CKPT, map_location=DEVICE, weights_only=False)
        sd   = ckpt.get("deco", ckpt.get("model", ckpt))
        try:
            _deco.load_state_dict(sd, strict=True)
        except RuntimeError:
            _deco.load_state_dict(sd, strict=False)
        _deco.eval()
        logger.info("  ✓ DECO listo")

        with open(SMPLX_PKL, "rb") as f:
            smplx_data = pickle.load(f, encoding="latin1")
        _smplx_verts = np.array(smplx_data["v_template"], dtype=np.float32)   # [10475, 3]
        _smplx_faces = np.array(smplx_data["f"],          dtype=np.int64)     # [20908, 3]
        weights26    = np.array(smplx_data["weights"],    dtype=np.float32)[:, :26]
        _smplx_mapeo = np.argmax(weights26, axis=1)                           # [10475]
        logger.info("  ✓ SMPL-X template: %d verts, %d faces", len(_smplx_verts), len(_smplx_faces))
    except Exception as e:
        logger.warning("  ⚠ DECO/SMPL-X no disponible: %s", e)
        _deco = None

    logger.info("Todos los modelos listos.")


# ── Utilidades de video ────────────────────────────────────────────────────────

def _read_frames_ffmpeg(video_path: str) -> tuple[list[np.ndarray], int, int]:
    """Lee todos los frames del clip via ffmpeg → lista de arrays BGR, (w, h)."""
    # Obtener resolución
    probe = subprocess.run(
        ["ffprobe", "-v", "quiet", "-print_format", "json", "-show_streams", video_path],
        capture_output=True, text=True,
    )
    fw, fh = 854, 480
    import json
    for s in json.loads(probe.stdout).get("streams", []):
        if s.get("codec_type") == "video":
            fw, fh = int(s["width"]), int(s["height"])
            break

    ffmpeg = str(FFMPEG_BIN) if FFMPEG_BIN.exists() else "ffmpeg"
    proc = subprocess.Popen(
        [ffmpeg, "-i", video_path, "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    frames = []
    frame_size = fw * fh * 3
    while True:
        raw = proc.stdout.read(frame_size)
        if len(raw) < frame_size:
            break
        frames.append(np.frombuffer(raw, dtype=np.uint8).reshape((fh, fw, 3)).copy())
    proc.stdout.close()
    proc.wait()
    return frames, fw, fh


def _rfdetr_crop(frames: list[np.ndarray], fw: int, fh: int, logs: list[str]) -> list[np.ndarray]:
    """
    Paso 1 del notebook: detecta judokas con RF-DETR en muestras del clip,
    calcula la union bbox + padding, recorta y redimensiona a 224×224.
    Si RF-DETR no está disponible, redimensiona directamente.
    """
    if _rfdetr is None:
        logs.append("RF-DETR no disponible — resize directo a 224×224")
        return [cv2.resize(f, (224, 224)) for f in frames]

    # Muestrear cada ~10% para la detección
    step = max(1, len(frames) // 10)
    all_boxes = []
    for i in range(0, len(frames), step):
        f640    = cv2.resize(frames[i], (640, 640))
        img_rgb = cv2.cvtColor(f640, cv2.COLOR_BGR2RGB)
        dets    = _rfdetr.predict(Image.fromarray(img_rgb), threshold=0.50)
        sx, sy  = fw / 640.0, fh / 640.0
        for xyxy in dets.xyxy:
            all_boxes.append([int(xyxy[0]*sx), int(xyxy[1]*sy),
                               int(xyxy[2]*sx), int(xyxy[3]*sy)])

    if all_boxes:
        bn    = np.array(all_boxes)
        x_min = max(0,  bn[:, 0].min() - PADDING)
        y_min = max(0,  bn[:, 1].min() - PADDING)
        x_max = min(fw, bn[:, 2].max() + PADDING)
        y_max = min(fh, bn[:, 3].max() + PADDING)
        logs.append(f"RF-DETR crop: ({x_min},{y_min})→({x_max},{y_max})")
    else:
        x_min, y_min, x_max, y_max = 0, 0, fw, fh
        logs.append("RF-DETR: sin detecciones — usando frame completo")

    cropped = []
    for f in frames:
        roi = f[y_min:y_max, x_min:x_max]
        if roi.size > 0:
            cropped.append(cv2.resize(roi, (224, 224)))
    return cropped


def _sample_16(frames: list[np.ndarray], logs: list[str]) -> list[np.ndarray]:
    """
    Paso 2 del notebook: 5 frames de [0, 60%] + 11 frames de [60%, fin],
    deduplicados, primeros 16.
    """
    total = len(frames)
    corte = int(total * 0.6)
    idx_ini = np.linspace(0, corte,       5,  dtype=int)
    idx_fin = np.linspace(corte, total-1, 11, dtype=int)
    indices = sorted(set(np.concatenate([idx_ini, idx_fin]).tolist()))[:NUM_FRAMES]

    sel = []
    for idx in indices:
        rgb = cv2.cvtColor(frames[idx], cv2.COLOR_BGR2RGB)
        sel.append(rgb / 255.0)
    while len(sel) < NUM_FRAMES:
        sel.append(np.zeros((224, 224, 3)))

    logs.append(f"Muestreo: {len(indices)} índices únicos → {len(sel)} frames")
    return sel


def _extract_pose(frames_crop: list[np.ndarray], indices: list[int],
                  logs: list[str]) -> np.ndarray:
    """
    Paso 3 del notebook: YOLO sobre el frame 224×224 ya recortado.
    RF-DETR detecta judokas en ese frame → YOLO sobre la bbox de cada judoca.
    Retorna [16, 2, 17, 3] normalizado ÷224, clamp [0,1].
    """
    T   = NUM_FRAMES
    seq = np.zeros((T, 2, 17, 3), dtype=np.float32)

    if _pose_model is None:
        logs.append("YOLO no disponible — keypoints cero")
        return seq

    for fi, idx in enumerate(indices[:T]):
        frame = frames_crop[idx]  # BGR 224×224
        img_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        judocas = {0: np.zeros((17, 3)), 1: np.zeros((17, 3))}

        # Detectar judokas con RF-DETR en el frame 224×224
        if _rfdetr is not None:
            try:
                dets = _rfdetr.predict(Image.fromarray(img_rgb), threshold=0.50)
                for xyxy, cid in zip(dets.xyxy, dets.class_id):
                    idx_j = RFDETR_MAP.get(int(cid))
                    if idx_j is None:
                        continue
                    if judocas[idx_j].sum() != 0:
                        continue  # ya asignado
                    x1, y1, x2, y2 = [int(v) for v in xyxy]
                    x1, y1 = max(0, x1), max(0, y1)
                    x2, y2 = min(224, x2), min(224, y2)
                    if x2 <= x1 or y2 <= y1:
                        continue
                    roi = frame[y1:y2, x1:x2].copy()
                    res = _pose_model(roi, verbose=False)[0]
                    if len(res.keypoints) == 0:
                        continue
                    areas = [((b[2]-b[0])*(b[3]-b[1])).item() for b in res.boxes.xyxy]
                    mi    = int(np.argmax(areas))
                    kps   = res.keypoints.data[mi].cpu().numpy()
                    kps[:, 0] += x1
                    kps[:, 1] += y1
                    judocas[idx_j] = kps
            except Exception as e:
                logs.append(f"Pose frame {fi}: {e}")
        else:
            # Sin RF-DETR: YOLO sobre frame completo, asignar los dos más grandes
            try:
                res = _pose_model(img_rgb, verbose=False)[0]
                if res.keypoints and len(res.keypoints) > 0:
                    areas = [((b[2]-b[0])*(b[3]-b[1])).item() for b in res.boxes.xyxy]
                    order = np.argsort(areas)[::-1]
                    for rank, mi in enumerate(order[:2]):
                        kps = res.keypoints.data[mi].cpu().numpy()
                        judocas[rank] = kps
            except Exception as e:
                logs.append(f"Pose (sin RFDETR) frame {fi}: {e}")

        for j in range(2):
            kp = judocas[j].copy()
            kp[:, 0] /= 224.0
            kp[:, 1] /= 224.0
            kp = np.clip(kp, 0.0, 1.0)
            seq[fi, j] = kp

    logs.append(f"Pose extraída: shape={seq.shape}")
    return seq


def _build_video_tensor(frames_rgb: list[np.ndarray]) -> torch.Tensor:
    """
    [16, H, W, 3] float64 [0,1] → tensor [1, 16, 3, 224, 224] float32
    Sin normalización ImageNet — el notebook no la aplica antes de VideoMAE.
    """
    arr    = np.stack(frames_rgb[:NUM_FRAMES]).astype(np.float32)  # [16, 224, 224, 3]
    tensor = torch.from_numpy(arr).permute(0, 3, 1, 2)            # [16, 3, 224, 224]
    return tensor.unsqueeze(0).to(DEVICE)                          # [1, 16, 3, 224, 224]


# ── Anotación visual del clip ────────────────────────────────────────────────

# Conexiones esqueleto COCO 17 keypoints (0-indexed)
_COCO_SKELETON = [
    (0, 1), (0, 2), (1, 3), (2, 4),
    (5, 7), (7, 9), (6, 8), (8, 10),
    (5, 6), (5, 11), (6, 12), (11, 12),
    (11, 13), (13, 15), (12, 14), (14, 16),
]
# Colores neón por conexión (BGR)
_LIMB_COLORS = [
    (0,255,255),(0,200,255),(0,255,200),(0,180,180),
    (255,100,0),(180,50,0),(0,100,255),(0,50,200),
    (0,255,100),(100,255,0),(80,200,0),(255,0,130),
    (255,0,255),(180,0,200),(130,0,255),(100,0,200),
]
_KP_COLOR  = (0, 255, 200)
_ANN_SIZE  = 480   # tamaño del video anotado de salida


def _interp_kps(pose_seq: np.ndarray, indices: list[int],
                total: int) -> np.ndarray:
    """Interpola [16,2,17,3] a [total,2,17,3] para todos los frames del clip."""
    out  = np.zeros((total, 2, 17, 3), dtype=np.float32)
    samp = np.array(indices[:len(pose_seq)], dtype=float)
    for fi in range(total):
        dists = np.abs(samp - fi)
        order = np.argsort(dists)
        i0    = order[0]
        i1    = order[1] if len(order) > 1 else i0
        f0, f1 = samp[i0], samp[i1]
        if f0 == f1:
            out[fi] = pose_seq[i0]
        else:
            t = np.clip((fi - f0) / (f1 - f0), 0.0, 1.0)
            out[fi] = (1 - t) * pose_seq[i0] + t * pose_seq[i1]
    return out


def _draw_judoka(canvas: np.ndarray, kps: np.ndarray,
                 box_color: tuple, label: str) -> None:
    """Dibuja skeleton neón + bbox + etiqueta de un judoca sobre canvas [ANN_SIZE,ANN_SIZE]."""
    S    = _ANN_SIZE / 224.0
    pts  = []
    glow = np.zeros_like(canvas)
    over = np.zeros_like(canvas)

    for idx, (a, b) in enumerate(_COCO_SKELETON):
        xa, ya, ca = kps[a]
        xb, yb, cb = kps[b]
        if ca < 0.2 or cb < 0.2:
            continue
        pa = (int(xa * 224 * S), int(ya * 224 * S))
        pb = (int(xb * 224 * S), int(yb * 224 * S))
        c  = _LIMB_COLORS[idx % len(_LIMB_COLORS)]
        cv2.line(glow, pa, pb, c, 12)   # capa de glow
        cv2.line(over, pa, pb, c, 2)    # línea brillante delgada

    glow_blur = cv2.GaussianBlur(glow, (21, 21), 0)
    canvas[:] = cv2.addWeighted(canvas, 1.0, glow_blur, 0.65, 0)
    canvas[:] = cv2.add(canvas, over)

    for kp_idx in range(17):
        x, y, c = kps[kp_idx]
        if c < 0.2:
            continue
        px, py = int(x * 224 * S), int(y * 224 * S)
        pts.append((px, py))
        cv2.circle(canvas, (px, py), 5, _KP_COLOR, -1)

    if pts:
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        pad = 18
        x1, y1 = max(0, min(xs)-pad), max(0, min(ys)-pad)
        x2, y2 = min(_ANN_SIZE-1, max(xs)+pad), min(_ANN_SIZE-1, max(ys)+pad)
        cv2.rectangle(canvas, (x1, y1), (x2, y2), box_color, 2)
        tw, th = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.58, 1)[0]
        cv2.rectangle(canvas, (x1, y1-th-8), (x1+tw+8, y1), box_color, -1)
        cv2.putText(canvas, label, (x1+4, y1-3),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.58, (0, 0, 0), 1)


def _annotate_clip(frames_crop: list, indices: list[int],
                   pose_seq: np.ndarray, uke_id: int,
                   clase_str: str, uke_str: str,
                   revision_id: str, logs: list[str]) -> str | None:
    """Genera clip MP4 anotado con skeleton neón + bboxes UKE/TORI coloreados."""
    if not frames_crop:
        return None
    try:
        all_kps   = _interp_kps(pose_seq, indices, len(frames_crop))
        tori_id   = 1 - uke_id
        uke_color  = (0, 90, 255)    # rojo-naranja para UKE (BGR)
        tori_color = (0, 220, 80)    # verde para TORI

        tmp_dir  = Path("tmp")
        tmp_dir.mkdir(exist_ok=True)
        out_path = str(tmp_dir / f"{revision_id}_annotated.mp4")

        ffmpeg = str(FFMPEG_BIN) if FFMPEG_BIN.exists() else "ffmpeg"
        proc = subprocess.Popen([
            ffmpeg, "-y",
            "-f", "rawvideo", "-vcodec", "rawvideo",
            "-s", f"{_ANN_SIZE}x{_ANN_SIZE}",
            "-pix_fmt", "bgr24", "-r", "25",
            "-i", "pipe:0",
            # +faststart: moov al inicio — sin esto mpv (app árbitro) no puede
            # reproducir por HTTP porque /clips no soporta Range requests
            "-vcodec", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
            "-movflags", "+faststart",
            out_path,
        ], stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)

        status = f"VAR-AI-JUDO  {clase_str.upper()}  UKE:{uke_str.upper()}"
        for fi, frame in enumerate(frames_crop):
            canvas = cv2.resize(frame, (_ANN_SIZE, _ANN_SIZE))

            # TORI primero (queda debajo), UKE encima
            _draw_judoka(canvas, all_kps[fi, tori_id], tori_color, "TORI")
            _draw_judoka(canvas, all_kps[fi, uke_id],  uke_color,  "UKE")

            # Barra inferior semi-transparente
            overlay = canvas.copy()
            cv2.rectangle(overlay, (0, _ANN_SIZE-26), (_ANN_SIZE, _ANN_SIZE), (0,0,0), -1)
            canvas[:] = cv2.addWeighted(overlay, 0.55, canvas, 0.45, 0)
            cv2.putText(canvas, status, (8, _ANN_SIZE-7),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.38, (0, 210, 120), 1)

            proc.stdin.write(canvas.tobytes())

        proc.stdin.close()
        proc.wait()
        logs.append(f"Clip anotado generado: {out_path}")
        return out_path
    except Exception as e:
        logs.append(f"Error anotación: {e}")
        return None


# ── Maniquí SMPL-X ────────────────────────────────────────────────────────────

# Mapping COCO keypoint index → SMPL-X joint indices (0-25), igual que notebook
_COCO_A_SMPLX = {
    0: [15], 5: [13], 6: [14], 7: [16], 8: [17], 9: [20], 10: [21],
    11: [0, 1], 12: [0, 2], 13: [4], 14: [5], 15: [7], 16: [8],
}

# Zonas de impacto por clase (prior IJF), igual que notebook
_ZONAS_IPPON  = {0: 1.0, 3: 1.0, 6: 0.95, 9: 0.90, 15: 0.85, 1: 0.70, 2: 0.70}
_ZONAS_WAZARI = {0: 0.8, 3: 0.70}

# Joints suprimidos por clase (brazos/cara no son zona de caída en IJF)
_IJF_SUPRIMIR = {
    0: ([15, 12, 16, 17, 18, 19, 20, 21, 22, 23], 0.15),   # Ippon
    1: ([15, 12, 16, 17, 20, 21], 0.20),                    # Waza-ari
}


def _norm_pct(v: np.ndarray, p: int = 95) -> np.ndarray:
    ph, pl = np.percentile(v, p), np.percentile(v, 5)
    if ph > pl:
        return np.clip((v - pl) / (ph - pl + 1e-6), 0.0, 1.0)
    return np.zeros_like(v)


def _kinematic_prior(yolo_tensor: torch.Tensor, uke_id: int, pred_clase: int) -> np.ndarray:
    """Prior cinemático a partir del desplazamiento vertical de keypoints YOLO."""
    prior = np.zeros(26, dtype=np.float32)
    frames_fin = yolo_tensor[0, 10:16, uke_id, :, :].cpu()  # [6, 17, 3]
    confianzas = frames_fin[:, :, 2]

    impacto = np.zeros(17, dtype=np.float32)
    for kp in range(17):
        idx_f = next((f for f in range(5, -1, -1) if confianzas[f, kp] > 0.3), -1)
        idx_i = next((f for f in range(0, 6)      if confianzas[f, kp] > 0.3), -1)
        if idx_f != -1 and idx_i != -1 and idx_f > idx_i:
            dy = float(frames_fin[idx_f, kp, 1] - frames_fin[idx_i, kp, 1])
            impacto[kp] = max(0.0, dy)

    for ci, si in _COCO_A_SMPLX.items():
        for s in si:
            prior[s] += impacto[ci]

    zonas = _ZONAS_IPPON if pred_clase == 0 else (_ZONAS_WAZARI if pred_clase == 1 else {})
    for pi, intensidad in zonas.items():
        prior[pi] = max(prior[pi], intensidad)

    mx = prior.max()
    return prior / mx if mx > 0 else prior


def _deco_activation(vid_tensor: torch.Tensor) -> np.ndarray:
    """Corre DECO sobre los últimos 4 frames de vid_tensor ponderados → [26] activaciones.
    Usa vid_tensor[0][fi] igual que el notebook (frames ya en [0,1], luego normaliza ImageNet)."""
    # Último frame no vacío — idéntico al notebook
    frame_util = NUM_FRAMES - 1
    for f in range(NUM_FRAMES - 1, -1, -1):
        if vid_tensor[0, f].mean().item() > 0.01:
            frame_util = f
            break

    anclas = [max(0, frame_util - 3), max(0, frame_util - 2),
              max(0, frame_util - 1), frame_util]
    pesos  = [0.4, 0.6, 0.8, 1.0]
    act    = np.zeros(26, dtype=np.float32)
    mean   = np.array([0.485, 0.456, 0.406], dtype=np.float32).reshape(3, 1, 1)
    std    = np.array([0.229, 0.224, 0.225], dtype=np.float32).reshape(3, 1, 1)

    for fi, pw in zip(anclas, pesos):
        fn = vid_tensor[0, fi].cpu().numpy()          # [3, 224, 224] float32 [0,1]
        t  = torch.from_numpy((fn - mean) / std).unsqueeze(0).to(DEVICE)
        with torch.no_grad():
            out = _deco(t)
            # contact_body_parts: [1, H/2, W/2, 26] → promedio espacial → [26]
            a = out["contact_body_parts"][0].mean(dim=(0, 1)).cpu().numpy()
        act += a * pw / sum(pesos)

    return act


def _videomae_mask(vid_tensor: torch.Tensor) -> np.ndarray:
    """Máscara de contexto VideoMAE sobre las 26 partes SMPL-X — igual que notebook.
    Construye W [768,26] proyectando features de atención a partes del cuerpo."""
    NUM_PARTES = 26
    filas = []
    for i in range(17):
        bloque = 768 // 17
        n      = bloque + (1 if i < 768 - bloque * 17 else 0)
        coco_s = torch.zeros(NUM_PARTES)
        for si in _COCO_A_SMPLX.get(i, []):
            coco_s[si] = 1.0
        filas.append(coco_s.unsqueeze(0).repeat(n, 1))
    W = torch.cat(filas, dim=0).to(DEVICE)                              # [768, 26]
    W = W / W.norm(dim=0, keepdim=True).clamp(min=1e-6)

    with torch.no_grad():
        raw_feat = _videomae(pixel_values=vid_tensor).last_hidden_state  # [1, T', 768]
        attn_w   = _hydra.visual_attention(raw_feat)                     # [1, T', 1]
        k        = max(16, int(raw_feat.shape[1] * 0.15))
        topk_idx = torch.topk(attn_w[0, :, 0], k).indices
        ctx      = raw_feat[0, topk_idx].mean(0, keepdim=True)           # [1, 768]
        mascara  = torch.sigmoid(ctx @ W).squeeze(0).cpu().numpy()       # [26]

    return mascara


def _render_smplx(act_display: np.ndarray) -> str:
    """Renderiza el SMPL-X T-pose con vértices coloreados por contacto → PNG base64."""
    cmap   = plt.get_cmap("magma")
    colors = np.zeros((len(_smplx_verts), 4), dtype=np.float32)
    top5   = np.argsort(act_display)[-7:]

    max_act = act_display[top5[0]] if act_display.max() > 0 else 1.0
    for i in range(len(_smplx_verts)):
        pid = int(_smplx_mapeo[i])
        if act_display[pid] > 0 and pid in top5:
            score = 0.3 + 0.7 * (act_display[pid] / max_act)
            colors[i] = cmap(score)
        else:
            colors[i] = (0.10, 0.10, 0.12, 0.85)

    v = _smplx_verts
    fig = plt.figure(figsize=(3, 6), facecolor="#0a0a0a")
    ax  = fig.add_subplot(111, projection="3d")
    ax.set_facecolor("#0a0a0a")

    # Scatter: x=lateral, y=profundidad, z=altura (vista frontal con azim=90)
    ax.scatter(v[:, 0], v[:, 2], v[:, 1], c=colors, s=1.8, alpha=0.9, linewidths=0)

    cx, cz = v[:, 0].mean(), v[:, 2].mean()
    h_rng  = (v[:, 1].max() - v[:, 1].min()) * 0.55
    ax.set_xlim(cx - h_rng * 0.45, cx + h_rng * 0.45)
    ax.set_ylim(cz - h_rng * 0.25, cz + h_rng * 0.25)
    ax.set_zlim(v[:, 1].min() - 0.02, v[:, 1].max() + 0.02)
    ax.set_box_aspect([0.9, 0.3, 2.1])
    ax.view_init(elev=5, azim=90)
    ax.axis("off")
    fig.patch.set_facecolor("#0a0a0a")

    buf = io.BytesIO()
    plt.savefig(buf, format="png", dpi=110, bbox_inches="tight",
                facecolor="#0a0a0a", pad_inches=0.05)
    plt.close(fig)
    buf.seek(0)
    return "data:image/png;base64," + base64.b64encode(buf.read()).decode()


def _render_maniqui(vid_tensor: torch.Tensor, yolo_tensor: torch.Tensor,
                    pred_clase: int, uke_id: int, logs: list[str]) -> str | None:
    """Orquesta DECO + VideoMAE mask + prior cinemático + filtro IJF + render SMPL-X.
    Pipeline idéntico al notebook Inferencias (1).ipynb."""
    if _deco is None or _smplx_verts is None:
        logs.append("DECO no disponible — sin maniquí")
        return None
    try:
        act_deco  = _deco_activation(vid_tensor)
        mascara   = _videomae_mask(vid_tensor)
        act_ctx   = act_deco * mascara               # igual que notebook: act_deco * mascara

        prior     = _kinematic_prior(yolo_tensor, uke_id, pred_clase)

        conf_uke  = float(yolo_tensor[0, -1, uke_id, :, 2].mean().cpu())
        w_prior   = float(np.clip(conf_uke * 0.35, 0.10, 0.30))
        w_deco    = 1.0 - w_prior

        act_final = w_deco * _norm_pct(act_ctx) + w_prior * _norm_pct(prior)

        # Filtro IJF: suprimir zonas no relevantes según clase
        act_display = act_final.copy()
        if pred_clase == 2:
            act_display[:] = 0.0
        elif pred_clase in _IJF_SUPRIMIR:
            joints, factor = _IJF_SUPRIMIR[pred_clase]
            for j in joints:
                act_display[j] *= factor
            if pred_clase == 1:
                act_display[9] *= 0.60

        # Waza-ari: SOLO el costado dominante (cadera + rodilla + tobillo).
        # Se pone todo a cero y se reescribe solo el costado ganador.
        # Cabeza (15), columna (3,6,9), vientre (0) y el lado contrario → 0.
        if pred_clase == 1:
            # Joints por costado (cadera, rodilla, tobillo, pie, hombro)
            _L = {1, 4, 7, 10, 16}   # izquierda
            _R = {2, 5, 8, 11, 17}   # derecha
            score_l = sum(act_display[j] for j in _L if j < len(act_display))
            score_r = sum(act_display[j] for j in _R if j < len(act_display))
            lado_ganador = _L if score_l >= score_r else _R
            lado = "izquierdo" if score_l >= score_r else "derecho"
            # Reset total — solo se activan los joints del costado ganador
            nuevo = np.zeros(len(act_display), dtype=np.float32)
            for j in lado_ganador:
                if j < len(act_display):
                    nuevo[j] = act_display[j] if act_display[j] > 0 else 0.6
            act_display = nuevo
            logs.append(f"Waza-ari costado {lado} (L={score_l:.2f} R={score_r:.2f})")

        # Cabeza (15) y cuello (12) nunca se pintan — caídas al tatami solo
        act_display[12] = 0.0
        act_display[15] = 0.0

        logs.append(f"DECO: top_part={int(np.argmax(act_display))}, max={act_display.max():.2f}")
        png = _render_smplx(act_display)
        logs.append("Maniquí renderizado")
        return png
    except Exception as e:
        logs.append(f"Error maniquí: {e}")
        return None


# ── Resultado ─────────────────────────────────────────────────────────────────

@dataclass
class PipelineResult:
    clase:               str
    confianza:           float
    uke:                 str
    logs:                list[str] = field(default_factory=list)
    maniqui_png:         str | None = None
    annotated_clip_path: str | None = None


# ── Pipeline principal ─────────────────────────────────────────────────────────

def run_pipeline(clip_path: str, revision_id: str = "?") -> PipelineResult:
    logs: list[str] = []

    def log(msg: str):
        logger.info("[%s] %s", revision_id, msg)
        logs.append(msg)

    log(f"Iniciando pipeline — {clip_path}")

    try:
        _load_models()
    except Exception as e:
        log(f"ERROR cargando modelos: {e}")
        return PipelineResult("Sin_Puntuacion", 0.0, "desconocido", logs)

    # 1. Leer frames
    log("Paso 1: Leyendo frames con ffmpeg...")
    try:
        frames_raw, fw, fh = _read_frames_ffmpeg(clip_path)
    except Exception as e:
        log(f"ERROR leyendo video: {e}")
        return PipelineResult("Sin_Puntuacion", 0.0, "desconocido", logs)
    log(f"Frames leídos: {len(frames_raw)} ({fw}×{fh})")

    # 2. RF-DETR crop → 224×224
    log("Paso 2: RF-DETR crop...")
    frames_crop = _rfdetr_crop(frames_raw, fw, fh, logs)

    # 3. Muestreo 16 frames
    log("Paso 3: Muestreando 16 frames...")
    total = len(frames_crop)
    corte = int(total * 0.6)
    idx_ini = np.linspace(0, corte,       5,  dtype=int)
    idx_fin = np.linspace(corte, total-1, 11, dtype=int)
    indices = sorted(set(np.concatenate([idx_ini, idx_fin]).tolist()))[:NUM_FRAMES]
    frames_rgb = []
    for idx in indices:
        frames_rgb.append(cv2.cvtColor(frames_crop[idx], cv2.COLOR_BGR2RGB) / 255.0)
    while len(frames_rgb) < NUM_FRAMES:
        frames_rgb.append(np.zeros((224, 224, 3)))

    # 4. YOLO pose
    log("Paso 4: Extrayendo keypoints YOLO...")
    pose_seq = _extract_pose(frames_crop, indices, logs)  # [16, 2, 17, 3]

    # 5. Tensores
    vid_tensor  = _build_video_tensor(frames_rgb)                            # [1,16,3,224,224]
    yolo_tensor = torch.from_numpy(pose_seq).unsqueeze(0).to(DEVICE)        # [1,16,2,17,3]

    # 6. Inferencia Hydra (VideoMAE dentro del forward)
    log("Paso 5: Inferencia Hydra...")
    with torch.no_grad():
        logits_accion, logits_uke = _hydra(vid_tensor, yolo_tensor)
        probs  = torch.softmax(logits_accion, dim=1)[0]
        pred   = int(torch.argmax(probs).item())
        conf   = float(probs[pred].item())
        uke_id = int(torch.argmax(logits_uke, dim=1)[0].item())

    clase_str = CLASES[pred]
    uke_str   = UKES[uke_id]
    log(f"Resultado: {clase_str} ({conf*100:.1f}%) — uke={uke_str}")

    # 6. Maniquí SMPL-X coloreado por contacto (DECO + VideoMAE mask + prior cinemático)
    log("Paso 6: Renderizando maniquí SMPL-X...")
    maniqui_png = _render_maniqui(vid_tensor, yolo_tensor, pred, uke_id, logs)

    # 7. Clip anotado con skeleton neón + bboxes UKE/TORI
    log("Paso 7: Generando clip anotado...")
    ann_path = _annotate_clip(
        frames_crop, indices, pose_seq, uke_id,
        clase_str, uke_str, revision_id, logs,
    )

    return PipelineResult(clase_str, conf, uke_str, logs,
                          maniqui_png=maniqui_png,
                          annotated_clip_path=ann_path)
