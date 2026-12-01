# CLAUDE.md — Web de presentación del Centro Comunitario San Luis

## Estado actual (actualizado 2026-11-30)

- **Qué funciona:**
  - Carga y visualización 3D fluida de Complejo (maqueta general), Edificio de Educación (detalle) y cualquier modelo registrado en `app/public/models/modelos.json` con Three.js.
  - Modelos optimizados en formato GLB con compresión Meshopt (~18 MB totales, carga en ~70 ms) con respaldo automático en FBX, gobernados por `getModelRegistry()` y `convert-models.mjs` (con conversión selectiva `--only <key>`).
  - Rotación y órbita completas con mouse (OrbitControls con límites de inclinación para no cruzar el suelo).
  - Control de visión por computadora con UNA SOLA MANO (`numHands: 1`, muestreo cada `25 ms` / 40 Hz) mediante MediaPipe Hand Landmarker y filtro adaptativo One Euro:
    - **Rotación:** Mano abierta + mover desplaza la vista orbital (sensibilidad `7,8`).
    - **Desplazamiento (Pan):** Puño cerrado + mover desplaza cámara y objetivo (sensibilidad `2,7`) dentro de una caja límite (`1,5×` el tamaño del modelo).
    - **Zoom hacia el punto del pellizco:** Pellizco índice–pulgar acumulativo tipo embrague/trinquete (sensibilidad `3,3`; juntar aleja, separar acerca) dirigido al ancla 3D proyectada por `Raycaster` al iniciar el pellizco (con plano perpendicular de respaldo), límites de `0,35×` y `4×` el radio del modelo y frenado suave.
    - **Retorno sin saltos tras perder la mano:** Reinicio de referencias y filtros al perder la mano, periodo de gracia de `300 ms`, descarte de `2 frames` iniciales al reentrar y atenuación progresiva cerca de los bordes del cuadro.
    - **Autorrotación:** Giro automático suave tras 5 s de inactividad sin mano.
    - **Modo carrusel:** Deslizamiento rápido (swipe `left` / `right`) navega tarjetas; pellizco breve (`pinch-tap`) abre la tarjeta activa.
  - Estética visual sobria exclusivamente en familia azul `#156082` (`#06141c`, `#0a1f2b`, `#0f2c3d`, `#5ea3c7`; texto `#e6f0f5` / `#9fb8c6`) y acento naranja `#e5871b` (con icono `⚠` para advertencias y errores), fondo ASCII 2D ondulante sutil (`ascii-fx.js`) detrás del canvas WebGL y pantalla de carga con el logo oficial decodificado en arte ASCII con barra de terminal.
  - Menú desplegable único accesible ("Menú ▾") poblado dinámicamente desde `modelos.json` (con scroll automático si hay `>6` modelos y alerta `⚠` con vuelta al modelo anterior si falla una carga), e icono flotante "Centrar vista" dentro del visor 3D.
  - Carrusel 3D cilíndrico (`carousel.js`) para Planos y Documentos: diferenciación visual entre PDF (azul claro e icono de documento) e imagen (naranja e icono de imagen), navegación fluida por rueda de mouse, teclado, arrastre, clics directos y gestos de mano.
  - Botón de cámara flotante junto a la webcam que alterna "Activar cámara" ↔ "Apagar cámara", inicia apagado y se recupera con gracia ante errores o ausencia de cámara (`NotReadableError` / `NotFoundError`).
  - Overlay de landmarks de 21 puntos, esqueleto óseo en azul claro y línea de pellizco en naranja (`#e5871b`) en canvas 2D superpuesto sobre el video con reflejo CSS coordinado.
  - Guía visual interactiva de reglas de gestos adaptativa según el modo ("MODO 3D" vs "MODO CARRUSEL") con resaltado dinámico de la regla activa.
  - Navegación bidireccional limpia: "Volver al modelo" y los botones dinámicos de modelos siempre regresan al visor 3D, redimensionan el canvas y reanudan el render sin destruir el contexto WebGL.
  - Secciones de Documentos y Planos leídas dinámicamente desde `documentos.json` y `planos.json`:
    - PDFs con visor embebido interactivo, botón "Abrir en pestaña nueva" y "Volver al carrusel".
    - Diálogo modal ampliado para imágenes de planos.
    - Manejo seguro de espacios y caracteres acentuados con `encodeURIComponent`.
  - Generador de paquete portable (`npm run build:portable`) 100% offline que copia `modelos.json` y los GLB activos (omitiendo `.fbx` redundantes), con servidor HTTP nativo (`serve.mjs`), soporte de variable `PORT`, Range requests (HTTP 206), CORS y lanzador Windows (`iniciar.bat`).
  - Sincronización automática de contenidos (`npm run sync-content`) que detecta y excluye de Git archivos >50 MB, asegurando su inclusión en el paquete portable y omitiendo el logo de `documentos.json`.
- **Qué está pendiente:**
  - Prueba I5.1 con webcam física real en hardware del usuario final.
  - Grabación del video demostrativo I5.2 a cargo del usuario (`respaldo/video_demo.mp4`).

### Mapa de archivos de `app/` y propiedad por agente

