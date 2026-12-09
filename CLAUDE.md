# CLAUDE.md — Web de presentación del Centro Comunitario San Luis

## Estado actual (actualizado 2026-12-09)

- **Qué funciona:**
  - Visor 3D con cuatro pestañas: **Complejo** (Speckle, entrada 1 de `app/public/models/speckle.json` -> `369e4cd059` con copia empaquetada `app/public/models/speckle/369e4cd059.glb` de 23.26 MiB, IndexedDB `IDB_VERSION = 2` stale-while-revalidate y botón *Buscar actualización*), **Edificio Educación** (Speckle, entrada 2 de `speckle.json` -> `aff8a2f91c` con copia empaquetada `app/public/models/speckle/aff8a2f91c.glb` de 5.48 MiB y decodificación SGEO compatible con unidades `6 = ft`), **Subir modelo** (FBX/GLB/GLTF manual de respaldo; botón *Cargar FBX manual* desde Speckle en caso de error) y **Planos y documentos**: la sub-vista **Planos** abre directamente el visor PDF lámina por lámina (`pdfjs-dist` local) sobre el compendio único `app/public/planos/Final para imprimir_compressed.pdf` (34 láminas, 29.42 MB, re-render nítido en zoom `1×–8×`, rueda/arrastre y sin cierre por `detail-close`), mientras la sub-vista **Documentos** mantiene el carrusel 3D con los 4 documentos de `app/public/documentos/documentos.json`. Cada pestaña Speckle incluye el botón compacto `#speckle-panel-toggle` ("Link Speckle") en `#viewport-hud`, detrás del cual se oculta y desvanece suavemente la tarjeta editable para pegar/cambiar el vínculo al vuelo (validado con `parseSpeckleUrl`, persistente en `localStorage` bajo `sanluis.speckle.url.<key>` con prioridad sobre `speckle.json` y `embedToken` protegido, y botón *Restablecer*), con apertura/cierre animado, auto-desvanecimiento tras inactividad o carga, cierre por clic exterior o `Escape`, exclusión mutua con `#sensitivity-panel` y apertura automática ante error o vínculo sin configurar.
  - Rendimiento y controles de cámara: sliders de sensibilidad independientes (`#sensitivity-toggle`, `sanluis.sensitivity`) para rotación, desplazamiento y zoom (mouse y gestos), materiales sólidos sin texturas convertidos a `MeshLambertMaterial`/`MeshPhongMaterial` (`INSTANCE_MERGE_THRESHOLD = 16` en `speckle-loader.js`), raycast de zoom limitado a 6 mallas pequeñas precalculadas con `Box3`, captura `320×240` ideal (máx `640×480` a 30 fps) para MediaPipe, caché de `cssMirrored` y batch de articulaciones en `hand-overlay.js`, render WebGL bajo demanda en reposo (`settledFrames`) con DPR adaptativo con histéresis en `main.js`, pausa automática del render WebGL fuera del visor 3D y barra de métricas `FPS / DC / Tris / DPR` con `?debug=1`.
  - Se retiró la pestaña *Modelo* y los GLB/FBX de ejemplo anteriores se movieron a `app/legacy-models/`.
  - Gestos 3D y bloqueo a una sola persona: MediaPipe detecta hasta `NUM_HANDS = 4` y `gesture-state.js` fija automáticamente al operador más cercano (`MIN_PALM_SIZE = 0.055`, coherencia de pareja por relación de tamaño `>= 0.65`, lateralidad opuesta y separación acotada, con gracia de bloqueo de operador de `1.0 s`). Mano abierta + mover = rotar; puño cerrado + mover = desplazar (curvatura de 4 dedos, pulgar ignorado, histéresis de 3 frames); dos puños cerrados separándose/juntándose = zoom por movimiento hacia el punto medio con distancia medida desde landmarks estables de muñeca/base de palma, sin pan a dos manos; dos palmas abiertas = pausa de zoom (estado "zoom-paused", overlay gris punteado "Zoom en pausa") y reanclaje sin saltos al volver a cerrar ambos puños.
  - Carrusel y modo detalle: swipe recalibrado en carrusel (1 evento = 1 tarjeta, cooldown de 600 ms); modo `"detail"` en `hand-controls.js` que emite `detail-page` (`"next"`/`"prev"` al deslizar palma abierta), `detail-pan`, `detail-zoom` y `detail-close` hacia el visor de planos/PDF (la vista directa de Planos ignora `detail-close`).
  - Calibración: `ZOOM_SENSITIVITY = 0.65`, `ZOOM_OUT_GAIN = 1.5` (alejar ~2.3× más rápido con retorno del target al centro), `PAN_GAIN = 6.75` (antes 2.7, proporcional a la distancia), zona muerta 0.004; palmas duplicadas <0.08, handedness mínimo 0.60; histéresis 3 frames para entrar a dos manos y 4 para salir.
  - Ciclo de inactividad configurable (por defecto 2 s, `IDLE_RECENTER_MS = 2000`, persistente en `localStorage` bajo `sanluis.idleSeconds`; `0` o desmarcar *Auto* lo desactiva): el conteo solo corre cuando no se detecta ninguna mano (tras la gracia de 300 ms) ni hay interacción mouse/rueda/touch/teclado; cualquier mano detectada reinicia el contador y cancela recentrado/autorrotación de inmediato. Al cumplirse ejecuta recentrado suave (1 s) y al concluir activa autorrotación (`speed = 0.6`); inhibido en modos `carousel`/`detail`.
  - La caja "Centrar y girar tras" es un campo de texto con `inputmode="decimal"`; acepta coma o punto y aplica con Enter/blur, normaliza 0.5-60 s (0 desactiva), conserva Auto y guarda `sanluis.idleSeconds`.
  - Zoom profundo con `minDistance = max(0.05, radio × 0.002)` y dolly-through al llegar al límite para entrar al edificio.
  - Cargador para archivos locales sin red ni guardado; interfaz azul/naranja, `portable/LEEME.txt` actualizado y aplicación 100% offline (con excepción de `app.speckle.systems` para sincronización Speckle cuando hay red).
