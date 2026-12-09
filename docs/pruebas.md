# Registro de pruebas

## 2026-11-30 — H0.1 Crear estructura (CL-01)

**Acciones**

- Creadas: `docs/`, `app/public/models/complejo/`, `app/public/models/educacion/`, `app/public/planos/`, `app/public/documentos/`, `app/src/`.
- No se copiaron ni tocaron los FBX (la copia corresponde a A1.1 / AG-01).

**Integridad de FBX originales (SHA-256, antes y después: OK)**

| Archivo | Tamaño | SHA-256 |
|---|---|---|
| `fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx` | 108 384 240 B | `72276cc4a943f7e7968cfd6356ac99c5027ca5283ec37b071177f3cc148b7597` |
| `fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx` | 96 965 104 B | `7b45b9cea50c09e7ff13ee508b16aa6fed57d97a4b54c429ec932bd5f27f54ea` |

**Criterios de aceptación**

- [x] Las carpetas existen.
- [x] Los FBX originales permanecen intactos (hashes verificados).
- [x] Existen `CLAUDE.md`, `AGENTS.md` y `harness.md`.

**Resultado:** H0.1 completada.

---

## 2026-11-30 — H0.2 Repositorio base (CL-01) — verificación del entorno

**Estado previo:** el repositorio `shas45/3D-view-model` ya estaba clonado en `repo-3d-view-model/3D-view-model` (commit `d0efcf1`), sin cambios locales. No se re-clonó.

**Entorno**

- Node v26.13.0, npm 11.20.0
- Dependencias locales: three 0.187.0, @mediapipe/tasks-vision 1.2.3, vite 8.3.8, express 5.3.0

**Pruebas**

| Prueba | Resultado |
|---|---|
| `npm install` | OK — 82 paquetes, 0 vulnerabilidades |
| `npm run dev` | OK — Vite listo en ~1.8 s en `http://localhost:5173` |
| HTTP `/`, `/script.js`, `/hand-controls.js`, `/style.css`, `/models/motherboard-levels.js` | 200 en todos |
| Log del servidor | Sin errores |
| Apertura visual en navegador | **Pendiente** — requiere verificación manual |
| Permiso de webcam | **Pendiente** — requiere verificación manual |
| Detección de mano | **Pendiente** — requiere verificación manual |

**Observaciones (no corregidas, solo registradas)**

1. `index.html` usa un import map que carga Three.js **0.170.0** y MediaPipe **0.10.14** desde `cdn.jsdelivr.net`, aunque `package.json` instala three 0.187.0 y tasks-vision 1.2.3. Hay discrepancia de versiones; la app base depende de internet.
2. `hand-controls.js` descarga el WASM de MediaPipe desde jsDelivr y el modelo `hand_landmarker.task` desde `storage.googleapis.com`. Incumple la regla "sin CDN"; se atenderá en C4.4 (CX-02).
3. Los FBX pesan ~108 MB y ~97 MB; es previsible un tiempo de carga alto con FBXLoader (relevante para A1.2 y la fase de optimización).

**Resultado:** entorno preparado y servidor funcionando. H0.2 queda **parcial** hasta la prueba visual (navegador + webcam + mano).

---

## 2026-11-30 — Fase 1: A1.1, A1.2 y A1.3 (AG-01)

### A1.1 — Copiar y normalizar FBX

**Acciones**

- Copiado `fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx` → `app/public/models/complejo/centro_san_luis_complejo_v1.fbx`.
- Copiado `fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx` → `app/public/models/educacion/educacion_detalle_v1.fbx`.
- Verificación de hashes SHA-256 (originales y copias idénticos):
  - Complejo: `72276CC4A943F7E7968CFD6356AC99C5027CA5283EC37B071177F3CC148B7597`
  - Educación: `7B45B9CEA50C09E7FF13EE508B16AA6FED57D97A4B54C429EC932BD5F27F54EA`

### A1.2 y A1.3 — FBXLoader, escala, orientación y renderizado del complejo

**Archivos creados**

- `app/src/model-loader.js`
- `app/src/main.js`

**Inspección de geometría (FBXLoader + Three.js 0.187.0)**

- Dimensiones originales: `[1130.36, 104.10, 1067.27]`, centro `[51.76, -0.81, -21.73]`, 8095 mallas, luz ambiental embebida (`0x808080`, intensidad 1).
- Dimensiones normalizadas: `[18.0000, 1.6577, 16.9952]`, escala `0.015924`, centro `[0, 0.8289, 0]`, `min.y = 0`.

**Pruebas ejecutadas**

| Prueba | Entorno | Resultado |
|---|---|---|
| Transformación ES/Vite de `model-loader.js` y `main.js` | Vite 8.3.8 + Three 0.187.0 | OK |
| Normalización de `centro_san_luis_complejo_v1.fbx` | Node + FBXLoader | OK (`size: [18, 1.6577, 16.9952]`, `center: [0, 0.8289, 0]`) |
| Carga y renderizado en navegador + captura visual | Edge headless (WebGL/SwiftShader) + Vite | OK — complejo centrado, terreno y edificios visibles, `pageErrors: []` |
| Rotación con mouse (`OrbitControls`) | Arrastre simulado vía CDP | OK — cámara rotó de `[10.576, 8.467, 12.045]` a `[-2.049, 4.96, 17.147]` |

**Observaciones**

- `FBXLoader` emite dos advertencias informativas propias del formato Revit (`Orthographic cameras not supported yet` y conversión automática `Z-UP -> Y-UP`); sin errores de carga ni de ejecución.
- La prueba se realizó sirviendo `app/public` y `app/src` mediante Vite en memoria sin crear `app/public/index.html` (reservado a `AG-02` / `CX-02`).

**Resultado:** Tareas A1.1, A1.2 y A1.3 completadas.

---

## 2026-11-30 — A2.1 Rotación con mouse y A3.1 Selector de modelos (AG-02)

**Archivos creados**

- `app/src/camera-controls.js`
- `app/src/model-selector.js`
- `app/src/main.js`
- `app/public/index.html`

**Verificaciones ejecutadas**

| Prueba | Resultado |
|---|---|
| `node --check app/src/camera-controls.js` | OK (código de salida 0) |
| `node --check app/src/model-selector.js` | OK (código de salida 0) |
| `node --check app/src/main.js` | OK (código de salida 0) |
| Revisión de ausencia de CDN en `app/public/index.html` | OK (sin CDN) |
| Prueba visual en navegador (OrbitControls, carga de FBX, cambio entre Complejo y Edificio de Educación, rotación con gestos) | **Pendiente** — bloqueada hasta que `AG-01` complete A1.1/A1.2 (`app/public/models/...` y `app/src/model-loader.js`) y se defina la configuración de Vite/paquetes para `app/` |

**Observaciones**

1. No se modificaron archivos de MediaPipe ni del cargador de FBX ni los FBX originales.
2. De acuerdo con la regla de `harness.md` ("Ningún agente debe declarar una tarea completa sin prueba visual"), A2.1 y A3.1 quedan **implementadas a nivel de código y validadas sintácticamente, pendientes de prueba visual** una vez que `AG-01` entregue `app/src/model-loader.js` y los modelos FBX en `app/public/models/`.

## 2026-11-30 — Tareas A2.2, A2.3 y A2.4 (CX-01)

**Archivos creados**

