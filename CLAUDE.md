# CLAUDE.md — Web de presentación del Centro Comunitario San Luis

## Estado actual (actualizado 2026-12-01)

- **Qué funciona:**
  - Visor 3D con pestaña **Modelo** (Complejo/Educación de ejemplo), pestaña **Subir modelo** (FBX/GLB/GLTF; selección o arrastre, apertura inmediata y lista de sesión no persistente) y **Planos y documentos** (carrusel combinado de 14 elementos).
  - Gestos 3D: mano abierta + mover = rotar; puño cerrado + mover = desplazar (curvatura de 4 dedos, pulgar ignorado, histéresis de 3 frames); dos manos separándose/juntándose = zoom por movimiento hacia el punto medio, sin pan a dos manos.
  - Calibración: ZOOM_SENSITIVITY = 0.65, zona muerta 0.004; palmas duplicadas <0.08, handedness mínimo 0.60; histéresis 3 frames para entrar a dos manos y 4 para salir.
  - Autorrotación tras 2 s sin movimiento (sin manos o mano quieta), velocidad 0.6; con cámara apagada solo actúa si el controlador de manos no está corriendo.
  - Cargador para archivos locales sin red ni guardado; interfaz azul/naranja y aplicación 100% offline.
- **Pendiente:** prueba con webcam física real; verificación visual en navegador y video demostrativo I5.2 a cargo del usuario.

### Mapa de archivos de `app/` y propiedad por agente

- **AG-02 (Ingeniero de interacción, interfaz y portabilidad):**
  - `app/public/models/modelos.json` (registro declarativo de modelos 3D disponibles)
  - `app/src/main.js` (escena, integración de pestañas, carga de sesión y autorrotación)
  - `app/src/ui.js` (tres pestañas, subida de modelos, carrusel combinado, estados y guía)
  - `app/src/ascii-fx.js` (efectos ASCII: fondo ondulante, muestreo de logo, decodificación de texto y barra de terminal)
  - `app/src/carousel.js` (carrusel 3D cilíndrico para planos y documentos)
  - `app/index.html` y `app/src/styles.css` (marcado y estilos, incluido scroll para >6 modelos)
  - `app/src/camera-controls.js` (OrbitControls, transiciones suaves y framing)
  - `app/src/model-selector.js` (selector dinámico y normalización de modelos)
  - `app/tools/build-portable.mjs`, `portable/**` (generación y servidor del paquete portable incluyendo `modelos.json`)
  - `app/tools/check-offline.mjs` (verificación de ausencia de CDN)
  - `app/tests/smoke-assets.test.mjs` (prueba de humo de descriptores JSON, rutas URI y activos locales)
  - Tarea C4.4 reasignada a AG-02.
- **AG-01 (Ingeniero 3D, visión y assets):**
  - `app/src/model-loader.js` (registro, rutas de activos y carga local `loadModelFromFile`)
  - `app/src/hand-controls.js` (controlador MediaPipe `numHands: 2` a 25 ms, zoom por Raycaster hacia el punto medio entre manos, ciclo start/stop resiliente)
  - `app/src/gesture-state.js` (máquina de estados de gestos a 1 y 2 manos, bloqueo dominante zoom/pan con histéresis, filtro One Euro, gracia 300 ms, reentrada sin saltos y protección NaN)
  - `app/src/hand-overlay.js` (renderizado 2D de 1 o 2 manos y línea naranja entre palmas en zoom)
  - `app/tools/setup-assets.mjs` (descarga de modelos/WASM de MediaPipe)
  - `app/tools/convert-models.mjs` (pipeline FBX -> GLB Meshopt basado en `modelos.json`, soporte `--only <key>`)
  - `app/tools/verify-originals.mjs` (hashes SHA-256 de FBX originales)
  - `app/tools/sync-content.mjs` (sincronización de planos/documentos y detección >50 MB)
  - `app/tests/gesture-state.test.mjs`, `app/tests/hand-overlay.test.mjs`, `app/tests/model-registry.test.mjs`, `app/tests/model-upload.test.mjs`
- **CX-01 y CX-02:** Solo intervienen cuando el orquestador `CL-01` lo indique explícitamente.
- **Orquestación:** El orquestador `CL-01` (Claude) solo planifica y delega; Antigravity tiene prioridad para tareas complejas y de red; Codex solo hace lo necesario (no tiene red). *Nota: La cuenta "Antigravity agotó la cuota de Gemini el 2026-12-01 y "Antigravity 2" tiene la sesión vencida.*

### Contratos de API entre módulos

- `createHandController({ video, camera, controls, onStatus, overlayCanvas, onGesture })`:
  - Retorna: `{ start(), stop(), isRunning(), update(dt), setObject(obj), isHandDetected(), setMode(mode), getMode(), dispatchGesture(g), dispose() }`.
  - `onStatus`: callback que recibe `{ state, message }` con estados: `"idle" | "loading" | "no-hand" | "rotating" | "panning" | "zooming" | "carousel" | "error"`.
  - `onGesture`: callback que emite `{ type: "swipe", direction: "left" | "right" }` y `{ type: "pinch-tap" }`.
  - `setMode(mode)`: fija `"model"` o `"carousel"`.
- `initUI({ models, initialModelKey, onSelectModel, onLoadFile, onStartCamera, onResetCamera, onReturnToModel, onSectionChange })`:
  - Retorna: `{ setActiveModel(key), setModels(list, activeKey), getModels(), setLoading(progress), setHandStatus({ state, message }), setCameraActive(bool), setCameraLoading(bool), showError(msg, opts), clearError(opts), showSection(section), nextCarousel(), prevCarousel(), openCurrentCarousel(), isDetailOpen(), getMode() }`.