- **Pendiente:** prueba con webcam física real; verificación visual en navegador y video demostrativo I5.2 a cargo del usuario.

### Mapa de archivos de `app/` y propiedad por agente

- **AG-02 (Ingeniero de interacción, interfaz y portabilidad):**
  - `app/vite.config.js` (`base: "./"`, `resolve: { dedupe: ["three"] }`)
  - `app/src/main.js` (escena, contenedor único `ActiveModelContainer`, integración de pestañas Speckle, liberación de cámara en `pagehide`/`beforeunload`, carga de sesión, `idleRecenterTimer` y autorrotación)
  - `app/src/ui.js` (cuatro pestañas: Complejo, Modelo 2, Subir modelo y Planos y documentos; visor PDF con `pdfjs-dist` local, zoom 1×–8×, estado Speckle y guía)
  - `app/src/ascii-fx.js` (efectos ASCII: fondo ondulante, muestreo de logo, decodificación de texto y barra de terminal)
  - `app/src/carousel.js` (carrusel 3D cilíndrico para planos y documentos)
  - `app/index.html` y `app/src/styles.css` (marcado y estilos)
  - `app/src/camera-controls.js` (OrbitControls, transiciones suaves, `recenter`, `IDLE_RECENTER_MS` y framing)
  - `app/src/idle-recenter.js` (temporizador determinista de inactividad para recentrado)
  - `app/src/model-selector.js` (normalización y helpers de modelos)
  - `app/tools/build-portable.mjs`, `portable/**` (generación y servidor del paquete portable incluyendo `speckle.json`, `models/speckle/` y `LEEME.txt`)
  - `app/tools/check-offline.mjs` (verificación de ausencia de CDN)
  - `app/tests/smoke-assets.test.mjs`, `app/tests/idle-recenter.test.mjs`