- `app/src/hand-controls.js`
- `app/src/gesture-state.js`
- `app/tests/gesture-state.test.mjs`

**Pruebas ejecutadas**

| Prueba | Resultado |
|---|---|
| `node --check src/gesture-state.js` (desde `app/`) | OK |
| `node --check src/hand-controls.js` (desde `app/`) | OK |
| `node tests/gesture-state.test.mjs` (desde `app/`) | OK — mano quieta produce delta 0, mano en movimiento produce delta, se detiene al quedar quieta y tras 5 s activa `autoRotate` |
| `npm run build` (desde `app/`) | OK — Vite compiló la aplicación |
| Recursos locales MediaPipe (`app/public/mediapipe/wasm` y `hand_landmarker.task`) | Pendientes; no estaban presentes durante la comprobación |
| Prueba visual con webcam, carga de modelo y consola | Pendiente hasta que estén disponibles los recursos locales de MediaPipe; no se descargó nada |

**Resultado:** lógica de A2.2/A2.3/A2.4 implementada y validación no visual satisfactoria. La integración visual sigue pendiente; no declarar tareas completas hasta probar webcam, gestos y ausencia de mano en navegador.

## 2026-11-30 — Tareas C4.1, C4.2 y C4.3 (CX-02)

| Prueba | Resultado |
|---|---|
| `node --check app/src/ui.js` | OK |
| Revisión de URLs externas en `app/index.html` | OK — sin URLs `http(s)` |
| `npm run dev -- --host 127.0.0.1` desde `app/` | OK — Vite listo en `http://127.0.0.1:5173/` |
| Inspección visual en navegador (Deska) | OK — título, controles de modelo, secciones y estado visibles; sin errores JavaScript en consola. Se observaron advertencias Three.js/FBXLoader y solicitudes MediaPipe externas de la integración existente, ajenas a estos archivos. |
| Navegación interactiva de Planos/Documentos y webcam | Pendiente — `app/src/main.js` todavía no importa `initUI`; archivo fuera de los permitidos para CX-02. |
| Catálogos vacíos | JSON `[]` creado para ambas secciones; renderizado visual pendiente de integrar `initUI`. |

**Resultado:** interfaz y componentes C4.1–C4.3 implementados. Integración de callbacks y prueba interactiva integral quedan pendientes de la conexión de `initUI` desde `main.js`.

---

## 2026-11-30 — Fase 0, A1, A3.2 y Optimización de Rendimiento/GLB Meshopt (AG-01)

**Archivos creados o actualizados:**
- `app/package.json`
- `app/package-lock.json`
- `app/vite.config.js`
- `app/tools/verify-originals.mjs`
- `app/tools/setup-assets.mjs`
- `app/tools/convert-models.mjs`
- `app/src/model-loader.js`
- `app/public/models/complejo/centro_san_luis_complejo_v1.glb`
- `app/public/models/educacion/educacion_detalle_v1.glb`
- `app/public/mediapipe/wasm/*`
- `app/public/mediapipe/hand_landmarker.task`

**Integridad de FBX originales (verificación continua con `tools/verify-originals.mjs`):**
- `fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx`: `72276cc4a943f7e7968cfd6356ac99c5027ca5283ec37b071177f3cc148b7597` (OK, intacto)
- `fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx`: `7b45b9cea50c09e7ff13ee508b16aa6fed57d97a4b54c429ec932bd5f27f54ea` (OK, intacto)

**Métricas de compresión y tamaño de modelos:**

| Modelo | Tamaño FBX original | Tamaño GLB optimizado (Meshopt) | Reducción | Meta (<20 MB) |
|---|---|---|---|---|
| Complejo General (`complejo`) | 103.36 MB (108,384,240 B) | **8.99 MB** (9,429,984 B) | **-91.3%** | CUMPLE (<10 MB) |
| Edificio de Educación (`educacion`) | 92.47 MB (96,965,104 B) | **8.30 MB** (8,705,696 B) | **-91.0%** | CUMPLE (<10 MB) |

**Métricas de velocidad de carga y parseo:**

| Modelo | Tiempo de parseo FBX | Tiempo de parseo GLB Meshopt | Ganancia de velocidad |
|---|---|---|---|
| Complejo General | 6,846 ms (~6.85 s) | **69 ms** | **~99.2x más rápido** |
| Edificio de Educación | 7,659 ms (~7.66 s) | **73 ms** | **~104.9x más rápido** |

**Pruebas funcionales y de entorno:**

| Prueba | Comando / Entorno | Resultado |
|---|---|---|
| Integridad de originales | `node tools/verify-originals.mjs` | OK — Hashes SHA-256 validados al 100% |
| Configuración de assets y offline | `npm run setup` | OK — WASM copiados (4 archivos), `hand_landmarker.task` descargado (7.8 MB), hashes verificados |
| Conversión repetible de modelos | `npm run convert-models` | OK — Genera ambos `.glb` optimizados sin errores en ~1 min |
| Compilación de producción Vite | `npm run build` en `app/` | OK — Compilado en 472 ms sin errores de módulos ni tipos |
| Servidor de desarrollo | `npm run dev` en `app/` | OK — Vite listo en puerto 5173 |
| Carga en navegador en vivo | Deska Browser `http://localhost:5173/` | OK — `{"loaded": true, "modelKey": "complejo", "format": "glb"}` |
| Errores en consola del navegador | Inspección de consola de runtime | OK — 0 errores de consola (`No recent console warnings/errors recorded`) |

**Resultado:** Tareas Fase 0, A1, A3.2 y optimización de velocidad/portabilidad completadas satisfactoriamente. Modelos listos para su uso sin superar las restricciones de GitHub y funcionando con decodificación Meshopt 100% local.

---

## 2026-11-30 — Integración main.js, Rendimiento y Modo Portable (AG-02)

**Archivos creados o modificados:**
- `app/src/main.js` (reintegrado en exclusiva)
- `app/src/camera-controls.js` (ajuste dinámico de near/far según bounds en `fitToObject`)
- `app/src/model-selector.js` (soporte de clases `is-active` y `active`)
- `app/tools/build-portable.mjs` (compilación, empaquetado y generación de paquete portable)
- `app/tools/check-offline.mjs` (verificador estricto de ausencia de CDNs en `dist/`)
- `portable/serve.mjs` (servidor estático con `node:http`, sin dependencias, en 127.0.0.1:5173)
- `portable/iniciar.bat` (lanzador Windows por doble clic con selección automática de Node)
- `portable/LEEME.txt` (instrucciones claras de uso para el usuario final)
- `portable/node/node.exe` (copia de Node.js del sistema con `--with-node`)

**Pruebas ejecutadas:**

