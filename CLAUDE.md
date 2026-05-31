# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Descripción General

VAR-IA-JUDO es un sistema de árbitro asistente de video inteligente para judo competitivo. La **Fase I** entrenó el modelo de IA ("Hydra"). La **Fase II** (desarrollo activo) construye el software de torneo: una app de escritorio Electron/React (`operador-app/`) y un backend FastAPI con inferencia GPU (`backend/`).

Historias de usuario y criterios de aceptación completos: [Contexto/HU.md](Contexto/HU.md)

El sistema opera **offline** — solo WiFi local, sin internet en el venue.

---

## Cómo Iniciar el Proyecto

### Backend — primera vez (solo una vez)

```bat
backend\setup_env.bat
```

Crea `.venv` con Python 3.10 + PyTorch CUDA 12.4 + todas las dependencias.

### Backend — arranque diario

**run.bat tiene un bug**: no activa el venv antes de llamar uvicorn. Usar esto en su lugar:

```bat
cd "d:\Antigravity Projects\VAR-AI-JUDO-V2\backend"
.venv\Scripts\activate.bat
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

En PowerShell:

```powershell
cd "d:\Antigravity Projects\VAR-AI-JUDO-V2\backend"
.venv\Scripts\Activate.ps1
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

Cuando aparece `INFO: Uvicorn running on http://0.0.0.0:8000` el servidor está listo.
**Los modelos de IA no cargan al arrancar** — cargan la primera petición (~20–30 s).

### Operador App

En una segunda terminal (el backend debe estar corriendo primero):

```bat
cd operador-app
run-dev.bat        ← hace npm install + npm run dev automáticamente
```

### Notebooks Fase I

```bash
jupyter notebook
# Entrenamiento: "Cuadernillos Base/Ensamble_VAR_IA_JUDO_Mod_Final.ipynb"
# Inferencia:    "Cuadernillos Base/Inferencias.ipynb"
```

---

## Arquitectura del Software

### Vista general — dos procesos independientes

```
┌─────────────────────────────────────┐   HTTP POST /inferencia
│        OPERADOR APP                 │ ──────────────────────► ┌──────────────────┐
│      (Electron + React)             │                         │    BACKEND       │
│                                     │ ◄────────────────────── │    (FastAPI)     │
└─────────────────────────────────────┘  JSON {clase,conf,uke}  └──────────────────┘
```

Son dos programas independientes en la misma máquina. Se comunican por HTTP local (`localhost:8000`). Sin internet, sin nube.

---

### Operador App — 3 capas de Electron

```
┌──────────────────────────────────────────────────────────────┐
│  RENDERER PROCESS  (React / TypeScript)                      │
│  App.tsx — máquina de estados, toda la UI                    │
│  No tiene acceso al disco ni a la red directamente           │
├──────────────────────────────────────────────────────────────┤
│  PRELOAD  (puente de seguridad)                              │
│  preload/index.ts — expone solo 3 funciones via contextBridge│
│    window.api.openVideo()                                    │
│    window.api.cutClip()                                      │
│    window.api.runInference()                                 │
├──────────────────────────────────────────────────────────────┤
│  MAIN PROCESS  (Node.js)                                     │
│  main/index.ts — acceso real al sistema operativo:           │
│    dialog.showOpenDialog()   → selector de archivos nativo   │
│    spawn(ffmpeg)             → corta el clip sin re-encode   │
│    fetch(localhost:8000)     → envía clip al backend de IA   │
└──────────────────────────────────────────────────────────────┘
```

El renderer **nunca** habla directamente con el sistema. Todo pasa por preload → main. Requisito de seguridad de Electron.

### Canales IPC

| Canal | Acción en main/index.ts |
|---|---|
| `dialog:openVideo` | `dialog.showOpenDialog()` → devuelve path del archivo |
| `ffmpeg:cutClip` | `spawn(ffmpeg, ['-ss', start, '-i', file, '-c', 'copy', ...])` |
| `inferencia:run` | `readFileSync` → `FormData` → `fetch POST /inferencia` |

### Máquina de estados (App.tsx)

```
idle ──► loaded ──► marked ──► cutting ──► looping ──► reviewing ──► result
                                                            ▲              │
                                                            └──── volver ──┘
```

| Estado | Qué está pasando |
|---|---|
| `idle` | Sin video cargado |
| `loaded` | Video reproduciendo, sin marcas I/O |
| `marked` | Ambas marcas I y O puestas; botón "recortar" habilitado |
| `cutting` | ffmpeg corriendo en background |
| `looping` | Clip recortado en bucle; botón "REVISIÓN" visible |
| `reviewing` | Esperando respuesta del backend (spinner) |
| `result` | Tarjeta de veredicto: clase + confianza + uke |