- **AG-01 (Ingeniero 3D, visión y assets):**
  - `app/src/model-loader.js` (carga local `loadModelFromFile` y respaldo)
  - `app/src/speckle-loader.js` (Parquet/SGEO de Speckle sin `bakeSmallInstancedMeshes`, grupos instanciados/fusionados, IndexedDB `IDB_VERSION = 2` y GLB local Meshopt)
  - `app/tools/sync-speckle.mjs` (sincronización multi-modelo desde `app/public/models/speckle.json` hacia `models/speckle/<modelId>.glb` y `<modelId>.json`; `--compress-only` optimiza copia local)
  - `app/public/models/speckle.json` y `app/public/models/speckle/` (registro de pestañas Speckle y respaldos GLB Meshopt; archivos >50 MB ignorados por Git, incluidos en portable)
  - `app/legacy-models/` (modelos FBX/GLB de ejemplo archivados fuera de `public/`)
  - `app/src/hand-controls.js` (controlador MediaPipe `numHands: 4` a 25 ms con bloqueo a una sola persona, selector de cámara con prioridad automática a webcams físicas sobre Enlace Móvil/cámaras virtuales, cambio en vivo sin recrear `HandLandmarker`, fallback multi-dispositivo `videoinput` ante `NotReadableError`/`Could not start video source`, modos `model`/`carousel`/`detail`, embrague de zoom con `zoom-paused` y zoom por Raycaster hacia el punto medio)
  - `app/src/gesture-state.js` (máquina de estados de gestos a 1 y 2 manos, bloqueo de operador único con `MIN_PALM_SIZE` y gracia `1.0 s`, embrague de zoom, swipe recalibrado 600 ms, modo `detail` con `detail-page`/`detail-pan`/`detail-zoom`/`detail-close`, filtro One Euro, gracia 300 ms, reentrada sin saltos y protección NaN)
  - `app/src/hand-overlay.js` (renderizado 2D de 1 o 2 manos y línea naranja entre palmas en zoom)
  - `app/tools/setup-assets.mjs` (descarga de modelos/WASM de MediaPipe)
  - `app/tools/convert-models.mjs` (pipeline FBX -> GLB Meshopt, soporte `--only <key>`)
  - `app/tools/verify-originals.mjs` (hashes SHA-256 de FBX originales)
  - `app/tools/sync-content.mjs` (sincronización de planos/documentos y detección >50 MB)
  - `app/tests/camera-devices.test.mjs`, `app/tests/gesture-state.test.mjs`, `app/tests/hand-overlay.test.mjs`, `app/tests/model-registry.test.mjs`, `app/tests/model-upload.test.mjs`, `app/tests/speckle-loader.test.mjs`, `app/tests/zoom-depth.test.mjs`
- **CX-01 y CX-02:** Solo intervienen cuando el orquestador `CL-01` lo indique explícitamente.
- **Orquestación:** El orquestador `CL-01` (Claude) solo planifica y delega; Antigravity tiene prioridad para tareas complejas y de red; Codex solo hace lo necesario (no tiene red). *Nota: La cuenta "Antigravity agotó la cuota de Gemini el 2026-12-01 y "Antigravity 2" tiene la sesión vencida.*

### Contratos de API entre módulos

- `createHandController({ video, camera, controls, onStatus, overlayCanvas, onGesture, deviceId, onCamerasChange })`:
  - Retorna: `{ start(), stop(), isRunning(), update(dt), setObject(obj), isHandDetected(), setMode(mode), getMode(), dispatchGesture(g), getVideoDevices(), probeVideoDevices(), getSelectedDeviceId(), getActiveDeviceId(), setDeviceId(nextDeviceId, { restartIfRunning }), dispose() }`.
  - `onStatus`: callback que recibe `{ state, message }` con estados: `"idle" | "loading" | "no-hand" | "rotating" | "panning" | "zooming" | "zoom-paused" | "carousel" | "error"`.
  - `onGesture`: callback que emite `{ type: "swipe", direction: "left" | "right" }`, `{ type: "pinch-tap" }`, `{ type: "detail-page", direction: "next" | "prev" }`, `{ type: "detail-pan", dx, dy }`, `{ type: "detail-zoom", factor, centerX, centerY }` y `{ type: "detail-close" }`.
  - `setMode(mode)`: fija `"model"`, `"carousel"` o `"detail"`. En `"carousel"` y `"detail"` no mueve la cámara ni activa autorrotación.
- `initUI({ models, speckleModels, initialModelKey, onSelectModel, onLoadFile, onLoadSpeckle, onStartCamera, onSelectCameraDevice, onRefreshCameras, onResetCamera, onReturnToModel, onSectionChange, onDetailChange })`:
  - `onLoadSpeckle(url, { staleWhileRevalidate, checkUpdate })` carga copia local inmediata y solicita versión reciente en segundo plano; `setSpeckleStatus({ state, source, versionId, updatedAt, message, progress })` actualiza estado/progreso.
  - Retorna: `{ setActiveModel(key), setModels(list, activeKey), getModels(), setLoading(progress), setSpeckleStatus(...), setHandStatus({ state, message }), setCameraActive(bool), setCameraLoading(bool), setCameraDevices(devices, selectedDeviceId, activeDeviceId), setCameraRefreshLoading(loading), showError(msg, opts), clearError(opts), showSection(section), nextCarousel(), prevCarousel(), openCurrentCarousel(), closeDetail(), nextDetailPage(), prevDetailPage(), goToDetailPage(page), getDetailPageInfo(), panDetail(dx, dy), zoomDetail(factor, cx, cy), isDetailOpen(), getMode() }`.