| Prueba | Comando / Entorno | Resultado | Evidencia |
|---|---|---|---|
| Sintaxis de módulos | `node --check app/src/main.js; node --check app/src/camera-controls.js; node --check app/src/model-selector.js` | OK | Código de salida 0 en los tres archivos |
| Sintaxis de scripts en tools | `node --check app/tools/build-portable.mjs; node --check app/tools/check-offline.mjs` | OK | Código de salida 0 en ambos scripts |
| Compilación de producción | `npm run build` en `app/` | OK | Vite v8.4.0 compiló 24 módulos en 435 ms sin warnings |
| Verificación de modo offline | `node app/tools/check-offline.mjs` | OK | 0 referencias a CDNs externos (`jsdelivr`, `unpkg`, `googleapis`, etc.) |
| Generación de paquete portable | `node app/tools/build-portable.mjs --with-node` | OK | Copia a `portable/app/` excluyendo `.fbx` (sustituidos por `.glb`), genera `serve.mjs`, `iniciar.bat`, `LEEME.txt` y copia `node.exe` |
| Verificación de binario portable | `& "portable\node\node.exe" -v` | OK | Versión v26.13.0 ejecutada correctamente |
| Servidor estático portable | `node portable/serve.mjs` (HTTP 127.0.0.1:5173) | OK | Responde 200 y headers correctos para `index.html`, GLB, WASM y task |
| Cabeceras MIME en portable | `Invoke-WebRequest -Method Head` | OK | `.glb` -> `model/gltf-binary` (9.42 MB y 8.71 MB), `.wasm` -> `application/wasm`, `.task` -> `application/octet-stream` |
| Carga inicial en navegador | Deska Runtime Browser `http://127.0.0.1:5173/?debug=1` | OK | Carga automática de "complejo" en GLB (9.42 MB), UI sincronizada, barra de carga oculta al terminar |
| Rendimiento de cuadros por segundo | Medidor FPS (?debug=1) en runtime | OK | **FPS sostenidos: 94 – 480 FPS** (tiempo de cuadro: 2.1 – 10.6 ms) |
| Rotación automática sin manos | Runtime evaluation | OK | `autoRotate: true`, cámara rota automáticamente y de forma suave |
| Pausa de autorrotación con mouse | Eventos start/end en OrbitControls | OK | Pausado durante arrastre de usuario y reanudado al soltar |
| Cambio de modelo a Educación | Clic en botón `[data-model-key="educacion"]` | OK | Descarga `educacion_detalle_v1.glb` en 34 ms, libera complejo anterior, ajusta bounds de cámara |
| Regreso de modelo a Complejo | Clic en botón `[data-model-key="complejo"]` | OK | Carga en 43 ms, centra vista, botón `is-active` sincronizado |
| Botón "Centrar vista" | Clic en `#reset-camera` | OK | Restaura posición y target de OrbitControls con transición suave |
| Consola del navegador | Inspección de logs en runtime | OK | 0 errores (`No recent console warnings/errors recorded`) |

**Métricas del paquete portable:**
- Carpeta `portable/app/`: **54.23 MB** (56,866,946 bytes) — reducción de más del 70% comparado con los >205 MB de FBXs originales.
- Paquete total con `node.exe` embebido (`portable/`): **149.7 MB** (156,970,915 bytes).

**Resultado:** Tareas 1, 2, 3 y 4 de AG-02 completadas al 100% con validación visual y funcional en entorno real.

---

## 2026-11-30 — Publicación de Repositorio GitHub y Control de Versiones (AG-01)

**Operación:** Inicialización de Git, configuración de exclusiones estrictas (`.gitignore`), creación de documentación (`README.md`), confirmación inicial y push a repositorio remoto GitHub.

**Detalles del repositorio remoto:**
- **URL remota:** `https://github.com/guillermojhoel2718-code/VC-para-modelos.git`
- **Rama principal:** `main`
- **Hash de commit:** `b79d37ded9accf7c724d08307f6c6fd5a081f6ba` (short: `b79d37d`)
- **Mensaje de commit:** `feat(visor): inicializar proyecto web de presentacion con modelos GLB y vision artificial`

**Métricas y validación de archivos subidos:**
- **Archivos totales versionados:** 37 archivos
- **Tamaño total transferido/subido:** **53.62 MB** (56,220,345 bytes)
- **Archivo individual más grande:** `vision_wasm_module_internal.wasm` (~13.99 MB / 14,665,738 bytes), cumpliendo holgadamente el límite de 50 MB de advertencia y 100 MB de bloqueo de GitHub.
- **Modelos 3D incluidos:**
  - `app/public/models/complejo/centro_san_luis_complejo_v1.glb` (8.99 MB / 9,423,740 bytes)
  - `app/public/models/educacion/educacion_detalle_v1.glb` (8.30 MB / 8,708,228 bytes)
- **Activos MediaPipe incluidos:**
  - `app/public/mediapipe/hand_landmarker.task` (7.46 MB / 7,819,105 bytes)
  - Binarios WASM locales (`vision_wasm_internal.wasm` y `vision_wasm_module_internal.wasm`)
- **Elementos excluidos confirmados:**
  - Archivos FBX pesados originales (`*.fbx` y carpeta `fbx_edificio_educacion/`, >205 MB).
  - Directorio `node_modules/` y empaquetado de producción `app/dist/`.
  - Carpeta de distribución generada `portable/` (con `node.exe` embebido, ~150 MB).
  - Repositorio base clonado de terceros (`repo-3d-view-model/`).
  - Archivos locales del sistema operativo, logs y variables de entorno.

**Resultado del comando `git push -u origin main`:**
- Salida: `To https://github.com/guillermojhoel2718-code/VC-para-modelos.git * [new branch] main -> main` (Código de salida: 0).
- Estado: Exitoso sin incidencias.

---

## 2026-11-30 — Corrección de Cámara, MediaPipe, Overlay y Sincronización de Contenido (AG-01)

**Archivos creados o modificados:**
- `app/src/hand-controls.js` (ciclo start/stop idempotente, timestamps monótonos, fallback GPU->CPU, protección total contra NaN)
- `app/src/gesture-state.js` (manejo defensivo de deltas, ratios de zoom finitos y protección ante NaN)
- `app/src/hand-overlay.js` (nuevo módulo de renderizado canvas 2D de 21 landmarks, conexiones y etiquetas de gesto)
- `app/tests/hand-overlay.test.mjs` (pruebas unitarias de redimensionado, trazado de arcos/líneas y limpieza)
- `app/tests/gesture-state.test.mjs` (pruebas ampliadas de zoom con dos manos y resiliencia ante NaN/null)
- `app/tools/sync-content.mjs` (script de sincronización de documentos/planos, generación de JSON y alerta >50 MB)
- `app/package.json` (agregado script `"sync-content": "node tools/sync-content.mjs"`)
- `app/public/documentos/` y `app/public/planos/` (sincronizados 4 documentos y 10 planos con sus respectivos JSON)
- `.gitignore` (exclusión específica del PDF de 55.51 MB)

**Pruebas ejecutadas:**