- **AG-02 (Ingeniero de interacción, interfaz y portabilidad):**
  - `app/public/models/modelos.json` (registro declarativo de modelos 3D disponibles)
  - `app/src/main.js` (coordinación de escena, carga desde registro, rollback ante fallo, ciclo de render y resize)
  - `app/src/ui.js` (gestión de interfaz, menú dinámico de modelos, estados, visor de PDFs/planos y guía)
  - `app/src/ascii-fx.js` (efectos ASCII: fondo ondulante, muestreo de logo, decodificación de texto y barra de terminal)
  - `app/src/carousel.js` (carrusel 3D cilíndrico para planos y documentos)
  - `app/index.html` y `app/src/styles.css` (marcado y estilos, incluido scroll para >6 modelos)
  - `app/src/camera-controls.js` (OrbitControls, transiciones suaves y framing)
  - `app/src/model-selector.js` (selector dinámico y normalización de modelos)
  - `app/tools/build-portable.mjs`, `portable/**` (generación y servidor del paquete portable incluyendo `modelos.json`)
  - `app/tools/check-offline.mjs` (verificación de ausencia de CDN)
  - Tarea C4.4 reasignada a AG-02.
- **AG-01 (Ingeniero 3D, visión y assets):**
  - `app/src/model-loader.js` (registro `getModelRegistry()`, cargador con fallback GLB Meshopt -> FBX)
  - `app/src/hand-controls.js` (controlador MediaPipe a 25 ms, zoom por Raycaster hacia punto del pellizco, ciclo start/stop)
  - `app/src/gesture-state.js` (máquina de estados de gestos, filtro One Euro, gracia 300 ms, reentrada sin saltos y protección NaN)
  - `app/src/hand-overlay.js` (renderizado 2D de landmarks y conexiones)
  - `app/tools/setup-assets.mjs` (descarga de modelos/WASM de MediaPipe)
  - `app/tools/convert-models.mjs` (pipeline FBX -> GLB Meshopt basado en `modelos.json`, soporte `--only <key>`)
  - `app/tools/verify-originals.mjs` (hashes SHA-256 de FBX originales)
  - `app/tools/sync-content.mjs` (sincronización de planos/documentos y detección >50 MB)
  - `app/tests/gesture-state.test.mjs`, `app/tests/hand-overlay.test.mjs`, `app/tests/model-registry.test.mjs` (suites unitarias)
- **CX-01 y CX-02:** Solo intervienen cuando el orquestador `CL-01` lo indique explícitamente.
- **Orquestación:** El orquestador `CL-01` (Claude) solo planifica y delega; Antigravity tiene prioridad para tareas complejas y de red; Codex solo hace lo necesario (no tiene red). *Nota: La cuenta "Antigravity 2" agotó su cuota el 2026-11-30.*

### Contratos de API entre módulos

- `createHandController({ video, camera, controls, onStatus, overlayCanvas, onGesture })`:
  - Retorna: `{ start(), stop(), isRunning(), update(dt), setObject(obj), isHandDetected(), setMode(mode), getMode(), dispatchGesture(g), dispose() }`.
  - `onStatus`: callback que recibe `{ state, message }` con estados: `"idle" | "loading" | "no-hand" | "rotating" | "panning" | "zooming" | "carousel" | "error"`.
  - `onGesture`: callback que emite `{ type: "swipe", direction: "left" | "right" }` y `{ type: "pinch-tap" }`.
  - `setMode(mode)`: fija `"model"` o `"carousel"`.
- `initUI({ models, initialModelKey, onSelectModel, onStartCamera, onResetCamera, onReturnToModel, onSectionChange })`:
  - Retorna: `{ setActiveModel(key), setModels(list, activeKey), getModels(), setLoading(progress), setHandStatus({ state, message }), setCameraActive(bool), setCameraLoading(bool), showError(msg, opts), clearError(opts), showSection(section), nextCarousel(), prevCarousel(), openCurrentCarousel(), isDetailOpen(), getMode() }`.
- `getModelRegistry({ registryUrl, baseUrl, fetchImpl, forceReload })` / `clearModelRegistryCache()`:
  - Lee, valida, ordena por `orden` y almacena en caché `app/public/models/modelos.json` (con respaldo interno de `complejo` y `educacion` si falla la lectura) y sincroniza `MODEL_CONFIGS`.
- `loadModel(key, { onProgress, configOverride, registryOptions })` / `disposeModel(object3d)`:
  - Resuelve `key` contra `getModelRegistry()`, carga el GLB optimizado con Meshopt y, si falla, recurre al FBX. Normaliza eje vertical (`upAxis: "z"` -> Y-UP), centra en origen y apoya en Y=0.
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
node tests/gesture-state.test.mjs # Pruebas unitarias de gestos, zoom anclado y reentrada
node tests/hand-overlay.test.mjs  # Pruebas unitarias del overlay de landmarks
node tests/model-registry.test.mjs # Pruebas unitarias de modelos.json y convert-models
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

La primera versión permite:
- Cargar y visualizar el complejo completo como maqueta general y el edificio de educación en detalle.
- Rotación por mouse y por gestos de una mano (MediaPipe).
- Desplazamiento (pan) por puño cerrado con una mano.
- Zoom por pellizco con una mano.
- Rotación automática cuando no se detecte la mano tras 5 segundos.
- Navegación hacia planos y documentos arquitectónicos.
- Funcionamiento 100% sin conexión a internet y paquete portable para Windows.

## Modelos disponibles

| Modelo | Archivo original | Ruta final |
|---|---|---|
| Complejo completo ligero | `fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx` | `app/public/models/complejo/centro_san_luis_complejo_v1.glb` (respaldo `.fbx`) |
| Edificio de educación detallado | `fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx` | `app/public/models/educacion/educacion_detalle_v1.glb` (respaldo `.fbx`) |

No modificar ni renombrar los archivos FBX originales.