- `loadSpeckleLocalCopy(url)` carga IndexedDB o el GLB empaquetado sin red; `loadSpeckleModel(url, { onProgress, preferCache, signal, latestVersion })` carga Parquet en vivo con Meshopt para el GLB local y persiste datos serializables en IndexedDB.
- `app/src/speckle-loader.js`: exports `parseSpeckleUrl`, `argbToColorAndAlpha`, `unitScaleFactor`, `triangulateSpeckleFaces`, `decodeSgeoMesh`, `getLatestSpeckleVersion`, `loadSpeckleLocalCopy`, `loadSpeckleModel` y `disposeSpeckleModel`.
- `getModelRegistry({ registryUrl, baseUrl, fetchImpl, forceReload })` / `clearModelRegistryCache()`:
  - Lee, valida, ordena por `orden` y almacena en caché `app/public/models/modelos.json` (con respaldo interno si falla la lectura) y sincroniza `MODEL_CONFIGS`.
- `loadModel(key, { onProgress, configOverride, registryOptions })` / `disposeModel(object3d)`:
  - Resuelve `key` contra `getModelRegistry()`, carga el GLB optimizado con Meshopt y, si falla, recurre al FBX. Normaliza eje vertical (`upAxis: "z"` -> Y-UP), centra en origen y apoya en Y=0.
- `loadModelFromFile(file, { onProgress, upAxis })` → `Promise<{ object3d, format, name }>`: abre FBX/GLB/GLTF desde un `File` local, sin red ni persistencia.
- Registro `app/public/models/speckle.json`:
  - Formato: `[{ "key": string, "nombre": string, "url": string, "orden": number }]` (las entradas 1 y 2 alimentan las pestañas *Complejo* y *Modelo 2*).
- Descriptores `documentos.json` y `planos.json`:
  - Formato: `[{ "titulo": string, "archivo": string, "tipo": "pdf" | "imagen", "tamanoMB": number }]`.

### Comandos de trabajo (desde `app/`)

```bash
cd app
npm run dev              # Servidor de desarrollo Vite en http://localhost:5173/
npm run setup            # Descarga binarios WASM y modelo task de MediaPipe
npm run sync-content     # Sincroniza planos/documentos desde carpetas raíz y genera JSONs
npm run sync-speckle     # Sincroniza los modelos de speckle.json y genera GLB/JSON de respaldo
node tools/sync-speckle.mjs --compress-only # Recomprime los GLB locales existentes con Meshopt
npm run convert-models   # Convierte modelos de modelos.json a GLB Meshopt
node tools/convert-models.mjs --only <key> # Convierte/actualiza únicamente el modelo <key>
npm run build            # Compilación de producción con Vite hacia app/dist/
npm run build:portable   # Ejecuta sync-content, build y genera el paquete portable/
node tools/check-offline.mjs      # Verifica 0 dependencias externas o CDNs en dist/
node tests/camera-devices.test.mjs # Pruebas unitarias de selector de cámara y prioridad física/virtual
node tests/gesture-state.test.mjs # Pruebas unitarias de gestos (1 y 2 manos), zoom anclado y reentrada
node tests/hand-overlay.test.mjs  # Pruebas unitarias del overlay de landmarks (1 y 2 manos)
node tests/idle-recenter.test.mjs # Pruebas unitarias del temporizador de recentrado automático
node tests/model-registry.test.mjs # Pruebas unitarias de modelos.json y convert-models
node tests/model-upload.test.mjs # Pruebas de carga local FBX/GLB/GLTF
node tests/smoke-assets.test.mjs  # Prueba de humo de JSONs, rutas URI y activos locales
node tests/speckle-loader.test.mjs # Pruebas unitarias de speckle-loader
node tests/zoom-depth.test.mjs    # Pruebas de zoom profundo y dolly-through
```

### Agregar o cambiar un vínculo de Speckle

- **Opción rápida (desde la app en el navegador, persistente por navegador):**
  1. En la pestaña **Complejo** o **Modelo 2**, pegar el nuevo vínculo de Speckle (con o sin `?embedToken=`) en la caja de texto superior y pulsar **Cargar link** (o `Enter`).
  2. El vínculo se valida con `parseSpeckleUrl`, se guarda en `localStorage` (`sanluis.speckle.url.<key>`) con prioridad sobre `speckle.json` al recargar la página y descarga/cachea el modelo en IndexedDB.
  3. Pulsar **Restablecer** borra la entrada de `localStorage` y vuelve al vínculo configurado en `app/public/models/speckle.json`.
  4. *Nota:* el navegador no puede escribir archivos locales; para incluir el nuevo modelo en el paquete portable sin conexión hay que usar la opción permanente.