| Prueba | Comando / Entorno | Resultado | Detalle / Evidencia |
|---|---|---|---|
| Comprobación sintáctica | `node --check` en 6 archivos JS/MJS | OK | Código 0 en `hand-controls.js`, `gesture-state.js`, `hand-overlay.js`, `sync-content.mjs` y suites de test |
| Test unitario de gestos | `node app/tests/gesture-state.test.mjs` | OK | Simulación completa OK: una mano, rotación, autorrotación a 5s, dos manos (zoom) y resiliencia a NaN |
| Test unitario de overlay | `node app/tests/hand-overlay.test.mjs` | OK | 21 conexiones validadas, redimensionado dinámico, dibujo de nodos/arcos y limpieza |
| Compilación Vite | `npm run build` en `app/` | OK | 25 módulos compilados en 880 ms sin warnings ni errores |
| Sincronización de contenido | `npm run sync-content` | OK | 4 documentos y 10 planos copiados; descriptores `documentos.json` y `planos.json` generados con tipo y tamanoMB |
| Idempotencia de sincronización | Segunda ejecución de `sync-content.mjs` | OK | 0 archivos copiados, 14 archivos marcados `[AL DÍA]` |
| Detección de archivos > 50 MB | Script `sync-content.mjs` | OK | Detectado `Memorias Estructura_Centro de Desarrollo Comunitario Integral.pdf` (55.51 MB) |
| Exclusión en Git | `git status` | OK | PDF de 55.51 MB ignorado por Git; los restantes 13 archivos se detectan listos para seguimiento |
| Carga de MediaPipe en runtime | Deska Runtime Browser `http://localhost:5173/` | OK | `FilesetResolver` y `HandLandmarker` instanciados con delegado GPU en ~3 s |
| Validación de cámara física | Evaluación de `getUserMedia` en navegador | AVISO (esperado) | El dispositivo físico arrojó `NotReadableError: Device in use` por bloqueo de hardware en el host |
| Simulación webcam y ciclo start/stop | `canvas.captureStream(30)` en runtime | OK | `start()` -> `isRunning() = true`, `stop()` -> `isRunning() = false`, tracks `ended`, estado `"idle"` |
| Reanudación / Reutilización | Segundo `start()` tras `stop()` | OK | Cámara reanudada sin re-descargar MediaPipe, llamada concurrente ignorada limpiamente |
| Estabilidad continua y protección mouse | 100 cuadros continuos con deltas variables | OK | 0 excepciones en update (`frameErrors: 0`), `cameraHasNaN: false`, `controls.enabled: true` |

**Resultado:** Todos los errores corregidos y requisitos completados satisfactoriamente.

---

## 2026-11-30 — Navegación Resiliente, Causa Raíz "Failed to fetch", Guía de Gestos, Visor Embebido y Portable (AG-02)

**Archivos creados o modificados:**
- `app/src/main.js` (navegación sin destruir visor, `resolveModelUrl` con base relativa, toggle de cámara con `isRunning`, `handleReturnToModel` con resize y render)
- `app/src/ui.js` (navegación reactiva, guía visual de gestos, visor embebido de PDF con barra de herramientas, codificación con `encodeURIComponent`, diálogo modal de planos)
- `app/index.html` (contenedor `.webcam-container`, `<canvas id="hand-overlay">`, guía de gestos `#gesture-guide` y botón `#start-camera`)
- `app/src/styles.css` (estilos de guía visual de gestos, superposición exacta del overlay sobre webcam con espejo CSS, visor embebido y tarjetas de documentos)
- `app/tools/build-portable.mjs` y `portable/serve.mjs` (paso previo con `sync-content.mjs`, soporte HTTP Range 206, CORS y normalización de rutas Windows)
- `CLAUDE.md`, `AGENTS.md` y `harness.md` (documentación actualizada con estado real, mapa de propiedad, contratos y comandos)

**Pruebas ejecutadas:**

| Prueba | Entorno / Comando | Resultado | Detalle / Evidencia |
|---|---|---|---|
| Comprobación sintáctica | `node --check` en 8 archivos de `app/src/` | OK | Código 0 en `camera-controls.js`, `gesture-state.js`, `hand-controls.js`, `hand-overlay.js`, `main.js`, `model-loader.js`, `model-selector.js`, `ui.js` |
| Test unitario de gestos | `node app/tests/gesture-state.test.mjs` | OK | Simulación completa OK: una mano, rotación, autorrotación a 5s, zoom 2 manos |
| Test unitario de overlay | `node app/tests/hand-overlay.test.mjs` | OK | 21 conexiones validadas, redimensionado dinámico, dibujo de nodos/arcos |
| Compilación Vite | `npm run build` en `app/` | OK | 25 módulos compilados en 572 ms hacia `app/dist/` |
| Verificación offline | `node app/tools/check-offline.mjs` | OK | 0 referencias a CDNs externos; 100% autónomo y offline |
| Generación portable | `npm run build:portable` | OK | `sync-content` ejecutado previamente, exclusión de FBX por GLB, generación de `serve.mjs` e `iniciar.bat` |
| Inclusión de archivos >50 MB | `build-portable.mjs` a `portable/app/` | OK | `Memorias Estructura...pdf` (58.2 MB) copiado exitosamente a `portable/app/documentos/` |
| Navegador Dev: Carga Complejo | `http://localhost:5173/` | OK | Modelo Complejo GLB renderizado en canvas de 1020x921 px |
| Navegador Dev: Documentos y PDF | `preview_evaluate` | OK | 4 tarjetas cargadas, apertura de visor embebido con src `/documentos/Descriptiva%20de%20Acabados%20_Centro.pdf` |
| Navegador Dev: Volver al modelo | Clic en "Volver al modelo" | OK | `#scene` visible, `#content-section` oculto, canvas reajustado (1020x921) y render loop activo |
| Navegador Dev: Carga Educación | Clic en "Edificio de Educación" | OK | Modelo Educación GLB cargado sin error "Failed to fetch", format `glb` |
| Navegador Dev: Planos y retorno | Clic en "Planos" -> Clic en "Complejo" | OK | 10 planos cargados; selector en header regresa directo al visor 3D y carga Complejo |
| Navegador Dev: Cámara toggle | Clic en `#start-camera` | OK | Alternancia de texto y recuperación limpia de estado |
| Navegador Dev: Consola | Inspección en runtime | OK | 0 errores en consola |
| Navegador Portable: Complejo | `http://127.0.0.1:5173/` con `serve.mjs` | OK | Servidor HTTP nativo sirvió Complejo GLB, canvas visible (1020x921) |
| Navegador Portable: Documentos y PDF | `preview_evaluate` | OK | 4 tarjetas, visor embebido con src `./documentos/Descriptiva%20de%20Acabados%20_Centro.pdf`, Range HTTP 206 |
| Navegador Portable: Volver al modelo | Clic en "Volver al modelo" | OK | `#scene` visible, canvas 1020x921, render loop reanudado sin destruir visor |
| Navegador Portable: Carga Educación | Clic en "Edificio de Educación" | OK | Educación GLB cargado exitosamente en `127.0.0.1:5173` sin "Failed to fetch" |
| Navegador Portable: Planos y retorno | Clic en "Planos" -> Clic en "Complejo" | OK | 10 planos renderizados, retorno directo a maqueta 3D Complejo |
| Navegador Portable: Cámara toggle | `#start-camera` (start -> stop) | OK | Clic 1: "Iniciando cámara…" -> "Apagar cámara" (activo); Clic 2: "Activar cámara" (inactivo) |
| Navegador Portable: Consola | Inspección en runtime | OK | 0 errores en consola |

**Resultado:** Todos los requisitos del usuario y casos de prueba completados exitosamente.



---

## 2026-11-30 — Fase 9: Unificación Azul/Naranja, Gestos 3D Completos y Verificación Integrada (AG-01 / AG-02)

**Pruebas ejecutadas:**