### Los dos botones clave

**Botón "recortar"** (`App.tsx:L239`, tecla `R`):
```
handleRecortar → window.api.cutClip() → IPC 'ffmpeg:cutClip'
→ main/index.ts: spawn(ffmpeg) → .mp4 en carpeta temp del sistema
```
No toca el backend. Solo ffmpeg local.

**Botón "REVISIÓN"** (`App.tsx:L345`, aparece solo en estado `looping`):
```
handleRevision → window.api.runInference() → IPC 'inferencia:run'
→ main/index.ts: readFileSync → FormData → fetch POST localhost:8000/inferencia
→ pipeline.py: run_pipeline() → { clase, confianza, uke }
→ setResultado() → tarjeta de resultado
```

### Atajos de teclado

`I` marcar entrada · `O` marcar salida · `Space` play/pause · `,`/`.` seek ±5s · `R` recortar · `P` sincronizar a posición en vivo

---

### Backend — Pipeline en cadena

```
FastAPI (main.py) recibe POST /inferencia
    └─► run_in_executor (hilo separado, no bloquea el servidor)
            └─► pipeline.py — run_pipeline()
                    │
                    ├─ Paso 1: ffmpeg subprocess → frames BGR (numpy arrays)
                    │
                    ├─ Paso 2: RF-DETR Nano
                    │           muestrea cada 10% de frames
                    │           calcula union bbox + 40px padding
                    │           recorta y redimensiona todo a 224×224
                    │
                    ├─ Paso 3: muestreo asimétrico
                    │           5 frames del primer 60%  (inicio de acción)
                    │           11 frames del último 40% (momento de caída)
                    │           → 16 frames normalizados [0,1]
                    │
                    ├─ Paso 4: YOLOv8m-Pose
                    │           17 keypoints por judoka por frame
                    │           coordenadas ÷ 224 → normalizadas [0,1]
                    │           → tensor [16, 2, 17, 3]
                    │
                    └─ Paso 5: JudoEnsembleModel (Hydra)
                                → logits_accion [3] → Ippon / Waza-ari / Sin Puntuación
                                → logits_uke    [2] → azul / blanco
```

### Endpoints del Backend

| Endpoint | Método | Propósito |
|---|---|---|
| `/health` | GET | `{"status": "ok", "version": "0.1.0"}` |
| `/inferencia` | POST | `multipart/form-data`: `clip` + `tatami` → veredicto JSON |
| `/ws/arbitro/{nombre}` | WebSocket | Transmite veredictos a tablets de árbitros (Sprint 2) |

**Respuesta de `/inferencia`:**
```json
{
  "id": "<uuid 8 chars>",
  "tatami": "TATAMI_1",
  "clase": "Ippon" | "Waza-ari" | "Sin Puntuacion",
  "confianza": 0.0–1.0,
  "uke": "azul" | "blanco" | "desconocido",
  "logs": ["paso 1...", "paso 2...", "..."]
}
```

---

## Dónde y Cómo se Carga la IA

**Un solo archivo:** `backend/pipeline.py`. Toda la IA vive ahí.

### Variables globales (`pipeline.py:L111`)

```python
_videomae:   VideoMAEModel | None = None
_hydra:      JudoEnsembleModel | None = None
_rfdetr     = None
_pose_model = None
```

Los cuatro modelos empiezan en `None`. La carga es **lazy** — ocurre la primera petición, no al arrancar el servidor.

### Función `_load_models()` (`pipeline.py:L117`)

| Modelo | Cómo se carga |
|---|---|
| **VideoMAE** | `VideoMAEModel.from_pretrained("MCG-NJU/videomae-base-finetuned-kinetics")` — HuggingFace (caché local tras primera descarga) |
| **Hydra** | `torch.load(models/judo_ensemble_decoder.pth)` + `load_state_dict(strict=True)` |
| **RF-DETR Nano** | `RFDETRNano(pretrain_weights="models/rfdetr_checkpoint.pth")` |
| **YOLOv8m-Pose** | `YOLO("yolov8m-pose.pt")` — busca el `.pt` en el CWD (debe lanzarse desde `backend/`) |

RF-DETR y YOLO son **opcionales con fallback graceful** — si fallan, el pipeline sigue (resize directo / keypoints en cero). VideoMAE y Hydra son estrictamente necesarios.

---

## Origen de los Tensores de Entrada al Modelo

### `video_pixels [B, 16, 3, 224, 224]`