- `getModelRegistry({ registryUrl, baseUrl, fetchImpl, forceReload })` / `clearModelRegistryCache()`:
  - Lee, valida, ordena por `orden` y almacena en caché `app/public/models/modelos.json` (con respaldo interno de `complejo` y `educacion` si falla la lectura) y sincroniza `MODEL_CONFIGS`.
- `loadModel(key, { onProgress, configOverride, registryOptions })` / `disposeModel(object3d)`:
  - Resuelve `key` contra `getModelRegistry()`, carga el GLB optimizado con Meshopt y, si falla, recurre al FBX. Normaliza eje vertical (`upAxis: "z"` -> Y-UP), centra en origen y apoya en Y=0.
- `loadModelFromFile(file, { onProgress, upAxis })` → `Promise<{ object3d, format, name }>`: abre FBX/GLB/GLTF desde un `File` local, sin red ni persistencia.
- Registro `app/public/models/modelos.json`:
  - Formato: `[{ "key": string, "nombre": string, "glb": string, "fbx": string, "origen": string, "orden": number, "upAxis"?: "z" | "y", "targetSize"?: number }]` (rutas `glb`/`fbx` relativas a `app/public/`, `origen` relativa a `app/`).
- Descriptores `documentos.json` y `planos.json`:
  - Formato: `[{ "titulo": string, "archivo": string, "tipo": "pdf" | "imagen", "tamanoMB": number }]`.

### Comandos de trabajo (desde `app/`)

```bash
cd app
npm run dev              # Servidor de desarrollo Vite en http://localhost:5173/
npm run setup            # Descarga binarios WASM y modelo task de MediaPipe
npm run sync-content     # Sincroniza planos/documentos desde carpetas raíz y genera JSONs
npm run convert-models   # Convierte todos los modelos de modelos.json a GLB Meshopt
node tools/convert-models.mjs --only <key> # Convierte/actualiza únicamente el modelo <key>
npm run build            # Compilación de producción con Vite hacia app/dist/
npm run build:portable   # Ejecuta sync-content, build y genera el paquete portable/
node tools/check-offline.mjs      # Verifica 0 dependencias externas o CDNs en dist/
node tests/gesture-state.test.mjs # Pruebas unitarias de gestos (1 y 2 manos), zoom anclado y reentrada
node tests/hand-overlay.test.mjs  # Pruebas unitarias del overlay de landmarks (1 y 2 manos)
node tests/model-registry.test.mjs # Pruebas unitarias de modelos.json y convert-models
node tests/model-upload.test.mjs # Pruebas de carga local FBX/GLB/GLTF
node tests/smoke-assets.test.mjs  # Prueba de humo de JSONs, rutas URI y activos locales
```

### Agregar o sustituir un modelo

1. **Copiar el FBX de origen** (sin tocar originales protegidos) en una carpeta fuente fuera de `dist/`, por ejemplo `fbx_edificio_educacion/NUEVO_MODELO.fbx`.
2. **Editar `app/public/models/modelos.json`:** añadir una entrada nueva o actualizar las rutas de una existente (`key`, `nombre`, `glb`, `fbx`, `origen`, `orden`).
3. **Convertir a GLB Meshopt (desde `app/`):** ejecutar `node tools/convert-models.mjs --only <key>` (añadir `--force` si se desea forzar reconversión).
4. **Publicar cambios:** recargar el navegador en `npm run dev` (el menú se actualiza solo) o ejecutar `npm run build:portable` para regenerar el paquete portable.

### Reglas operativas

1. **Modelos:** En producción se usan modelos GLB con compresión Meshopt (carga en ~70 ms); los FBX originales se mantienen intactos como respaldo.
2. **Límites de Git:** Ni los FBX originales (>90 MB) ni archivos de documentación >50 MB se agregan a Git (excluidos en `.gitignore`). Sin embargo, el script `build:portable` sí los incluye en el paquete portable para funcionamiento autónomo.
3. **Cero CDN:** Todos los recursos (JS, CSS, WASM, modelos de visión) son 100% locales; `base: "./"` en Vite para portabilidad absoluta.
4. **Pruebas en navegador:** Cualquier evaluación o espera de promesas en `preview_evaluate` debe envolverse estrictamente en `Promise.race` con timeout de 5 s como máximo para evitar bloqueos del harness.

---

## Objetivo del proyecto

Desarrollar una aplicación web local, ligera y funcional para presentar el Centro Comunitario San Luis.

La aplicación permite:
- Cargar y visualizar el complejo completo como maqueta general y el edificio de educación en detalle.
- Rotación por mouse y por gestos con una mano (MediaPipe).
- Zoom al separar o juntar dos manos hacia el punto medio y desplazamiento (pan) con dos manos moviéndose juntas.
- Autorrotación tras 2 segundos sin manos o con la mano quieta.
- Tres pestañas: Modelo, Subir modelo (archivos de sesión no persistentes) y Planos y documentos (carrusel combinado).
- Navegación hacia planos y documentos arquitectónicos.
- Funcionamiento 100% sin conexión a internet y paquete portable para Windows.

## Modelos disponibles

| Modelo | Archivo original | Ruta final |
|---|---|---|
| Complejo completo ligero | `fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx` | `app/public/models/complejo/centro_san_luis_complejo_v1.glb` (respaldo `.fbx`) |
| Edificio de educación detallado | `fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx` | `app/public/models/educacion/educacion_detalle_v1.glb` (respaldo `.fbx`) |

No modificar ni renombrar los archivos FBX originales.