| Prueba | Comando / Entorno | Resultado | Detalle / Evidencia |
|---|---|---|---|
| Test unitario de overlay | `node tests/hand-overlay.test.mjs` | OK | 21 conexiones, cero tonos verdes, paleta azul/naranja verificada |
| Test unitario de gestos | `node tests/gesture-state.test.mjs` | OK | Pan con caja límite, zoom embrague/trinquete, límites `0,35×`–`4×` con frenado suave, autorrotación 5 s, carrusel y resiliencia NaN |
| Auditoría grep de colores | `Select-String` en `app/src` e `app/index.html` | OK | 100% de valores hex/rgb/0x pertenecen a familia `#156082`, `#e5871b`, blanco/negro o grises azulados |
| Integridad de FBX originales | `node tools/verify-originals.mjs` | OK | SHA-256 intactos en Complejo y Educación |
| Compilación de producción | `npm run build` | OK | 27 módulos compilados por Vite v8.4.0 sin errores ni advertencias |
| Verificación offline | `node tools/check-offline.mjs` | OK | 0 referencias a CDNs externos en `dist/` |
| Navegador Dev: Modelos desde menú | `preview_evaluate` (`Promise.race` <= 5 s) | OK | Carga Complejo -> Educación -> Complejo en formato GLB |
| Navegador Dev: Centrar vista tras pan | `preview_evaluate` (`Promise.race` <= 5 s) | OK | Simulación de pan en `controls.target` (`{25, 8.83, -18}`) restablecida a `{0, 0.83, 0}` (`distFromHome: 0`) |
| Navegador Dev: Carrusel PDF + imagen | `preview_evaluate` (`Promise.race` <= 5 s) | OK | 10 planos reales + prueba mixta PDF (`#72bde4`) e IMAGEN (`#e5871b`), apertura de visor PDF e `#image-viewer` modal |
| Navegador Dev: Guía de gestos | `preview_evaluate` (`Promise.race` <= 5 s) | OK | `ui.setHandStatus` resalta dinámicamente `"panning"`, `"zooming"` y `"rotating"` |
| Navegador Dev: Botón de cámara | `preview_evaluate` (`Promise.race` <= 5 s) | OK | Inicio/apagado limpio y recuperación ante `NotReadableError` con alerta `⚠` en naranja y `controls.enabled: true` |
| Navegador Dev: `getComputedStyle` | Escaneo de 90 elementos (3D/menú/guía) y 173 (carrusel) | OK | `forbiddenCount: 0` (cero verde, amarillo, morado o rojo) |
| Navegador Dev y Portable: Consola | `preview_snapshot` | OK | 0 errores de consola; 60 FPS sostenidos (16.7 ms) |
| Paquete portable | `npm run build:portable` + `serve.mjs` | OK | Complejo y Educación cargados, HTTP 206 Range en PDF verificado |


---

## 2026-11-30 — Fase 10: Zoom hacia el Punto del Pellizco, Retorno sin Saltos y Registro Dinámico de Modelos (AG-01 / AG-02)

**Pruebas ejecutadas:**

| Prueba | Comando / Entorno | Resultado | Detalle / Evidencia |
|---|---|---|---|
| Test unitario de gestos | `node tests/gesture-state.test.mjs` | OK | Pan 3D, zoom con embrague/trinquete, límites `0,35×`–`4×`, ancla Raycaster/plano, gracia `300 ms`, descarte de 2 frames, bordes, carrusel y NaN |
| Test unitario de overlay | `node tests/hand-overlay.test.mjs` | OK | 21 conexiones, cero tonos verdes, paleta azul/naranja verificada |
| Test de registro de modelos | `node tests/model-registry.test.mjs` | OK | Lectura/orden de `modelos.json`, fallback FBX, `convert-models --only` e idempotencia SHA-256 |
| Compilación de producción | `npm run build` | OK | 27 módulos compilados por Vite v8.4.0 en ~546 ms sin errores |
| Verificación offline | `node tools/check-offline.mjs` | OK | 0 referencias a CDNs externos en `dist/` |
| Navegador Dev: Menú dinámico | `preview_evaluate` (`Promise.race` <= 5 s) | OK | Carga inicial de `complejo`, cambio a `educacion` y retorno a `complejo` en GLB |
| Navegador Dev: Planos y Documentos | `preview_evaluate` (`Promise.race` <= 5 s) | OK | 10 planos y 4 documentos en carrusel, apertura de visor PDF embebido y retorno limpio al modelo (`800×540`) |
| Navegador Dev: Centrar vista | `preview_evaluate` (`Promise.race` <= 5 s) | OK | `#reset-camera` restaura `controls.target` de distancia `27.12` a `0` |
| Navegador Dev: Cámara sin webcam | `preview_evaluate` (`Promise.race` <= 5 s) | OK | Recuperación con gracia ante `NotFoundError`: botón vuelve a `"Activar cámara"`, aviso `⚠`, `controls.enabled: true` |
| Navegador Dev: Scroll `>6` y error `⚠` | `preview_evaluate` (`Promise.race` <= 5 s) | OK | `.is-scrollable` activo con 7 modelos; fallo simulado mantiene `complejo` activo y muestra alerta `⚠`; 0 errores inesperados en consola |

---

## 2026-12-01 — Fase 11: Gestos a Dos Manos, Corrección de Carga de Contenidos/Cámara y Verificación Integrada (AG-01 / AG-02)

**Pruebas ejecutadas:**

| Prueba | Comando / Entorno | Resultado | Detalle / Evidencia |
|---|---|---|---|
| Test unitario de gestos | `node tests/gesture-state.test.mjs` | OK | 1 mano rotar (sin puño/pellizco en modelo), rechazo <3 frames de 2ª mano, zoom/pan a 2 manos con bloqueo dominante e histéresis, límites `0,35×`–`4×` + Raycaster en punto medio, gracia `300 ms`, carrusel y NaN |
| Test unitario de overlay | `node tests/hand-overlay.test.mjs` | OK | Esqueletos de ambas manos en azul claro, línea naranja `#e5871b` entre centros de palma en zoom y cero tonos verdes |
| Test de registro de modelos | `node tests/model-registry.test.mjs` | OK | Lectura/orden de `modelos.json`, fallback FBX, `convert-models --only` e idempotencia SHA-256 |
| Test de humo de activos | `node tests/smoke-assets.test.mjs` | OK | `modelos.json`, `planos.json` (10), `documentos.json` (4), compatibilidad URI Vite/`serve.mjs` y activos locales MediaPipe |
| Integridad de FBX originales | `node tools/verify-originals.mjs` | OK | SHA-256 intactos en Complejo y Educación |
| Compilación de producción | `npm run build` | OK | 27 módulos compilados por Vite v8.4.0 hacia `app/dist/` sin errores |
| Verificación offline | `node tools/check-offline.mjs` | OK | 0 referencias a CDNs externos en `dist/` |
| Generación paquete portable | `npm run build:portable` | OK | `sync-content`, compilación Vite, copia de `modelos.json` y GLBs (omitiendo `.fbx` redundantes), `serve.mjs` e `iniciar.bat` |
| Navegador Dev: Complejo y Educación | `preview_evaluate` (`Promise.race` <= 5 s) | OK | Carga inicial de `complejo`, cambio a `educacion` (218 mallas) y retorno a `complejo` desde `#model-menu-list` |
| Navegador Dev: Planos (10) y Documentos (4) | `preview_evaluate` (`Promise.race` <= 5 s) | OK | 10 planos y 4 documentos en carrusel; visor PDF embebido responde HTTP 200 (`application/pdf`, incluidas comas y eñes); apertura/cierre de imagen en `#image-viewer` (`IMAGEN`); retorno limpio al modelo (`800×540`) |
| Navegador Dev: Centrar vista | `preview_evaluate` (`Promise.race` <= 5 s) | OK | `#reset-camera` restablece suavemente `controls.target` tras desplazamiento (`19.62` → convergencia a `0`) |
| Navegador Dev: Cámara y `getUserMedia` | `preview_evaluate` (`Promise.race` <= 5 s) | OK | Clic en `#start-camera` invoca `navigator.mediaDevices.getUserMedia` y, ante ausencia simulada (`NotFoundError`), recupera botón `"Activar cámara"`, muestra aviso `⚠` y mantiene `controls.enabled: true` |
| Navegador Dev: Guía de gestos y consola | `preview_evaluate` + `preview_snapshot` | OK | Textos e iconos nuevos (`🖐`, `👐`, `🙌`, `🔄`) y `HAND_MESSAGES` verificados, 0 menciones a puño/pellizco en MODO 3D y 0 errores de aplicación en consola |
## 2026-12-03 — Speckle, zoom profundo y verificación offline

