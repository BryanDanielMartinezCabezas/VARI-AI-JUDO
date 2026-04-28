# Historias de Usuario — VAR-IA-JUDO Fase II

Fuente: `EAS v1.1 — Abril 2026` (Universidad Mayor Real y Pontificia de San Francisco Xavier de Chuquisaca)

---

## Actores

| Actor | Interfaz | Rol |
|-------|----------|-----|
| **Operador Técnico** | Flutter Desktop (Windows) | Configura cámaras, elige modo, marca I/O, envía a revisión, proyecta veredicto |
| **Árbitro** | Flutter Mobile (Android/iOS) | Se conecta al tatami por WiFi, solicita revisión, recibe veredicto, vota |
| **Público** | Pantalla grande del venue | Solo visualiza el veredicto proyectado |

---

## Modos de Operación

### Modo Debug (Primera entrega — objetivo inmediato)
El operador carga un video pregrabado que se reproduce como stream simulado. Panel de logs en tiempo real: frames procesados, confianza por clase, tiempo de inferencia.

### Modo Vivo (Segunda entrega)
Cámaras físicas con buffer circular DVR. Sin interrumpir el stream al marcar I/O o enviar revisión.

**Atajos de teclado (ambos modos):**
| Tecla | Acción |
|-------|--------|
| `I` | Marcar entrada del segmento |
| `O` | Marcar salida del segmento |
| `,` / `.` | Retroceder / avanzar en buffer DVR |
| `Q` | Salir de la cámara activa |
| `1`–`6` | Seleccionar cámara por número lógico |

---

## Historias de Usuario

| HU | Enunciado | UC | Criterio de Aceptación |
|----|-----------|-----|------------------------|
| **HU-01** | Cargar video pregrabado o conectar cámara en tiempo real | UC-04, 05 | Stream visible en pantalla en < 5 s tras cargar archivo o detectar cámara |
| **HU-02** | Marcar I/O sin interrumpir el stream | UC-06, 07 | Timestamps registrados; stream continúa sin corte |
| **HU-03** | REVISIÓN envía el clip al pipeline mientras el stream sigue | UC-09, 10 | Clip encolado en backend; veredicto en tablets en < 30 s |
| **HU-04** | Retroceder el stream como DVR | UC-08 | Navegación de al menos 5 min atrás con `,` y `.` |
| **HU-05** | Veredicto disponible en menos de 30 s | UC-10 | 10 pruebas consecutivas en RTX 4050, ninguna supera 30 s extremo-a-extremo |
| **HU-06** | Árbitro recibe clase, confianza e identificación del Uke | UC-11, 15 | Pantalla muestra etiqueta de clase, % de confianza y posición del Uke |
| **HU-07** | Árbitro ve maniquí SMPL-X con zonas de impacto | UC-12 | Ippon: columna completa. Waza-ari: cadera/espina baja. Sin Puntuación: en blanco |
| **HU-08** | Video de torneo pregrabado se reproduce como stream simulado | UC-04 | Video reproducido a velocidad real con atajos I/O funcionales |
| **HU-09** | Mismos controles I/O/REVISIÓN en Debug y Vivo | UC-06, 07, 09 | Sin diferencia funcional observable entre modos para el operador |
| **HU-10** | Logs del pipeline visibles en Modo Debug | UC-10 | Panel muestra frames, confianza por clase y tiempo de inferencia en tiempo real |
| **HU-11** | Proyectar veredicto en pantalla grande | UC-19 | Pantalla externa muestra veredicto confirmado sin datos de depuración |
| **HU-12** | Asignar nombre de red del tatami | UC-03 | Nombre visible en lista de tablets dentro del rango WiFi |
| **HU-13** | Árbitro ve lista de tatamis disponibles al abrir la app | UC-13 | App lista tatamis activos automáticamente sin configuración manual |
| **HU-14** | Árbitro solicita revisión con descripción breve | UC-14 | Operador recibe notificación con nombre de árbitro y hora exacta |
| **HU-15** | Árbitro acepta, rechaza o pide otra vista | UC-16, 17 | Los tres botones disponibles tras veredicto; cada acción se propaga a los demás árbitros |
| **HU-16** | Veredicto confirmado por mayoría de árbitros | UC-18 | Al superar mayoría simple, veredicto marcado como confirmado y notificado a todos |

