# AGENTS.md — Reglas para agentes de desarrollo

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
  - `app/src/ascii-fx.js` (efectos ASCII: fondo tenue, logo muestreado en tiempo real, decodificación scramble y barra de terminal)
  - `app/src/carousel.js` (carrusel 3D cilíndrico interactivo para planos y documentos)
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
  - `onStatus`: callback con `{ state, message }` donde state puede ser `"idle" | "loading" | "no-hand" | "rotating" | "panning" | "zooming" | "carousel" | "error"`.
  - `onGesture`: callback que emite eventos de carrusel: `{ type: "swipe", direction: "left" | "right" }` y `{ type: "pinch-tap" }`.
  - `setMode(mode)`: fija `"model"` o `"carousel"`. En modo carrusel se inhibe el movimiento orbital de cámara y modelo.
- `initUI({ models, initialModelKey, onSelectModel, onLoadFile, onStartCamera, onResetCamera, onReturnToModel, onSectionChange })`:
  - Retorna: `{ setActiveModel(key), setModels(list, activeKey), getModels(), setLoading(progress), setHandStatus({ state, message }), setCameraActive(bool), setCameraLoading(bool), showError(msg, opts), clearError(opts), showSection(section), nextCarousel(), prevCarousel(), openCurrentCarousel(), isDetailOpen(), getMode() }`.
- `getModelRegistry({ registryUrl, baseUrl, fetchImpl, forceReload })` / `clearModelRegistryCache()`:
  - Lee, valida, ordena por `orden` y almacena en caché `app/public/models/modelos.json` (con respaldo interno de `complejo` y `educacion` si falla la lectura) y sincroniza `MODEL_CONFIGS`.
- `loadModel(key, { onProgress, configOverride, registryOptions })` / `disposeModel(object3d)`:
  - Resuelve `key` contra `getModelRegistry()`, carga el GLB optimizado con Meshopt y, si falla, recurre al FBX. Normaliza Z-UP a Y-UP, centra en origen y apoya en Y=0.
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
node tests/smoke-assets.test.mjs  # Prueba de humo de JSONs, rutas URI y activos locales
```

### Agregar o sustituir un modelo

1. **Copiar el FBX de origen** (sin tocar originales protegidos) en una carpeta fuente fuera de `dist/`, por ejemplo `fbx_edificio_educacion/NUEVO_MODELO.fbx`.
2. **Editar `app/public/models/modelos.json`:** añadir una entrada nueva o actualizar las rutas de una existente (`key`, `nombre`, `glb`, `fbx`, `origen`, `orden`).
3. **Convertir a GLB Meshopt (desde `app/`):** ejecutar `node tools/convert-models.mjs --only <key>` (añadir `--force` si se desea forzar reconversión).
4. **Publicar cambios:** recargar el navegador en `npm run dev` (el menú se actualiza solo) o ejecutar `npm run build:portable` para regenerar el paquete portable.

---

## Propósito

Este repositorio desarrolla una web interactiva para presentar el Centro Comunitario San Luis.

La aplicación debe mostrar modelos FBX/GLB exportados desde Revit y permitir su exploración mediante gestos de mano con MediaPipe Hand Landmarker y control de respaldo con mouse.

## Reglas obligatorias

1. Leer `CLAUDE.md`, `harness.md` y `docs/decisiones.md` antes de modificar código.
2. No modificar archivos FBX originales.
3. No eliminar código existente sin explicarlo.
4. No introducir dependencias nuevas sin justificarlas.
5. No usar CDN en archivos de producción (100% offline).
6. No cargar ambos modelos simultáneamente al iniciar (solo el Complejo).
7. No implementar realidad aumentada, voz, Rust/WASM o física en esta fase.
8. Mantener el código simple, modular y legible.
9. Usar nombres de archivos y variables en inglés.
10. Usar comentarios en español solo cuando expliquen una decisión importante.
11. Registrar cambios relevantes en `docs/decisiones.md`.
12. Registrar errores y pruebas en `docs/pruebas.md`.
13. Las pruebas en navegador con `preview_evaluate` deben envolverse en `Promise.race` con timeout de 5 s como máximo.
14. Respetar las exclusiones de Git: nunca agregar archivos >50 MB ni archivos `.fbx`.

## Estructura de trabajo

```text
app/
├── index.html
├── package.json
├── vite.config.js
├── public/
│   ├── models/
│   │   ├── complejo/
│   │   └── educacion/
│   ├── planos/
│   ├── documentos/
│   └── vendor/
├── src/
│   ├── main.js
│   ├── ui.js
│   ├── styles.css
│   ├── camera-controls.js
│   ├── model-selector.js
│   ├── model-loader.js
│   ├── hand-controls.js
│   ├── gesture-state.js
│   └── hand-overlay.js
├── tests/
└── tools/
```