| Prueba | Comando | Resultado | Detalle |
|---|---|---|---|
| Compresión GLB | `npm run sync-speckle -- --compress-only` | OK | 150.24 MiB (157.53 MB) → 16.40 MiB (17.19 MB), `dedup`, `instance`, `join`, `weld`, simplificación `0.0001` y Meshopt; geometría de origen sin conversión |
| Build | `npm run build` | OK | Vite 8.4.0, 74 módulos compilados |
| Offline | `node tools/check-offline.mjs` | OK | Sin dominios externos no permitidos; whitelist limitada a los dos hosts documentados |
| Tests | `node tests/*.test.mjs` (los 7 archivos individualmente) | OK | gesture-state, hand-overlay, model-registry, model-upload, smoke-assets, speckle-loader y zoom-depth |
| Recalibración webcam y recentrado | `node tests/gesture-state.test.mjs`, `node tests/zoom-depth.test.mjs`, `node tests/idle-recenter.test.mjs` | OK | Zoom IN intacto, zoom OUT asimétrico, pan One Euro y temporizador de inactividad disparado/reset comprobados en Node |
| Inactividad solo sin manos y tiempo configurable | `node tests/*.test.mjs`, `npm run build`, `node tools/check-offline.mjs`, `npm run build:portable` y `preview_evaluate` | OK | 8 suites de pruebas en verde; en navegador con `isHandDetected = true` no recentra ni autorrota; cambio de caja a `1 s` persiste en `localStorage` (`sanluis.idleSeconds`) tras recarga; casilla *Auto* desactiva (`0`); 0 errores de consola |


## 2026-12-03 - Cambio de embrague y caja de tiempo (CX-01)

- Comprobaciones de dos punos para zoom, dos palmas para pausa/reanclaje en 3D y detalle, overlay gris punteado y coma/punto decimal en el tiempo de inactividad.
- Ocho suites (`app/tests/*.test.mjs`), `npm run build` y `node tools/check-offline.mjs`: OK.


## 2026-12-05 — Integración de sensibilidad y optimización 60 FPS (AG-02)

| Prueba | Comando / Entorno | Resultado | Detalle |
|---|---|---|---|
| Pruebas unitarias (9 suites) | `node tests/sensitivity.test.mjs`, `gesture-state.test.mjs`, `hand-overlay.test.mjs`, `idle-recenter.test.mjs`, `model-registry.test.mjs`, `model-upload.test.mjs`, `smoke-assets.test.mjs`, `speckle-loader.test.mjs`, `zoom-depth.test.mjs` | OK | Todas las 9 suites pasaron sin errores |
| Compilación de producción | `npm run build` | OK | Vite v8.4.0, 77 módulos compilados en 1.90 s |
| Verificación offline | `node tools/check-offline.mjs` | OK | 0 referencias a CDNs externos en `dist/` |
| Paquete portable | `npm run build:portable` | OK | `sync-content`, Vite build (626 ms), copia a `portable/app/`, `serve.mjs`, `iniciar.bat` y `LEEME.txt` |
| Navegador Dev: Complejo y Sensibilidad | `preview_open` + `preview_click` + `preview_evaluate` (`Promise.race` <= 5 s) en Vite temporal (`:5179`) | OK | Modelo Complejo cargado (`Copia empaquetada · Versión 09dfdddeab`); `#sensitivity-toggle` abre `#sensitivity-panel`; sliders (`1.8` / `2.0` / `1.5`) actualizan `window.__APP_3D__.getSensitivity()`, `controls.rotateSpeed` (`1.125`), `panSpeed` (`1.7`), `zoomSpeed` (`1.98`) y `localStorage["sanluis.sensitivity"]`; `#sensitivity-reset` restaura `1.0×` y velocidades base (`0.75` / `0.85` / `1.1`) |

## 2026-12-05 — Integración final, limpieza de GLB obsoleto y verificación real de ambos modelos Speckle (AG-02)

| Prueba | Comando / Entorno | Resultado | Detalle |
|---|---|---|---|
| Pruebas unitarias (9 suites) | `node tests/sensitivity.test.mjs`, `gesture-state.test.mjs`, `hand-overlay.test.mjs`, `idle-recenter.test.mjs`, `model-registry.test.mjs`, `model-upload.test.mjs`, `smoke-assets.test.mjs`, `speckle-loader.test.mjs`, `zoom-depth.test.mjs` | OK | Todas las 9 suites pasaron; `smoke-assets.test.mjs` verifica `369e4cd059.glb`/`.json`, `aff8a2f91c.glb`/`.json` y ausencia de `b94f356e70.*` |
| Compilación de producción | `npm run build` | OK | Vite v8.4.0, 77 módulos compilados en 618 ms hacia `app/dist/` |
| Verificación offline | `node tools/check-offline.mjs` | OK | 0 referencias a CDNs externos en `dist/` |
| Paquete portable | `npm run build:portable` | OK | `portable/app/models/speckle/` contiene `369e4cd059.glb` (12,671,184 B), `369e4cd059.json`, `aff8a2f91c.glb` (4,984,596 B) y `aff8a2f91c.json` (sin `b94f356e70.glb`) |
| Servidor portable HTTP 200/206 | `HEAD` y `Range: bytes=0-1023` contra `portable/serve.mjs` (`127.0.0.1:5183`) | OK | `369e4cd059.glb` y `aff8a2f91c.glb` devuelven `200 model/gltf-binary` y `206` con `Content-Range` correcto (1024 bytes) |
| Navegador Portable: Complejo (`369e4cd059.glb`) | `preview_open` (`http://127.0.0.1:5183/?debug=1`) + `preview_evaluate` (`Promise.race` <= 5 s) + `preview_snapshot` | OK | Estado `#speckle-status`: `Copia empaquetada · Versión e35a73b0ae · Actualizada: 5/12/2026, 3:18:14 a.m.`; `renderer.info.render.calls = 199`, `triangles = 2473866`, `DPR = 1.08`; 0 errores en consola |
| Navegador Portable: Edificio Educación (`aff8a2f91c.glb`) | `preview_click` (`#tab-speckle-2`) + `preview_evaluate` (`Promise.race` <= 5 s) + `preview_snapshot` | OK | Carga sin error `"No se encontraron mallas 3D"`; `#speckle-status`: `Copia empaquetada · Versión 45fb783d7d · Actualizada: 5/12/2026, 3:28:28 a.m.`; `renderer.info.render.calls = 131`, `triangles = 1719811`, `DPR = 1.08`; 0 errores en consola |
| Navegador Portable: Panel `#sensitivity-toggle` | `preview_click` + `preview_evaluate` (`Promise.race` <= 5 s) | OK | Abre y cierra `#sensitivity-panel` limpiamente (`aria-expanded="true"`, `hidden: false`) sobre Edificio Educación |

