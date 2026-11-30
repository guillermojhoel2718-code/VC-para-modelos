# CLAUDE.md — Web de presentación del Centro Comunitario San Luis

## Estado actual (actualizado 2026-11-30)

- **Qué funciona:**
  - Carga y visualización 3D fluida de Complejo (maqueta general) y Edificio de Educación (detalle).
  - Modelos optimizados en formato GLB con compresión Meshopt (~18 MB totales, carga en ~70 ms) con respaldo automático en FBX.
  - Rotación y órbita completas con mouse (OrbitControls con límites de inclinación para no cruzar el suelo).
  - Control de manos mediante MediaPipe Hand Landmarker: rotación con 1 mano, zoom con 2 manos, rotación automática tras 5 s sin manos.
  - Botón de cámara que alterna dinámicamente "Activar cámara" ↔ "Apagar cámara" con recuperación automática ante errores.
  - Overlay de landmarks y esqueleto óseo en canvas 2D superpuesto sobre el video con reflejo CSS coordinado.
  - Guía visual interactiva de reglas de gestos junto a la webcam con resaltado dinámico de la regla activa.
  - Navegación bidireccional limpia: "Volver al modelo", "Complejo" y "Edificio de Educación" siempre regresan al visor 3D, redimensionan el canvas y reanudan el render sin destruir el contexto WebGL.
  - Secciones de Documentos y Planos leídas dinámicamente desde `documentos.json` y `planos.json`:
    - PDFs con visor embebido interactivo, botón "Abrir en pestaña nueva" y "Volver a la lista".
    - Planos/imágenes con diálogo modal ampliado.
    - Manejo seguro de espacios y caracteres acentuados con `encodeURIComponent`.
  - Generador de paquete portable (`npm run build:portable`) 100% offline con servidor HTTP nativo (`serve.mjs`), soporte Range requests (HTTP 206), CORS y lanzador Windows (`iniciar.bat`).
  - Sincronización automática de contenidos (`npm run sync-content`) que detecta y excluye de Git archivos >50 MB, asegurando que sí se incluyan en el paquete portable.
- **Qué está pendiente:**
  - Prueba I5.1 con webcam física real en hardware del usuario final (en sandbox/agentes la cámara física arroja `NotReadableError: Device in use`, validada mediante simulación de stream).
  - Grabación del video demostrativo I5.2 a cargo del usuario (`respaldo/video_demo.mp4`).

### Mapa de archivos de `app/` y propiedad por agente

- **AG-02 (Ingeniero de interacción, interfaz y portabilidad):**
  - `app/src/main.js` (coordinación de escena, ciclo de render, resize, integración)
  - `app/src/ui.js` (gestión de interfaz, estados, visor de PDFs/planos y guía)
  - `app/index.html` y `app/src/styles.css` (marcado y estilos)
  - `app/src/camera-controls.js` (OrbitControls, transiciones suaves y framing)
  - `app/src/model-selector.js` (selector modular de modelos)
  - `app/tools/build-portable.mjs`, `portable/**` (generación y servidor del paquete portable)
  - `app/tools/check-offline.mjs` (verificación de ausencia de CDN)
  - Tarea C4.4 reasignada a AG-02.
- **AG-01 (Ingeniero 3D, visión y assets):**
  - `app/src/model-loader.js` (cargador con fallback GLB Meshopt -> FBX)
  - `app/src/hand-controls.js` (controlador de MediaPipe, ciclo start/stop, robustez)
  - `app/src/gesture-state.js` (máquina de estados de gestos, protección contra NaN)
  - `app/src/hand-overlay.js` (renderizado 2D de landmarks y conexiones)
  - `app/tools/setup-assets.mjs` (descarga de modelos/WASM de MediaPipe)
  - `app/tools/convert-models.mjs` (pipeline FBX -> GLB Meshopt)
  - `app/tools/verify-originals.mjs` (hashes SHA-256 de FBX originales)
  - `app/tools/sync-content.mjs` (sincronización de planos/documentos y detección >50 MB)
- **CX-01 y CX-02:** Solo intervienen cuando el orquestador `CL-01` lo indique explícitamente.
- **Orquestación:** El orquestador `CL-01` (Claude) solo planifica y delega; Antigravity tiene prioridad para tareas complejas y de red; Codex solo hace lo necesario (no tiene red). *Nota: La cuenta "Antigravity 2" agotó su cuota el 2026-11-30.*

### Contratos de API entre módulos

- `createHandController({ video, camera, controls, onStatus, overlayCanvas })`:
  - Retorna: `{ start(), stop(), isRunning(), update(dt), setObject(obj), isHandDetected(), dispose() }`.
  - `onStatus`: callback que recibe `{ state: "idle"|"loading"|"no-hand"|"one-hand"|"two-hands"|"error", message: string }`.
- `initUI({ onSelectModel, onStartCamera, onResetCamera, onReturnToModel })`:
  - Retorna: `{ setActiveModel(key), setLoading(progress), setHandStatus({ state, message }), setCameraActive(bool), setCameraLoading(bool), showError(msg), showSection(section) }`.
- `loadModel(key, { onProgress, configOverride })` / `disposeModel(object3d)`:
  - Carga el GLB optimizado con Meshopt; si falla recurre al FBX. Normaliza Z-UP a Y-UP, centra en origen y apoya en Y=0.
- Descriptores `documentos.json` y `planos.json`:
  - Formato: `[{ "titulo": string, "archivo": string, "tipo": "pdf" | "imagen", "tamanoMB": number }]`.

### Comandos de trabajo (desde `app/`)

```bash
cd app
npm run dev              # Servidor de desarrollo Vite en http://localhost:5173/
npm run setup            # Descarga binarios WASM y modelo task de MediaPipe
npm run sync-content     # Sincroniza planos/documentos desde carpetas raíz y genera JSONs
npm run convert-models   # Convierte FBX originales a GLB comprimidos con Meshopt
npm run build            # Compilación de producción con Vite hacia app/dist/
npm run build:portable   # Ejecuta sync-content, build y genera el paquete portable/
node tools/check-offline.mjs # Verifica 0 dependencias externas o CDNs en dist/
node tests/gesture-state.test.mjs # Pruebas unitarias de gestos
node tests/hand-overlay.test.mjs  # Pruebas unitarias del overlay de landmarks
```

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
- Zoom por gestos con dos manos.
- Rotación automática cuando no se detecte la mano tras 5 segundos.
- Navegación hacia planos y documentos arquitectónicos.
- Funcionamiento 100% sin conexión a internet y paquete portable para Windows.

## Modelos disponibles

| Modelo | Archivo original | Ruta final |
|---|---|---|
| Complejo completo ligero | `fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx` | `app/public/models/complejo/centro_san_luis_complejo_v1.glb` (respaldo `.fbx`) |
| Edificio de educación detallado | `fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx` | `app/public/models/educacion/educacion_detalle_v1.glb` (respaldo `.fbx`) |

No modificar ni renombrar los archivos FBX originales.