---

## Catálogo de Casos de Uso

### Paquete: Configuración
| UC | Nombre | Actor |
|----|--------|-------|
| UC-01 | Seleccionar modo (Debug / Vivo) | Operador |
| UC-02 | Asignar cámaras a números lógicos (Cam 1–6) | Operador |
| UC-03 | Asignar nombre de red del tatami | Operador |
| UC-04 | Cargar video pregrabado | Operador |
| UC-05 | Visualizar stream en tiempo real | Operador |

### Paquete: Control del Stream
| UC | Nombre | Actor |
|----|--------|-------|
| UC-06 | Marcar punto de entrada (I) | Operador |
| UC-07 | Marcar punto de salida (O) | Operador |
| UC-08 | Retroceder/avanzar buffer DVR | Operador |
| UC-09 | Enviar clip a revisión IA | Operador |

### Paquete: Árbitro Mobile
| UC | Nombre | Actor |
|----|--------|-------|
| UC-13 | Seleccionar red de tatami | Árbitro |
| UC-14 | Solicitar revisión con descripción | Árbitro |
| UC-15 | Ver resultado en tablet | Árbitro |
| UC-16 | Aceptar / Rechazar veredicto | Árbitro |
| UC-17 | Solicitar otra vista de cámara | Árbitro |
| UC-18 | Confirmar veredicto por mayoría | Árbitro |

### Paquete: Revisión IA
| UC | Nombre | Actor |
|----|--------|-------|
| UC-10 | Procesar clip con pipeline IA (máx. 30 s) | Sistema |
| UC-11 | Ver veredicto (clase + confianza) | Árbitro / Operador |
| UC-12 | Ver maniquí SMPL-X (colormap magma) | Árbitro / Operador |

### Paquete: Transmisión
| UC | Nombre | Actor |
|----|--------|-------|
| UC-19 | Ver veredicto en pantalla grande | Público / Operador |

---

## Hitos

| Hito | Entregable | Fecha |
|------|-----------|-------|
| H-01 | Backend base — FastAPI + endpoint de inferencia (JSON: clase, confianza, Uke) | Abril 2026 |
| H-02 | App Operador Modo Debug — carga de video, atajos I/O, botón REVISIÓN | Mayo 2026 |
| H-03 | App Árbitro veredicto básico — selección de tatami, veredicto + maniquí, acciones | Mayo 2026 |
| H-04 | Integración WebSocket — distribución simultánea + confirmación por mayoría | Mayo 2026 |
| H-05 | Validación — Modo Debug completamente operativo en condiciones reales | **Primera entrega** |
| H-06 | Modo Vivo completo — cámaras físicas, DVR, selección cam 1–6, proyección | Segunda entrega |

---

## Restricciones Técnicas

- Sin internet en el venue — solo red WiFi local
- Latencia máxima extremo-a-extremo: **30 segundos** desde REVISIÓN hasta veredicto en tablet
- El modelo Hydra **no se modifica** en Fase II — se consume como servicio interno del backend
- Backend requiere **GPU NVIDIA + CUDA** (referencia: RTX 4050)
- Todas las UIs en **Flutter** (Desktop Windows + Mobile Android/iOS). Sin excepciones
- Audio no se usa como entrada al modelo

---

## Glosario

| Término | Definición |
|---------|-----------|
| **Hydra** | Nombre informal del `JudoEnsembleModel`: VideoMAE + GRU + Cross-Attention + Delta Cinemático |
| **Uke** | Judoca receptor de la técnica |
| **Action Tube** | Clip recortado que enmarca la acción, generado por RF-DETR + ffmpeg |
| **SMPL-X** | Modelo paramétrico de cuerpo humano para visualizar zonas de impacto (colormap magma) |
| **DVR** | Buffer circular que permite retroceder el stream hasta X minutos atrás |
| **XAI** | DECO + VideoMAE + Prior Cinemático — genera la visualización interpretable del veredicto |
| **Tatami** | Superficie de combate; también designa la instancia de sesión identificada por nombre de red |