```
_read_frames_ffmpeg()     → lista de frames BGR crudos (numpy)
        ↓
_rfdetr_crop()            → recorta y redimensiona cada frame a 224×224
        ↓
loop BGR→RGB / ÷255       → lista de 16 arrays [224, 224, 3] en [0,1]
        ↓
_build_video_tensor()
  np.stack(frames_rgb)    → [16, 224, 224,  3]
  .permute(0, 3, 1, 2)   → [16,   3, 224, 224]  ← canales primero (conv. PyTorch)
  .unsqueeze(0)           → [ 1,  16,   3, 224, 224]  ← dimensión batch
```

### `biometry_data [B, 16, 2, 17, 3]`

```
_extract_pose()
  np.zeros((16, 2, 17, 3))     → empieza en cero
  para cada uno de los 16 frames:
    RF-DETR detecta los dos judokas
    YOLO extrae 17 keypoints de cada judoka
    kp[:, 0] /= 224             → x normalizado [0,1]
    kp[:, 1] /= 224             → y normalizado [0,1]
    kp[:, 2]                    → confianza YOLO [0,1]
  retorna shape [16, 2, 17, 3]
        ↓
torch.from_numpy(pose_seq).unsqueeze(0)  → [1, 16, 2, 17, 3]
```

**`B=1`** siempre — se procesa un clip a la vez.

---

## Arquitectura del Modelo Hydra (`JudoEnsembleModel`)

```
Entradas:
  video_pixels   [B, 16,  3, 224, 224]  — frames RGB normalizados
  biometry_data  [B, 16,  2,  17,   3]  — keypoints YOLO (x, y, conf)

Rama A — Visual:
  VideoMAE (congelado, frozen)
    → last_hidden_state [B, T', 768]
  visual_attention (Linear + Softmax)
    → attention pooling → video_features [B, 768]

Rama B — Biométrica:
  biometry_data.view(b, f, -1)          → [B, 16, 102]   ← aplanado
  delta = bio_seq[:,-1,:] - bio_seq[:,0,:]  → [B, 102]   ← desplazamiento total
  frame_projector (Linear→ReLU)         → [B, 16, 256]
  biometry_gru (GRU 1 capa)             → [B, 16, 256]
  biometry_out (Linear→ReLU)            → bio_seq_out [B, 16, 768]

Fusión — Cross-Attention:
  query  = video_features   [B, 1, 768]   ← "¿qué quiero saber?"
  key/value = bio_seq_out   [B, 16, 768]  ← "¿qué sé del movimiento?"
  MultiheadAttention (8 heads) → attended [B, 768]

Concatenación:
  torch.cat([video_features, attended, delta_features])  → [B, 1792]
  fusion_layer (Linear)                                  → fused [B, 768]

Cabezas de salida:
  decoder  → logits_accion [B, 3]  →  Ippon / Waza-ari / Sin Puntuación
  uke_head → logits_uke    [B, 2]  →  azul / blanco
```

**Loss de entrenamiento:** `CrossEntropy(accion) + 0.5 × CrossEntropy(uke)`

### Modelos de soporte

| Modelo | Archivo | Tamaño | Rol |
|---|---|---|---|
| RF-DETR Nano | `models/rfdetr_checkpoint.pth` | 121 MB | Detección de judokas + identificación de uke |
| YOLOv8m-Pose | `backend/yolov8m-pose.pt` | — | 17 keypoints por judoka |
| Hydra (Ensemble) | `models/judo_ensemble_decoder.pth` | 20 MB | Clasificación final |
| DECO | `models/DECO/deco_model.pth` | 1.56 GB | Contacto corporal pixel-wise (señal auxiliar, Fase I) |
| VPoser | `models/DECO/vposer_v1_0/` | — | Prior de pose VAE, usado dentro de DECO |

---

## Explicaciones Rápidas para la Defensa

### Variables y constantes clave

**`DEVICE`** (`pipeline.py:L44`) — string `"cuda"` o `"cpu"`. Todos los tensores y modelos se mueven a ese dispositivo. Se detecta automáticamente al arrancar.

**`CLASES = ["Ippon", "Waza_ari", "Sin_Puntuacion"]`** — el índice que devuelve `argmax` mapea directamente a esta lista.

**`NUM_FRAMES = 16`** — VideoMAE fue pre-entrenado esperando exactamente 16 frames. Este número no es negociable.

**`PADDING = 40`** — píxeles de margen alrededor de la union bbox de judokas. Evita cortar extremidades en el borde.

**`seq = np.zeros((T, 2, 17, 3))`** — el tensor de poses empieza en cero. Si YOLO no detecta un judoca en un frame, ese frame queda con ceros (no lanza error).

**`dead = []` en `broadcast()`** (`main.py:L36`) — lista de conexiones WebSocket caídas. No se eliminan dentro del `for` porque modificar una lista mientras se itera causa comportamiento indefinido en Python.