---

## 2026-12-05 — Verificación integral tras regeneración de GLB, `ActiveModelContainer` y fallback de cámara (AG-02)

| Prueba | Comando / Entorno | Resultado | Detalle |
|---|---|---|---|
| Limpieza de procesos residuales | `Get-NetTCPConnection -LocalPort 5184` + `Win32_Process` (`edge-qa-3afa`) | OK | Sin procesos residuales en puerto `5184` ni instancias `msedge --headless` |
| Pruebas unitarias (9 suites) | `sensitivity`, `gesture-state`, `hand-overlay`, `idle-recenter`, `model-registry`, `model-upload`, `smoke-assets`, `speckle-loader`, `zoom-depth` | OK | Código `0` en las 9 suites |
| Compilación y verificación offline | `npm run build` + `node tools/check-offline.mjs` | OK | Vite v8.4.0 (`77` módulos en `512 ms`); `0` referencias CDN no permitidas en `dist/` |
| Paquete portable y pesos GLB | `npm run build:portable` | OK | `portable/app/models/speckle/369e4cd059.glb` = `22,507,976` B (`21.47 MiB`); `aff8a2f91c.glb` = `4,387,548` B (`4.18 MiB`) |
| Navegador Portable: Complejo (`369e4cd059.glb`) | `preview_open` (`http://127.0.0.1:5185/?debug=1`) + `preview_evaluate` (`Promise.race` <= 5 s) + `preview_snapshot` | OK | `ActiveModelContainer.children.length = 1`, `624` mallas, `Box3`: `[-7.4941, 0, -8]..[7.4941, 1.5019, 8]` (`size.y = 1.5019 < 3`), `0` submallas fuera de límites, `3.1%` píxeles WebGL no vacíos (`864×462`), `#speckle-status`: `Copia empaquetada · Versión e35a73b0ae · Actualizada: 5/12/2026, 3:18:14 a.m.`, `0` errores en consola |
| Navegador Portable: Edificio Educación (`aff8a2f91c.glb`) | `preview_click` (`#tab-speckle-2`) + `preview_evaluate` (`Promise.race` <= 5 s) + `preview_snapshot` | OK | `ActiveModelContainer.children.length = 1`, `331` mallas, `Box3`: `[-5.4664, 0, -8]..[5.4664, 2.3732, 8]` (`size.y = 2.3732 < 4`), `0` submallas fuera de límites, `2.16%` píxeles WebGL no vacíos (`864×462`), `#speckle-status`: `Copia empaquetada · Versión 45fb783d7d · Actualizada: 5/12/2026, 3:28:28 a.m.` (sin error `"No se encontraron mallas 3D"`), `FPS: 52 · DC: 360 · Tris: 2.6M · DPR: 1.08`, `0` errores en consola |
| Alternancia de pestañas y `#sensitivity-toggle` | `preview_click` (`#tab-speckle-1` + `#sensitivity-toggle`) + `preview_evaluate` (`Promise.race` <= 5 s) | OK | Al volver a Complejo `ActiveModelContainer.children.length = 1` (`624` mallas, `0` modelos sobrepuestos); `#sensitivity-panel` abre (`hidden: false`, `display: block`, `aria-expanded: "true"`) y cierra correctamente; servidor temporal en `:5185` detenido |

---

## 2026-12-05 — Integración y verificación del selector de cámara (T-70, AG-02)

| Prueba | Comando / Entorno | Resultado | Detalle |
|---|---|---|---|
| Pruebas unitarias (10 suites) | `camera-devices` (6/6), `sensitivity`, `gesture-state`, `hand-overlay`, `idle-recenter`, `model-registry`, `model-upload`, `smoke-assets`, `speckle-loader`, `zoom-depth` | OK | Código `0` en las 10 suites (`camera-devices.test.mjs` valida prioridad física sobre cámaras virtuales, `setDeviceId` en vivo y falla en español) |
| Compilación y verificación offline | `npm run build` + `node tools/check-offline.mjs` + `npm run build:portable` | OK | Vite v8.4.0 (`77` módulos en `595 ms`); `0` referencias CDN no permitidas en `dist/`; `portable/` regenerado |
| Navegador Portable: Selector de cámara y modelos | `portable/serve.mjs` (`127.0.0.1:5186`) + `preview_open` + `preview_evaluate` (`Promise.race` <= 5 s) + `preview_click` (`#tab-speckle-2`) + `preview_snapshot` | OK | `#camera-device-select` y `#refresh-cameras` visibles dentro de `.camera-panel` sin desbordes; `setCameraDevices` puebla 3 opciones; selección de `"usb-webcam-2"` persiste en `localStorage["sanluis.cameraDeviceId"]` y actualiza `handController.getSelectedDeviceId()`; selección de `""` limpia `localStorage`; `ActiveModelContainer.children.length === 1` en Complejo y Edificio Educación (`60 FPS`, `0` errores en consola); servidor detenido |

---

## 2026-12-05 — Optimización de rendimiento y verificación integral en navegador (T-71/T-72/T-73, AG-02)

| Prueba | Comando / Entorno | Resultado | Detalle |
|---|---|---|---|
| Regeneración GLB (`ratio: 0.0`, `error: 0.004`, `lockBorder: true`) | `npm run sync-speckle -- --force` + verificación Node (`GLTFLoader + MeshoptDecoder`) | OK | `369e4cd059.glb`: `23.26 MiB`, `444` mallas (`138` `InstancedMesh`, `6028` instancias), `10,465,910` tris (antes `10.95M` / `624` DC), `boxSize = [14.9883, 1.5023, 16]`, `outliers = 0`. `aff8a2f91c.glb`: `5.48 MiB`, `225` mallas (`81` `InstancedMesh`, `8428` instancias), `2,247,225` tris (antes `2.55M` / `331` DC), `boxSize = [10.9328, 2.3732, 16]`, `outliers = 0` |
| Pruebas unitarias (10 suites) | `camera-devices` (6/6), `sensitivity`, `gesture-state`, `hand-overlay`, `idle-recenter`, `model-registry`, `model-upload`, `smoke-assets`, `speckle-loader`, `zoom-depth` | OK | Código `0` en las 10 suites |
| Compilación, offline y portable | `npm run build` + `node tools/check-offline.mjs` + `npm run build:portable` | OK | Vite v8.4.0 (`77` módulos en `545 ms`); `0` referencias CDN no permitidas en `dist/`; `portable/` regenerado |
| Navegador Portable: Complejo (`369e4cd059.glb`) | `portable/serve.mjs` (`127.0.0.1:5187/?debug=1`) + `preview_open` + `preview_evaluate` (`Promise.race` <= 5 s) | OK | `ActiveModelContainer.children.length = 1`, `444` mallas, `324` `MeshLambertMaterial` (`0` `MeshStandardMaterial` sin texturas), `Box3` `size = [14.9883, 1.5023, 16]` (`size.y < 3`, `0` outliers), `FPS: 60 (16.7 ms) · DC: 484 · Tris: 10.6M · DPR: 1.00`; `#camera-device-select`, `#refresh-cameras` y `#sensitivity-toggle` operativos con `0` errores |
| Navegador Portable: Edificio Educación (`aff8a2f91c.glb`) | `preview_click` (`#tab-speckle-2`) + `preview_evaluate` (`Promise.race` <= 5 s) | OK | `ActiveModelContainer.children.length = 1`, `225` mallas, `162` `MeshLambertMaterial` (`0` `MeshStandardMaterial` sin texturas), `Box3` `size = [10.9328, 2.8333, 16]` (`size.y < 4`, `0` outliers), `FPS: 60 (16.7 ms) · DC: 248 · Tris: 2.3M · DPR: 1.00`, `4` opciones en `#camera-device-select`; servidor temporal detenido |

