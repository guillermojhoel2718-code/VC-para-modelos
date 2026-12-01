# AGENTS.md — Reglas para agentes de desarrollo

## Estado actual (actualizado 2026-11-30)

- **Qué funciona:**
  - Visualización 3D interactiva de "Complejo" y "Edificio de Educación" mediante Three.js y modelos GLB (Meshopt).
  - Control gestual con UNA sola mano (`numHands: 1`) vía MediaPipe Hand Landmarker:
    - **Rotación 3D:** Mano abierta + mover rota el modelo.
    - **Desplazamiento 3D (Pan):** Puño cerrado + mover desplaza la vista dentro de una caja límite (`1,5×` el tamaño del modelo).
    - **Zoom 3D:** Pellizco índice–pulgar acumulativo tipo embrague/trinquete (juntar aleja, separar acerca) con límites de `0,35×` y `4×` el radio del modelo y frenado suave.
    - **Autorrotación:** Tras 5 s sin mano detectada.
    - **Modo carrusel:** Deslizamiento rápido (swipe) cambia tarjeta; pellizco breve (pinch-tap) abre el elemento activo.
  - Estética visual sobria exclusivamente en familia azul `#156082` (`#06141c`, `#0a1f2b`, `#0f2c3d`, `#5ea3c7`; texto `#e6f0f5` / `#9fb8c6`) y acento naranja `#e5871b` (con icono `⚠` en advertencias y errores), fondo ASCII 2D ondulante sutil (`ascii-fx.js`), pantalla de carga con el logo oficial (`app/public/brand/logo-chichimecas.png`) decodificado en arte ASCII y barra de terminal.
  - Menú desplegable único accesible ("Menú ▾") para modelos y documentación, e icono flotante "Centrar vista" dentro del visor 3D.
  - Carrusel 3D cilíndrico (`carousel.js`) para Planos y Documentos: diferenciación de tipos de archivo (PDF en azul claro e imagen en naranja con etiquetas e iconos), navegación fluida por rueda de mouse, teclado, arrastre, clics directos y gestos de mano.
  - Botón de alternancia de cámara flotante junto a la webcam ("Activar cámara" ↔ "Apagar cámara") que inicia apagado y se recupera con gracia ante errores (`NotReadableError`).
  - Overlay de landmarks de 21 puntos, esqueleto óseo en azul claro y línea de pellizco en naranja (`#e5871b`) en canvas 2D sobre la webcam.
  - Guía visual interactiva de reglas de gestos adaptativa según el modo ("MODO 3D" vs "MODO CARRUSEL") con regla activa resaltada.
  - Navegación bidireccional estable: "Volver al modelo" y botones de modelos siempre regresan al visor 3D, ejecutan resize y reanudan render sin destruir el canvas WebGL.
  - Secciones de Documentos y Planos: visor de PDF embebido con opciones "Abrir en pestaña nueva" y "Volver al carrusel", soporte de nombres con espacios y tildes mediante `encodeURIComponent`.
  - Paquete portable autocontenido con servidor HTTP (`serve.mjs`), soporte de variable PORT, Range requests (HTTP 206) y CORS, generado con `npm run build:portable`.
  - Herramienta `sync-content.mjs` que incluye archivos >50 MB en el paquete portable pero los mantiene ignorados en Git, y excluye el logo de `documentos.json`.
- **Qué está pendiente:**
  - Prueba I5.1 con webcam física real en hardware del usuario final.
  - Grabación del video demostrativo I5.2 a cargo del usuario (`respaldo/video_demo.mp4`).

### Mapa de archivos de `app/` y propiedad por agente

- **AG-02 (Ingeniero de interacción, interfaz y portabilidad):**
  - `app/src/main.js` (coordinación de escena, ciclo de render, resize, integración)
  - `app/src/ui.js` (gestión de interfaz, estados, visor de PDFs/planos y guía)
  - `app/src/ascii-fx.js` (efectos ASCII: fondo tenue, logo muestreado en tiempo real, decodificación scramble y barra de terminal)
  - `app/src/carousel.js` (carrusel 3D cilíndrico interactivo para planos y documentos)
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

- `createHandController({ video, camera, controls, onStatus, overlayCanvas, onGesture })`:
  - Retorna: `{ start(), stop(), isRunning(), update(dt), setObject(obj), isHandDetected(), setMode(mode), getMode(), dispatchGesture(g), dispose() }`.
  - `onStatus`: callback con `{ state, message }` donde state puede ser `"idle" | "loading" | "no-hand" | "rotating" | "panning" | "zooming" | "carousel" | "error"`.
  - `onGesture`: callback que emite eventos de carrusel: `{ type: "swipe", direction: "left" | "right" }` y `{ type: "pinch-tap" }`.
  - `setMode(mode)`: fija `"model"` o `"carousel"`. En modo carrusel se inhibe el movimiento orbital de cámara y modelo.
- `initUI({ onSelectModel, onStartCamera, onResetCamera, onReturnToModel, onSectionChange })`:
  - Retorna: `{ setActiveModel(key), setLoading(progress), setHandStatus({ state, message }), setCameraActive(bool), setCameraLoading(bool), showError(msg), showSection(section), nextCarousel(), prevCarousel(), openCurrentCarousel(), isDetailOpen(), getMode() }`.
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
