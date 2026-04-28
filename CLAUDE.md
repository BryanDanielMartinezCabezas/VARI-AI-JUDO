# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

VAR-IA-JUDO is an intelligent video assistant referee system for competitive judo. **Phase I** (this repo) trained the AI model ("Hydra"). **Phase II** builds the tournament software that consumes the trained model as an internal service — a Flutter Desktop app (Operator), a Flutter Mobile app (Referees), and a FastAPI backend with GPU inference.

Full user stories, use cases, and acceptance criteria: [Contexto/HU.md](Contexto/HU.md)
EAS document: [Contexto/DOCS/VAR-IA-JUDO_EAS_v1.1.docx](Contexto/DOCS/VAR-IA-JUDO_EAS_v1.1.docx)

This repo contains **Phase I artifacts only** — the workflow is Jupyter-notebook-driven with pre-trained model weights stored locally.

## Core Dependencies

There is no `requirements.txt` or `setup.py`. Install manually:

```bash
pip install torch torchvision
pip install numpy
pip install torchgeometry        # for rotation math in VPoser
pip install jupyter ipython      # for notebook workflow
```

## Running the Project

The main workflows are notebook-driven:

- **Training/Validation:** Open and run `Cuadernillos Base/Ensamble_VAR_IA_JUDO_Mod_Final.ipynb`
- **Inference:** Open and run `Cuadernillos Base/Inferencias.ipynb`

```bash
jupyter notebook
```

## Architecture

### High-Level Data Flow

```
Judo Match Video
    → Frame Extraction (16-frame tubes)
    → [RF-DETR Nano]   Detect judokas + identify uke (azul/blanco)
    → [YOLOv8m-Pose]   Extract 17-keypoint pose per judoka per frame → JSON
    → [JudoEnsembleModel]
          ├── VideoMAE branch: video pixels → temporal features (768-dim)
          ├── GRU branch: pose keypoints + cinematic deltas → biometric features
          └── Cross-Attention fusion → decoder head
    → Outputs: logits_accion (Ippon / Waza-ari / No-score), logits_uke (who fell)
```

### `JudoEnsembleModel` (`Cuadernillos Base/Ensamble_VAR_IA_JUDO_Mod_Final (1).ipynb`)

The main trained model — `class JudoEnsembleModel(nn.Module)`:

```
Inputs:
  video_pixels   [B, 16, 3, H, W]   — 16-frame clip
  biometry_data  [B, seq, 2, 17, 3] — YOLO keypoints (x, y, conf) for 2 judokas

A. Visual branch
   VideoMAE (MCG-NJU/videomae-base-finetuned-kinetics, frozen)
   → CLS token [B, 768]

B. Biometric branch
   Cinematic delta computation (frame-to-frame keypoint velocity)
   → GRU (biometry_gru) → hidden state [B, hidden_dim]

C. Fusion
   Cross-Attention (query=MAE, key/value=GRU output)
   → fused [B, 256]
   → decoder head  → logits_accion [B, 3]   (Ippon / Waza-ari / Nada)
   → uke_head      → logits_uke    [B, 2]   (azul / blanco)
```

**Loss:** `CrossEntropy(accion) + 0.5 * CrossEntropy(uke)`

### Supporting Models

- **RF-DETR Nano** (`models/rfdetr_checkpoint.pth`, 121 MB) — detects judokas (3 classes), used in preprocessing to build per-clip crops and identify uke
- **YOLOv8m-Pose** (`yolov8m-pose.pt`) — extracts 17 keypoints per judoka per frame, saved as JSON features
- **DECO** (`deco_repo/models/deco.py`, `models/DECO/deco_model.pth` 1.56 GB) — pixel-wise body contact detector (26 SMPL-X parts), used as an auxiliary signal in inference alongside VideoMAE
- **VPoser** (`models/DECO/vposer_v1_0/vposer_smpl.py`) — VAE body pose prior used within the DECO pipeline

### Pre-trained Model Files

| File | Purpose |
|------|---------|
| `models/judo_ensemble_decoder.pth` (20 MB) | Trained `JudoEnsembleModel` weights |
| `models/rfdetr_checkpoint.pth` (121 MB) | RF-DETR Nano judoka detector |
| `models/DECO/deco_model.pth` (1.56 GB) | DECO body contact detector |
| `models/DECO/vposer_v1_0/` | VPoser pose prior (used inside DECO) |

## Phase II Stack (Software)

| Capa | Tecnología |
|------|-----------|
| Backend servidor | FastAPI (Python 3.10+) |
| Motor IA | PyTorch + CUDA 11.8+ (modelo Hydra, sin modificar) |
| Video | ffmpeg — crops, muestreo de frames, buffer DVR circular |
| App Operador | Flutter Desktop (Windows) |
| App Árbitro | Flutter Mobile (Android + iOS) |
| Comunicación RT | WebSocket (veredictos simultáneos a todas las tablets) |
| Configuración | HTTP REST (FastAPI router) |
| Entorno | Conda — `environment.yml` |

El sistema opera **sin internet** — solo red WiFi local del venue.

## Documentation & Design Assets

- [Contexto/HU.md](Contexto/HU.md) — Historias de usuario, casos de uso, hitos y restricciones (generado desde EAS v1.1)
- [Contexto/DOCS/](Contexto/DOCS/) — EAS v1.1 (.docx/.pdf) y presentación Phase II (.pptx)
- [Contexto/Mockup/](Contexto/Mockup/) — Mockups de UI para Operador y Árbitros
- `Referencias/LossesCut/` — LosslessCut para preprocesamiento de video