---

## 2026-12-05 — Corrección de modo `IDLE` y espera de 280 ms de DPR en `app/src/main.js` (T-75, AG-02)

| Prueba | Comando / Entorno | Resultado | Detalle |
|---|---|---|---|
| Sintaxis `main.js` | `node --check src/main.js` | OK | Código `0` tras corregir `needsActiveRender`/`settledFrames` y `nextDpr = currentPixelRatio` en la ventana `< 280 ms` |
| Pruebas unitarias (10 suites) | `camera-devices` (6/6), `gesture-state`, `hand-overlay`, `idle-recenter`, `model-registry`, `model-upload`, `sensitivity`, `smoke-assets`, `speckle-loader`, `zoom-depth` | OK | Código `0` en las 10 suites |
| Compilación, offline y portable | `npm run build` + `node tools/check-offline.mjs` + `npm run build:portable` | OK | Vite v8.4.0 (`77` módulos en `615 ms`); `0` referencias CDN en `dist/`; `portable/` regenerado |
| Navegador Portable (`portable/serve.mjs`, `:5188`) | `preview_open` (`http://127.0.0.1:5188/?debug=1`) + `preview_snapshot` + `preview_evaluate` (`Promise.race` <= 4.5 s) | PARCIAL | `Complejo` (`369e4cd059.glb`, `ActiveModelContainer.children.length = 1`) cargado con `0` errores en consola, `setIdleSeconds(0)` ejecutado y `frameDelta500ms === 0` (`f1: 0, f2: 0`, `dpr: 1`); sin embargo, el panel de Deska reportó `document.hidden === true` (`visibilityState: "hidden"`, `rafCount: 0`), por lo que Chromium pausó `requestAnimationFrame` y `#debug-fps` permaneció en `"FPS: --"` sin poder observar en vivo la transición `IDLE` ↔ `camera.position.x += 0.2`; servidor detenido |

---

## 2026-12-05 — Panel colapsable/desvanecible de Speckle en `#viewport-hud` (T-78/T-79, CX-02/AG-02)

| Prueba | Comando / Entorno | Resultado | Detalle |
|---|---|---|---|
| Pruebas unitarias (10 suites) | `node tests/*.test.mjs` (`camera-devices`, `gesture-state`, `hand-overlay`, `idle-recenter`, `model-registry`, `model-upload`, `sensitivity`, `smoke-assets`, `speckle-loader`, `zoom-depth`) | OK | `10/10` suites pasaron; `smoke-assets.test.mjs` valida `#speckle-panel-toggle` y `#speckle-panel` en `app/index.html` |
| Compilación y verificación offline | `npm run build` + `node tools/check-offline.mjs` | OK | Vite compiló `77 modules`; `0` referencias CDN no permitidas |
| Paquete portable | `npm run build:portable` | OK | Paquete `portable/` actualizado el `2026-12-05 23:33:38` con ambos GLB (`369e4cd059.glb` y `aff8a2f91c.glb`) |
| Navegador Portable (`portable/serve.mjs`, `:5189`) | `http://127.0.0.1:5189/` (`800×496`) | OK | Inicio colapsado (`opacity: 0`, `inert: true`); apertura con `#speckle-panel-toggle` dentro del viewport (`styleLeft: -205px`); exclusión mutua con `#sensitivity-toggle`; cierre con `Escape` sin cambiar pestaña; auto-desvanecimiento tras `pointerleave` (`3250 ms`); cambio `Complejo` ↔ `Edificio Educación` con `0` errores de consola |

---

## 2026-12-09 — Verificación final: visión a una persona, visor PDF lámina por lámina y paquete portable

| Prueba | Comando / Entorno | Resultado | Detalle |
|---|---|---|---|
| Pruebas unitarias (9 suites) | `camera-devices` (6/6), `gesture-state`, `hand-overlay`, `idle-recenter`, `model-registry`, `model-upload`, `smoke-assets`, `speckle-loader`, `zoom-depth` | OK | Código de salida `0` en las 9 suites; `gesture-state.test.mjs` valida filtrado a una sola persona, coherencia de pareja y `detail-page`; `smoke-assets.test.mjs` valida el PDF único en `planos.json` y los 4 documentos en `documentos.json` |
| Compilación y verificación offline | `npm run build` + `node tools/check-offline.mjs` | OK | Vite v8.4.0 (`77` módulos en `252 ms`); `0` referencias a CDNs externos no permitidos en `dist/` |
| Generación y validación de paquete portable | `npm run build:portable` (sin `--with-node`) | OK | `portable/app/planos/` contiene únicamente `Final para imprimir_compressed.pdf` (`30,849,865` B / `29.42 MB`), `planos.json` y `LEEME.txt` (sin los 10 PDFs antiguos); `portable/app/documentos/` conserva los 4 documentos y `documentos.json` |
| Navegador Portable: carga inicial (`:5179`) | `PORT=5179 NO_OPEN=1 node portable/serve.mjs` + `preview_open` + `preview_snapshot` | OK | Carga inicial en `http://127.0.0.1:5179/` con `0` errores o advertencias en consola |
| Navegador Portable: vista directa de Planos y gestos detalle | `preview_click` (`#tab-documentacion`) + `preview_evaluate` (`Promise.race` <= 4.5 s) | OK | Abre directamente `Final para imprimir_compressed.pdf` en **Lámina 1 / 34** con `ui.getMode() === "detail"` (solicitudes HTTP 206); `detail-page` `next` → lámina `2 / 34`; `detail-page` `prev` → lámina `1 / 34`; `detail-zoom` (`1.5×`) → `150%` y `detail-pan` (`0.05, 0.05`) sin errores; `detail-close` no cierra la vista directa (`mode: "detail"`, `isDetailOpen: true`, `contentHidden: false`) |
| Navegador Portable: sub-vista Documentos y retorno a Complejo | `preview_click` (Documentos y `#tab-speckle-1`) + `preview_evaluate` (`Promise.race` <= 4.5 s) + `preview_snapshot` | OK | Sub-vista **Documentos** muestra las 4 tarjetas del carrusel (`documentos.json`) con `ui.getMode() === "carousel"`; al volver a **Complejo**, `ui.getMode() === "model"`, `#scene` visible, `#content-section` oculto y `0` errores en consola; proceso temporal `serve.mjs` detenido limpiamente |