### Funciones clave

**`_load_models()`** — carga los 4 modelos una sola vez (lazy). El `if _hydra is not None: return` garantiza que no se recarguen en cada petición. Usa `global` porque Python necesita esa palabra para *modificar* variables definidas fuera de la función.

**`_rfdetr_crop()`** — calcula la union bounding box de todos los judokas detectados en el ~10% de frames muestreados, le agrega `PADDING`, y recorta *todos* los frames a esa región. Si RF-DETR no está disponible hace resize directo.

**`_sample_16()`** — muestreo asimétrico: 5 frames del 60% inicial + 11 del 40% final. El final tiene más frames porque la caída (momento decisivo) ocurre ahí. Esta estrategia replica exactamente el notebook de entrenamiento — si se cambia, los pesos dejan de funcionar correctamente.

**`_build_video_tensor()`** — `.permute(0, 3, 1, 2)` reordena ejes de `[frames, H, W, C]` (NumPy) a `[frames, C, H, W]` (PyTorch). `.unsqueeze(0)` agrega la dimensión de batch.

**`run_in_executor()`** (`main.py:L83`) — el pipeline de IA es bloqueante (segundos de cómputo). `run_in_executor` lo ejecuta en un hilo separado para que FastAPI no se congele y pueda seguir respondiendo otras peticiones.

**`.eval()`** — pone el modelo en modo evaluación: desactiva Dropout y estabiliza BatchNorm. Necesario para predicciones deterministas.

**`.to(DEVICE)`** — mueve los pesos del modelo a GPU o CPU. Sin esto, los datos y el modelo estarían en dispositivos distintos y PyTorch lanzaría error.

**`load_state_dict(strict=True)`** — copia los pesos entrenados al modelo vacío. `strict=True` valida que el checkpoint tenga exactamente las mismas capas que la arquitectura definida en el código.

**`torch.no_grad()`** dentro del forward de Hydra — VideoMAE está congelado. `no_grad` evita que PyTorch calcule gradientes para VideoMAE, ahorrando memoria incluso durante el entrenamiento de Hydra.

**`delta = bio_seq[:, -1, :] - bio_seq[:, 0, :]`** — diferencia entre el último y el primer frame para todos los keypoints. Captura el desplazamiento total de cada articulación — velocidad y dirección global del movimiento independiente de la posición inicial.

**Cross-Attention con query=visual, key/value=biométrico** — el video hace la pregunta ("¿qué pasó?"), la pose biométrica es el conocimiento consultado ("¿cómo se movieron los cuerpos?"). El mecanismo aprende qué partes del movimiento son más relevantes para cada tipo de acción visual.

**`torch.cat([video_features, attended, delta_features])`** — 768 + 768 + 256 = 1792. Es la representación completa del evento: lo que se vio, cómo el movimiento explica lo visual, y cuánto se desplazaron las articulaciones.

### Preguntas frecuentes del jurado

**"¿Por qué no usar solo VideoMAE?"**
El video captura apariencia pero no estructura. Dos acciones pueden verse similares pero diferir biomecánicamente. La rama biométrica con keypoints de YOLO aporta información estructural del cuerpo que el video no codifica explícitamente. La Cross-Attention permite que se complementen.

**"¿Por qué ffmpeg en vez de OpenCV para leer frames?"**
ffmpeg soporta más códecs y es más rápido y robusto para clips de video arbitrarios de distintas cámaras. OpenCV tiene limitaciones con ciertos formatos H.264/H.265 en Windows.

**"¿Por qué el muestreo es 5+11 y no uniforme?"**
En judo la acción decisiva (la caída) ocurre al final del clip. Dar más frames al final le da al modelo más contexto del momento crítico. Replicar el muestreo del entrenamiento es obligatorio para que los pesos sean válidos.

**"¿Qué pasa si RF-DETR no detecta judokas?"**
El pipeline tiene fallback graceful: usa el frame completo sin crop. Los keypoints quedan en cero. Hydra aún produce una predicción, aunque con menos información.

**"¿Por qué `strict=True` en `load_state_dict`?"**
Es una validación de integridad: si el checkpoint y la arquitectura del código no coinciden exactamente (capas añadidas, renombradas), lanza error en vez de cargar silenciosamente con pesos incorrectos.

---

## Documentación y Assets de Diseño

- [Contexto/HU.md](Contexto/HU.md) — Historias de usuario, casos de uso, milestones, restricciones (EAS v1.1)
- [Contexto/DOCS/](Contexto/DOCS/) — EAS v1.1 (.docx/.pdf) + presentación Fase II (.pptx)
- [Contexto/Mockup/](Contexto/Mockup/) — Mockups UI para app Operador y app Árbitros