- **Opción permanente (en `speckle.json` + respaldo GLB offline para el paquete portable):**
  1. **Editar `app/public/models/speckle.json`:** actualizar o agregar la entrada (`key`, `nombre`, `url` con `embedToken` si aplica, y `orden`). Las dos primeras entradas alimentan las pestañas principales (`Complejo` y `Modelo 2`).
  2. **Sincronizar el respaldo local offline (desde `app/`):** ejecutar `npm run sync-speckle` (o `node tools/sync-speckle.mjs --only <key>`) para descargar el modelo desde Speckle, comprimirlo con Meshopt y generar `app/public/models/speckle/<modelId>.glb` y `<modelId>.json`.
  3. **Publicar cambios:** recargar en `npm run dev` o ejecutar `npm run build:portable` para actualizar `portable/app/`.

### Reglas operativas

1. **Modelos:** En producción se usan modelos Speckle con respaldo GLB Meshopt (`app/public/models/speckle/<modelId>.glb`); los FBX originales y los ejemplos de `app/legacy-models/` se mantienen intactos como respaldo.
2. **Límites de Git:** Ni los FBX originales (>90 MB) ni archivos de documentación >50 MB se agregan a Git (excluidos en `.gitignore`). Sin embargo, el script `build:portable` sí los incluye en el paquete portable para funcionamiento autónomo.
3. **Cero CDN:** Recursos funcionales JS, CSS, WASM y modelos de visión son locales; excepción de las pestañas Speckle, que consultan `app.speckle.systems` cuando hay conexión. `odml.pa.googleapis.com/v1/log` solo aparece como URL interna de telemetría de MediaPipe y no ejecuta solicitudes funcionales. `check-offline.mjs` permite esos dos hosts exactos; cualquier otro dominio externo falla. `base: "./"` en Vite para portabilidad absoluta.
4. **Pruebas en navegador:** Cualquier evaluación o espera de promesas en `preview_evaluate` debe envolverse estrictamente en `Promise.race` con timeout de 5 s como máximo para evitar bloqueos del harness.

---

## Objetivo del proyecto

Desarrollar una aplicación web local, ligera y funcional para presentar el Centro Comunitario San Luis.

La aplicación permite:
- Cargar y visualizar el complejo completo desde Speckle (con respaldo GLB local offline) y modelos adicionales en una segunda pestaña configurable.
- Rotación por mouse y por gestos con una mano abierta (MediaPipe), y desplazamiento (pan) con puño cerrado de una mano.
- Zoom con dos puños cerrados hacia el punto medio y pausa con dos palmas abiertas (reanclaje sin saltos al volver a cerrar).
- Ciclo de inactividad: tras el tiempo configurado sin manos detectadas ni interacción (2 s por defecto, `sanluis.idleSeconds`), recentrado automático suave (1 s) seguido de autorrotación (`0.6`).
- Cuatro pestañas: Complejo (Speckle), Modelo 2 (Speckle), Subir modelo (archivos de sesión no persistentes) y Planos y documentos (carrusel combinado con visor PDF `pdfjs-dist` local, zoom 1×–8× y gestos en modo detalle).
- Navegación hacia planos y documentos arquitectónicos.
- Funcionamiento 100% sin conexión a internet (con sincronización opcional contra `app.speckle.systems` cuando hay red) y paquete portable para Windows.

## Modelos disponibles

| Pestaña / Modelo | Fuente principal | Respaldo local empaquetado |
|---|---|---|
| Complejo (`complejo`) | `app/public/models/speckle.json` (Speckle `369e4cd059`) | `app/public/models/speckle/369e4cd059.glb` (23.26 MiB) |
| Edificio Educación (`educacion`) | `app/public/models/speckle.json` (Speckle `aff8a2f91c`) | `app/public/models/speckle/aff8a2f91c.glb` (5.48 MiB) |
| Modelos de ejemplo anteriores | Archivados en `app/legacy-models/` (`complejo/`, `educacion/`) | Solo carga manual en pestaña *Subir modelo* |

No modificar ni renombrar los archivos FBX originales.
