# harness.md — Orquestación de agentes

## Equipo de agentes

| Agente | Motor | Rol | Alcance principal |
|---|---|---|---|
| `CL-01` | Claude Opus | Orquestador | Planificación, revisión, integración y control de calidad |
| `AG-01` | Antigravity Hydrogen | Ingeniero 3D | Carga, escala, orientación y renderizado de FBX |
| `AG-02` | Antigravity Hydrogen | Ingeniero de interacción | Rotación, zoom, cámara y suavizado |
| `CX-01` | Codex Luna Default Low | Ingeniero de visión por computadora | MediaPipe, webcam, landmarks y gestos |
| `CX-02` | Codex Luna Default Low | Ingeniero de interfaz y offline | Menú, secciones, UI, PWA y recursos locales |

## Regla general

Cada agente trabaja en archivos y rutas específicas.

Ningún agente debe modificar el mismo archivo al mismo tiempo.

`CL-01` es el único agente autorizado para modificar `harness.md`, resolver conflictos y aprobar la integración final.

## Fase 0 — Preparación

### Tarea H0.1 — Crear estructura

**Responsable:** `CL-01`

Crear:

```text
docs/
app/public/models/complejo/
app/public/models/educacion/
app/public/planos/
app/public/documentos/
app/src/
```

**Criterio de aceptación:**

- Las carpetas existen.
- Los FBX originales permanecen intactos.
- Existe `CLAUDE.md`, `AGENTS.md` y `harness.md`.

### Tarea H0.2 — Clonar repositorio base

**Responsable:** `CL-01`

Clonar:

```bash
git clone [https://github.com/shas45/3D-view-model.git](https://github.com/shas45/3D-view-model.git) repo-3d-view-model/3D-view-model
```

Instalar dependencias:

```bash
cd repo-3d-view-model/3D-view-model
npm install
```

Ejecutar:

```bash
npm run dev
```

**Criterio de aceptación:**

- La aplicación base abre en el navegador.
- La webcam solicita permiso.
- La detección de mano funciona.

## Fase 1 — Carga del modelo

### Tarea A1.1 — Copiar y normalizar FBX

**Responsable:** `AG-01`

Copiar los FBX originales a:

```text
app/public/models/complejo/centro_san_luis_complejo_v1.fbx
app/public/models/educacion/educacion_detalle_v1.fbx
```

**Criterio de aceptación:**

- Los archivos existen en las rutas correctas.
- Los archivos originales no fueron modificados.
- Los nombres son estables y legibles.

### Tarea A1.2 — Implementar FBXLoader

**Responsable:** `AG-01`

Implementar la carga del FBX del complejo mediante `FBXLoader`.

Ruta del modelo:

```text
/models/complejo/centro_san_luis_complejo_v1.fbx
```

**Archivos permitidos:**

```text
app/src/model-loader.js
app/src/main.js
```

**Criterio de aceptación:**

- El modelo carga sin errores.
- El modelo aparece en la escena.
- La consola no muestra errores de carga.
- La escala y orientación son ajustables mediante constantes.

### Tarea A1.3 — Ajustar complejo

**Responsable:** `AG-01`

Ajustar escala, posición y orientación del complejo.

**Criterio de aceptación:**

- El complejo aparece centrado.
- El terreno y los edificios son visibles.
- El modelo no queda fuera de cámara.
- La rotación con mouse funciona.

## Fase 2 — Interacción

### Tarea A2.1 — Rotación con mouse

**Responsable:** `AG-02`

Mantener o implementar `OrbitControls` para rotación y zoom con mouse.

**Archivos permitidos:**

```text
app/src/camera-controls.js
app/src/main.js
```

**Criterio de aceptación:**

- El usuario puede rotar con el mouse.
- El usuario puede hacer zoom con el mouse.
- La rotación tiene amortiguación.
- El modelo no se pierde de vista.

### Tarea A2.2 — Rotación con una mano

**Responsable:** `CX-01`

Usar la posición horizontal de la palma detectada por MediaPipe para rotar el modelo.

**Archivos permitidos:**

```text
app/src/hand-controls.js
app/src/gesture-state.js
```

**Criterio de aceptación:**

- La mano mueve la rotación horizontal.
- La rotación es suave.
- La rotación se detiene cuando la mano está quieta.
- No hay temblores bruscos.

### Tarea A2.3 — Zoom con dos manos

**Responsable:** `CX-01`

Usar la distancia entre dos manos para acercar o alejar la cámara.

**Criterio de aceptación:**

- Dos manos separadas acercan la vista.
- Dos manos juntas alejan la vista.
- El zoom tiene límites mínimos y máximos.
- El zoom no interfiere con la rotación.

### Tarea A2.4 — Rotación automática

**Responsable:** `CX-01`

Si no se detecta una mano durante 5 segundos, activar una rotación automática lenta.

**Criterio de aceptación:**

- El modelo gira lentamente sin mano.
- Al detectar una mano, la rotación automática se detiene.
- La transición es suave.

## Fase 3 — Selección de modelos

### Tarea A3.1 — Selector de modelos

**Responsable:** `AG-02`

Crear dos botones:

```text
Complejo
Edificio de Educación
```

**Archivos permitidos:**

```text
app/src/model-selector.js
app/src/main.js
app/public/index.html
```

**Criterio de aceptación:**

- El botón “Complejo” carga el modelo ligero.
- El botón “Edificio de Educación” carga el modelo detallado.
- Solo un modelo está cargado a la vez.
- El cambio no rompe la rotación por gestos.

### Tarea A3.2 — Carga bajo demanda

**Responsable:** `AG-01`

Implementar carga bajo demanda del edificio de educación.

**Criterio de aceptación:**

- El edificio de educación no se carga al iniciar.
- Solo se carga al seleccionarlo.
- El modelo anterior se libera correctamente.

## Fase 4 — Interfaz y offline

### Tarea C4.1 — Interfaz base

**Responsable:** `CX-02`

Crear una interfaz sencilla con:

- Título: “Centro Comunitario San Luis”.
- Botones: Complejo, Edificio de Educación, Planos, Documentos.
- Indicador de estado de la mano.
- Mensaje de error si la webcam no está disponible.

**Archivos permitidos:**

```text
app/public/index.html
app/public/styles.css
app/src/ui.js
```

**Criterio de aceptación:**

- La interfaz es legible en pantalla grande.
- Los botones son grandes y claros.
- El estado de la mano es visible.
- No hay errores de consola.

### Tarea C4.2 — Sección de planos

**Responsable:** `CX-02`

Crear una sección para mostrar planos en PNG o JPG.

**Criterio de aceptación:**

- Los planos se muestran en la interfaz.
- Es posible regresar al modelo.
- Las imágenes no bloquean la aplicación.

### Tarea C4.3 — Sección de documentos

**Responsable:** `CX-02`

Crear una sección para abrir PDFs locales.

**Criterio de aceptación:**

- Los PDFs se abren desde rutas locales.
- No se requiere internet.
- Es posible regresar al modelo.

### Tarea C4.4 — Modo offline

**Responsable:** `CX-02`

Preparar la aplicación para funcionar sin internet.

**Criterio de aceptación:**

- Three.js y MediaPipe están alojados localmente.
- El modelo de Hand Landmarker está local.
- El modelo FBX está local.
- Los planos y PDFs están locales.
- La aplicación funciona tras desconectar internet.

## Fase 5 — Integración final

### Tarea I5.1 — Prueba integral

**Responsable:** `CL-01`

Ejecutar una prueba completa:

- Cargar complejo.
- Rotar con mouse.
- Rotar con una mano.
- Zoom con dos manos.
- Cambiar a edificio de educación.
- Regresar al complejo.
- Desconectar internet.
- Verificar que la aplicación sigue funcionando.

### Tarea I5.2 — Video de respaldo

**Responsable:** `CL-01`

Grabar un video de la demo funcionando.

Guardarlo en:

```text
respaldo/video_demo.mp4
```

## Reglas de coordinación

- `CL-01` asigna tareas y revisa resultados.
- `AG-01` no modifica archivos de gestos.
- `AG-02` no modifica archivos de MediaPipe.
- `CX-01` no modifica el cargador de FBX.
- `CX-02` no modifica la lógica de renderizado 3D.
- Todos los agentes deben reportar errores en `docs/pruebas.md`.
- Ningún agente debe declarar una tarea completa sin prueba visual.

## Fase 6 — Velocidad y portabilidad (2026-11-30)

Nota: C4.4 reasignada de CX-02 a AG-02.

### Actividades realizadas por el equipo:

- **AG-01 (Ingeniero 3D / Assets):**
  - Desarrollo de herramientas de gestión de activos y optimización:
    - `setup-assets.mjs`: Descarga y alojamiento local del modelo de visión de MediaPipe y archivos WASM.
    - `convert-models.mjs`: Pipeline automatizado de conversión FBX a GLB con compresión Meshopt y simplificación geométrica.
    - `verify-originals.mjs`: Verificación de integridad mediante hashes SHA-256 de los archivos FBX originales.
  - Reducción drástica del tamaño de modelos (de >205 MB a ~18 MB en GLBs optimizados) y aceleración de tiempos de carga (~70 ms, mejora ~100x).

- **AG-02 (Ingeniero de interacción):**
  - Reintegración y consolidación de `main.js` y `camera-controls.js`.
  - Desarrollo de herramientas de distribución e inspección offline:
    - `build-portable.mjs`: Generación del paquete autocontenido `portable/` con servidor HTTP sin dependencias (`serve.mjs`), script ejecutable Windows (`iniciar.bat`) y binario Node.js opcional (`--with-node`).
    - `check-offline.mjs`: Verificación de ausencia de CDNs en la compilación de producción.
  - Implementación de control de rotación automática y transición de cámaras.

- **CX-01 (Ingeniero de visión por computadora):**
  - Implementación de detección de manos y cálculo de gestos mediante MediaPipe Hand Landmarker (`hand-controls.js` y `gesture-state.js`):
    - Rotación con una mano.
    - Zoom con dos manos.
    - Detección de inactividad para activar rotación automática.
    - Pruebas unitarias de simulación de gestos (`tests/gesture-state.test.mjs`).

- **CX-02 (Ingeniero de interfaz):**
  - Implementación de la interfaz de usuario modular y responsiva (`ui.js` y `styles.css`).
  - Navegación entre vistas, barra de progreso y estado de detección.
  - Estructuración de las secciones de Planos (`planos.json`) y Documentos (`documentos.json`).

## Fase 7 — Correcciones de usabilidad (2026-11-30)

### Tarea T-7 — Corrección de cámara, MediaPipe, overlay y sincronización de contenidos
**Responsable:** `AG-01`
- **Estado:** Completada.
- **Alcance implementado:**
  - Control de ciclo de vida de cámara on/off idempotente en `hand-controls.js`.
  - Causa raíz de fallo MediaPipe resuelta: prevención de propagación de `NaN` a `camera.position`, garantía de timestamps monótonos para `detectForVideo`, fallback asíncrono GPU -> CPU y manejo de error por dispositivo ocupado (`NotReadableError`).
  - Renderizado en tiempo real de 21 landmarks y conexiones en `hand-overlay.js` coordinado con espejo CSS.
  - Sincronizador de contenido `sync-content.mjs`: copia idempotente, descriptores JSON enriquecidos y detección/alerta de archivos >50 MB ignorados por Git.

### Tarea T-8 — Navegación resiliente, Failed to fetch, guía de gestos, visor embebido y paquete portable
**Responsable:** `AG-02`
- **Estado:** Completada.
- **Alcance implementado:**
  - Navegación fluida: "Volver al modelo" y botones de selector ("Complejo", "Edificio de Educación") regresan al visor 3D, redimensionan el viewport y reanudan el bucle de render sin destruir el contexto WebGL.
  - Causa raíz de "Failed to fetch" corregida: resolución de rutas contra base URL en `resolveModelUrl()`, soporte de solicitudes HTTP Range (206) en `serve.mjs`, cabeceras CORS universales y normalización case-insensitive de rutas en Windows.
  - Alternancia dinámica del botón `#start-camera` ("Activar cámara" ↔ "Apagar cámara") con recuperación automática al estado inactivo ante excepciones de `getUserMedia`.
  - Guía visual interactiva de reglas de gestos (`#gesture-guide`) con resaltado dinámico de la regla activa y panel de webcam ampliado.
  - Superposición geométrica exacta de `<canvas id="hand-overlay">` sobre `<video id="webcam">` con `pointer-events: none` y reflejo CSS idéntico.
  - Visor embebido para documentos y planos PDF con barra de herramientas, opción "Abrir en pestaña nueva", retorno a la lista y codificación de nombres con espacios y tildes mediante `encodeURIComponent`.
  - Integración en `build-portable.mjs` de la ejecución preliminar de `sync-content.mjs`, garantizando que los archivos >50 MB excluidos de Git sí se incorporen en el paquete portable para funcionamiento autónomo.

## Fase 8 — Gestos con una mano, estética ASCII y carrusel 3D (2026-11-30)

### Tarea T-12 — Control con una mano (pellizco = zoom) y eventos para carrusel
**Responsable:** `AG-01`
- **Estado:** Completada.
- **Alcance implementado:**
  - Migración a interacción con una sola mano (`numHands: 1`) en `hand-controls.js` y `gesture-state.js`.
  - Rotación 3D mediante mano abierta y movimiento del centro de la palma (`palmCenter`).
  - Zoom 3D continuo mediante pellizco índice–pulgar (`pinchRatio`: juntar dedos aleja, separar dedos acerca) con histéresis de entrada/salida.
  - Temporizador de inactividad de 5 s sin mano para reanudar la autorrotación orbital suave.
  - Soporte de modos `setMode("model" | "carousel")` y `getMode()`.
  - Detección de gestos dinámicos en modo carrusel emitidos vía callback `onGesture`:
    - `{ type: "swipe", direction: "left" | "right" }`: Deslizamiento horizontal rápido para alternar tarjetas.
    - `{ type: "pinch-tap" }`: Pellizco breve (≤500 ms) para abrir la tarjeta activa.
  - Actualización de `hand-overlay.js` para dibujar esqueleto óseo, línea de pellizco entre pulgar e índice y badge indicador del gesto.
  - `sync-content.mjs`: Exclusión automática de `logo chichimecas.png` del archivo `documentos.json`.
  - Pruebas unitarias actualizadas y aprobadas en `tests/gesture-state.test.mjs` y `tests/hand-overlay.test.mjs`.

### Tarea T-13 — Interfaz ASCII verde, menú desplegable, carrusel cilíndrico y logo
**Responsable:** `AG-02`
- **Estado:** Completada.
- **Alcance implementado:**
  - Integración del logotipo oficial en `app/public/brand/logo-chichimecas.png` en la cabecera.
  - Rediseño de identidad visual: fondo casi negro verdoso (#060d0a / #0b1612), superficies #0f1f19, acentos verde neón (#39ff88) y tipografía monoespaciada de sistema.
  - Módulo `ascii-fx.js`:
    - Fondo ASCII 2D ondulante sutil detrás del canvas WebGL (a ~15 fps, pausado en segundo plano y respetando `prefers-reduced-motion`).
    - Pantalla de carga con muestreo de luminancia en tiempo real sobre el logotipo para convertirlo en arte ASCII y barra de progreso tipo terminal.
    - Efecto de decodificación progresiva de caracteres (scramble/glitch) en títulos al cambiar de vista.
  - Menú desplegable único accesible ("Menú ▾") para modelos y documentación con navegación por teclado y escape con tecla Esc.
  - Icono flotante "Centrar vista" dentro del visor 3D en sustitución del botón en la barra superior.
  - Botón de cámara flotante junto al recuadro de la webcam que inicia en estado apagado ("Activar cámara").
  - Módulo `carousel.js`: Carrusel 3D cilíndrico con perspectiva CSS para Planos y Documentos, con tarjeta frontal nítida y tarjetas laterales atenuadas, compatible con rueda de ratón, flechas, arrastre y clics directos.

### Tarea T-14 — Verificación integrada, documentación y cierre de versión
**Responsable:** `AG-02`
- **Estado:** Completada.
- **Alcance implementado:**
  - Ejecución y validación de suite completa: `gesture-state.test.mjs`, `hand-overlay.test.mjs`, compilación de producción con Vite (`npm run build`) y auditoría offline (`check-offline.mjs`, 0 dependencias externas / CDNs).
  - Verificación en navegador en tiempo real con servidor dev y portable (`serve.mjs` con soporte de variable de entorno `PORT` para evitar conflictos):
    - Transición fluida de pantalla de carga ASCII → modelo Complejo y conmutación con Edificio de Educación desde el menú desplegable.
    - Navegación cilíndrica del carrusel en Planos y Documentos: avance y retroceso con flechas y rueda, apertura de visores PDF embebidos e imágenes en diálogo modal, y salida limpia mediante tecla Esc y botón de cierre ×.
    - Simulación de gestos mediante callback `onGesture` (`swipe` left/right y `pinch-tap`) y verificación de cambio bidireccional de `setMode("model" | "carousel")`.
    - Guía de gestos dinámica con etiquetas "MODO 3D" / "MODO CARRUSEL" y resaltado en tiempo real según el estado de la mano.
    - Comprobación de robustez de cámara: estado inicial apagado, detección de hardware real o recuperación ante `NotReadableError: Device in use` sin bloquear la interacción con el mouse.
    - Medición de rendimiento en modo debug (`?debug=1`): 60 FPS estables (16.7 ms).
  - Generación y comprobación funcional del paquete portable (`npm run build:portable`) y apertura de documentos PDF bajo solicitudes Range (HTTP 206).
  - Actualización exhaustiva de `AGENTS.md`, `CLAUDE.md` y `harness.md` con mapa de propiedad y contratos de API vigentes al 2026-11-30.

## Fase 9 — Paleta azul/naranja, desplazamiento con puño y zoom acumulativo (2026-11-30)

### Tarea T-15 — Desplazamiento con puño cerrado, zoom acumulativo con límites y overlay azul/naranja
**Responsable:** `AG-01`
- **Estado:** Completada.
- **Alcance implementado:**
  - Gestos 3D completos con una sola mano en `gesture-state.js` y `hand-controls.js`:
    - Mano abierta + mover = rotar (`"rotating"`).
    - Puño cerrado + mover = desplazar (`"panning"`) con caja límite (`1,5×` el tamaño del modelo).
    - Pellizco índice–pulgar = zoom acumulativo tipo embrague/trinquete (`"zooming"`) con límites estrictos entre `0,35×` y `4×` el radio envolvente del modelo y frenado cuadrático suave en el 15% extremo del recorrido.
  - Incorporación del nuevo estado `"panning"` en el contrato de `onStatus`.
  - Migración cromática de `hand-overlay.js` a esqueleto en azul claro derivado de `#156082` y línea/nodos de pellizco en naranja `#e5871b` (cero tonos verdes).
  - Ampliación de pruebas unitarias en `tests/gesture-state.test.mjs` y `tests/hand-overlay.test.mjs`.

### Tarea T-16 — Paleta base azul `#156082` / naranja `#e5871b` y guía con regla del puño
**Responsable:** `AG-02`
- **Estado:** Completada.
- **Alcance implementado:**
  - Migración de la interfaz desde la estética verde neón hacia la paleta institucional azul `#156082` (derivados `#06141c`, `#0a1f2b`, `#0f2c3d`; texto `#e6f0f5` / `#9fb8c6`) y acento naranja `#e5871b`.
  - Actualización del fondo ASCII (`ascii-fx.js`), luces de escena y FPS debug (`main.js`), barra de estado (`ui.js`) y guía interactiva de gestos (`index.html`) añadiendo la regla `✊ Puño cerrado + mover → desplazar` (`data-rule="panning"`).

### Tarea T-17 — Unificación estricta solo azul/naranja, verificación integrada y cierre documental
**Responsable:** `AG-02`
- **Estado:** Completada.
- **Alcance implementado:**
  - Eliminación total de colores ajenos a la familia azul `#156082` y naranja `#e5871b` en `styles.css`, `ui.js`, `carousel.js`, `index.html`, `main.js` y `hand-overlay.js` (sustitución de amarillo `#eab308`, celeste `#38bdf8`, morado `#a855f7`, rojo `#f87171` / `#fecaca` y grises slate `#1e293b` / `#0f172a`).
  - Estados informativos unificados en tonos de azul (`#5ea3c7` / `#156082`) y advertencias/errores en naranja `#e5871b` acompañados del icono `⚠`.
  - Diferenciación en carrusel entre tarjetas `PDF` (insignia azul claro + icono de documento) e `IMAGEN` (insignia naranja + icono de imagen).
  - Validación integral: suites unitarias `gesture-state.test.mjs` y `hand-overlay.test.mjs`, compilación de producción, `check-offline.mjs`, pruebas en navegador en vivo (carga Complejo/Educación, "Centrar vista" tras pan, carrusel PDF + imagen, resaltado de `"panning"`/`"zooming"`/`"rotating"`, recuperación ante `NotReadableError`, 0 colores prohibidos en `getComputedStyle`), `build:portable` y prueba HTTP 206 del paquete portable.
  - Actualización de `CLAUDE.md`, `AGENTS.md`, `harness.md`, `docs/decisiones.md` y `docs/pruebas.md` al 2026-11-30.

## Fase 10 — Zoom hacia el punto del pellizco, retorno sin saltos y registro dinámico de modelos (2026-11-30)

### Tarea T-22 — Zoom anclado por Raycaster, filtro One Euro, reentrada limpia y `getModelRegistry()`
**Responsable:** `AG-01`
- **Estado:** Completada.
- **Alcance implementado:**
  - Zoom por pellizco hacia el punto apuntado en `hand-controls.js` y `gesture-state.js`: lanzamiento de `Raycaster` al iniciar el pellizco para fijar un ancla 3D sobre la malla del modelo (o sobre el plano perpendicular en `target`), respetando los límites `0,35×`–`4×` el radio del modelo y la caja de pan `1,5×`.
  - Filtro adaptativo One Euro en posición de palma y razón de pellizco; reinicio de referencias al perder la mano, periodo de gracia de `300 ms`, descarte de `2 frames` al reaparecer y atenuación progresiva cerca de los bordes del cuadro.
  - Aumento de sensibilidades `~1,5×` (rotación `7,8`, pan `2,7`, zoom `3,3`) y muestreo de detección cada `25 ms` (40 Hz).
  - Registro dinámico `getModelRegistry()` en `model-loader.js` leyendo `app/public/models/modelos.json` (con caché y respaldo interno), y `convert-models.mjs` gobernado por el registro con flag `--only <key>` y verificación incremental por mtime/SHA-256.
  - Nuevas pruebas unitarias en `app/tests/model-registry.test.mjs` y ampliación de `app/tests/gesture-state.test.mjs`.

### Tarea T-23 — Descriptor `modelos.json`, menú dinámico de modelos, empaquetado portable y verificación integrada
**Responsable:** `AG-02`
- **Estado:** Completada.
- **Alcance implementado:**
  - Creación de `app/public/models/modelos.json` y renderizado dinámico de opciones de modelos en `model-selector.js`, `ui.js`, `main.js`, `index.html` y `styles.css`.
  - Activación automática de desplazamiento vertical (`.is-scrollable`) cuando existen `>6` modelos en el menú, y manejo de errores de carga con alerta naranja `⚠` manteniendo/restaurando el modelo anterior en escena y en el menú.
  - Actualización de `build-portable.mjs` para leer `modelos.json`, copiar el descriptor al paquete portable y omitir `.fbx` redundantes cuando existe su `.glb` optimizado.
  - Verificación integral: suites `gesture-state.test.mjs`, `hand-overlay.test.mjs` y `model-registry.test.mjs`, `npm run build`, `check-offline.mjs`, validación en navegador con Vite (`Complejo` ↔ `Edificio de Educación`, `Planos` y `Documentos` → retorno al modelo, "Centrar vista", botón de cámara sin webcam, scroll `>6` modelos, rollback con `⚠`, consola limpia) y cierre documental en `CLAUDE.md`, `AGENTS.md`, `harness.md`, `docs/decisiones.md` y `docs/pruebas.md`.

## Fase 11 — Corrección de arranque/contenidos y esquema de gestos a dos manos (2026-12-01)

### Tarea T-25 — Corrección de inicialización no bloqueante, menú/secciones y rutas de contenidos
**Responsable:** `AG-02`
- **Estado:** Completada.
- **Alcance implementado:**
  - Eliminación de la regresión introducida en `671acc5`: importación estática de `initUI` (`ui.js`) en `main.js` y cableado inmediato (`0 ms`) con semillas de respaldo antes de aguardar `loadModelRegistry()`, evitando que un retraso o error de red deje sin listeners el menú desplegable o las secciones.
  - Incorporación de botones base (`complejo`, `educacion`) en `#model-menu-list` (`index.html`), timeout de `4 s` en la lectura de `modelos.json` (`model-selector.js` / `model-loader.js`) e inicialización en paralelo de `initHandController()`.
  - Resolución canónica de rutas públicas y de contenido (`resolvePublicAssetUrl`, `resolveContentFileUrl` respetando `BASE_URL` y codificación compatible tanto con `decodeURI` de Vite/sirv como con `decodeURIComponent` de `serve.mjs`), más validación previa `HEAD` en el visor de PDF.
  - Creación de la prueba de humo automatizada `app/tests/smoke-assets.test.mjs` para descriptores JSON, rutas codificadas y activos offline de MediaPipe.

### Tarea T-26 — Nuevo esquema de gestos a una y dos manos y robustez de cámara/MediaPipe
**Responsable:** `AG-01`
- **Estado:** Completada.
- **Alcance implementado:**
  - Nuevo esquema gestual en modo 3D (`numHands: 2` en `hand-controls.js` y `gesture-state.js`):
    - 1 mano + mover = rotación orbital (`"rotating"`), eliminando por completo los gestos de puño y pellizco en modo modelo.
    - 2 manos separándose / juntándose = zoom (`"zooming"`) normalizado por tamaño de mano hacia el punto medio proyectado por `Raycaster` al iniciar el gesto.
    - 2 manos moviéndose juntas = desplazamiento (`"panning"`) dentro de la caja límite `1,5×`, con bloqueo por gesto dominante e histéresis para no mezclar zoom y pan.
    - Confirmación de `3 frames` para la segunda mano (antifalsos positivos) y transiciones `1 ↔ 2` manos sin saltos; en modo carrusel se conservan swipe y `pinch-tap` con la mano principal.
  - Actualización de `hand-overlay.js` para trazar esqueletos de ambas manos en azul claro y línea naranja (`#e5871b`) entre centros de palma durante el zoom a dos manos.
  - Arreglos de cámara y MediaPipe: `resolveMediaPipeAssetUrl` con URLs absolutas canónicas sin doble barra, preservación estricta de timestamps monótonos entre ciclos `stop()`/`start()`, fallback `{ video: true }` ante `OverconstrainedError` y protección `try/catch` en `computeZoomAnchor` (`Raycaster`) incluso sin modelo activo.
  - Actualización de suites unitarias en `app/tests/gesture-state.test.mjs` y `app/tests/hand-overlay.test.mjs`.

### Tarea T-27 — Guía de gestos 1 y 2 manos, verificación integrada y cierre documental
**Responsable:** `AG-02`
- **Estado:** Completada.
- **Alcance implementado:**
  - Actualización de `[data-guide-group="model"]` en `app/index.html` y `HAND_MESSAGES` en `app/src/ui.js` al nuevo esquema (`rotating` 🖐, `zooming` 👐, `panning` 🙌, `no-hand` 🔄), eliminando toda mención a puño o pellizco en el modo 3D y conservando swipe + pellizco rápido en el modo carrusel bajo la paleta estricta `#156082` / `#e5871b`.
  - Verificación integral automatizada (`gesture-state.test.mjs`, `hand-overlay.test.mjs`, `model-registry.test.mjs`, `smoke-assets.test.mjs`, `npm run build`, `check-offline.mjs`, `npm run build:portable`) y en navegador en vivo (`Complejo` ↔ `Edificio de Educación`, `Planos` (10) y `Documentos` (4) abriendo PDF e imagen modal, retorno al modelo, "Centrar vista", botón de cámara llegando a `getUserMedia` y recuperándose ante ausencia de webcam, guía actualizada y consola limpia).
  - Cierre documental al `2026-12-01` en `CLAUDE.md`, `AGENTS.md`, `harness.md`, `docs/decisiones.md` y `docs/pruebas.md`.

## Estado de tareas

| Tarea | Descripción | Responsable | Estado |
|---|---|---|---|
| `H0.1` | Crear estructura de carpetas y documentación base | `CL-01` | Completada |
| `H0.2` | Clonar y analizar repositorio base de referencia | `CL-01` | Completada |
| `A1.1` | Copiar y normalizar modelos FBX | `AG-01` | Completada |
| `A1.2` | Implementar carga FBXLoader con fallback | `AG-01` | Completada |
| `A1.3` | Ajustar escala, centrado y orientación Z-UP a Y-UP | `AG-01` | Completada |
| `A2.1` | Implementar rotación con mouse y límites de inclinación | `AG-02` | Completada |
| `A2.2` | Rotación con una mano vía MediaPipe | `CX-01` / `AG-01` | Completada |
| `A2.3` | Zoom con dos manos y suavizado exponencial | `CX-01` / `AG-01` | Completada |
| `A2.4` | Rotación automática lenta tras 5 s de inactividad | `AG-02` / `AG-01` | Completada |
| `A3.1` | Selector visual de modelos en toolbar | `AG-02` | Completada |
| `A3.2` | Carga bajo demanda sin solapamiento de modelos | `AG-01` / `AG-02` | Completada |
| `C4.1` | Interfaz base, layout responsivo y barra de estado | `CX-02` | Completada |
| `C4.2` | Sección de planos con visualización modal | `CX-02` / `AG-02` | Completada |
| `C4.3` | Sección de documentos con visor embebido de PDF | `CX-02` / `AG-02` | Completada |
| `C4.4` | Verificación offline 100% y paquete portable | `AG-02` | Completada |
| `Fase 6` | Pipeline GLB Meshopt, paquete portable y suite de tests | `AG-01` / `AG-02` | Completada |
| `Fase 7 (T-7)` | Ciclo de cámara on/off, corrección MediaPipe, overlay 2D y sync-content | `AG-01` | Completada |
| `Fase 7 (T-8)` | Navegación resiliente, fix Failed to fetch, guía gestos, visor PDF y sync portable | `AG-02` | Completada |
| `Fase 8 (T-12)` | Gestos con 1 mano (pellizco = zoom), eventos carrusel (swipe, pinch-tap) y sync logo | `AG-01` | Completada |
| `Fase 8 (T-13)` | Interfaz verde oscura ASCII, menú desplegable, carrusel 3D cilíndrico y logo oficial | `AG-02` | Completada |
| `Fase 8 (T-14)` | Verificación integrada, pruebas en navegador, build portable y docs | `AG-02` | Completada |
| `Fase 9 (T-15)` | Desplazamiento con puño (`panning`), zoom acumulativo con límites y overlay azul/naranja | `AG-01` | Completada |
| `Fase 9 (T-16)` | Paleta azul `#156082` y naranja `#e5871b`, guía de gestos con regla del puño | `AG-02` | Completada |
| `Fase 9 (T-17)` | Unificación estricta solo azul/naranja, verificación integrada, portable y docs | `AG-02` | Completada |
| `Fase 10 (T-22)` | Zoom hacia el punto del pellizco, filtro One Euro, retorno sin saltos y `getModelRegistry()` | `AG-01` | Completada |
| `Fase 10 (T-23)` | Registro `modelos.json`, menú dinámico, rollback `⚠`, portable y verificación integrada | `AG-02` | Completada |
| `Fase 11 (T-25)` | Arranque no bloqueante de UI, rutas de contenido compatibles Vite/portable y `smoke-assets` | `AG-02` | Completada |
| `Fase 11 (T-26)` | Esquema de gestos a 1 y 2 manos (zoom/pan dominante) y arreglos de cámara/MediaPipe | `AG-01` | Completada |
| `Fase 11 (T-27)` | Guía de gestos 1 y 2 manos, verificación integrada en navegador, portable y docs | `AG-02` | Completada |
| `I5.1` | Prueba integral con webcam física en entorno real | `CL-01` / Usuario | Pendiente (hardware usuario) |
| `I5.2` | Grabación de video demostrativo de respaldo | `CL-01` / Usuario | Pendiente (a cargo de usuario) |

## Fase 12 — Gestos calibrados y carga de modelos en sesión (2026-12-01)

### Tareas T-28/T-29 — Interrumpidas por cuota
- **Estado:** Interrumpidas antes de verificación integrada; continuadas en T-30/T-31.

### Tareas T-30/T-31 — Gestos y pestaña Subir modelo
- **Responsable:** CX-01 (T-30), CX-02 (T-31).
- **Estado:** Implementación integrada en el árbol de trabajo.
- **Alcance:** mano abierta rota; puño por curvatura de cuatro dedos desplaza con histéresis de 3 frames; dos manos solo hacen zoom por movimiento al punto medio (sensibilidad 0.65, zona muerta 0.004). Deduplicación de palmas <0.08, score handedness ≥0.60 y umbrales de dos manos 3/4 frames. Autorrotación tras 2 s, velocidad 0.6. Tres pestañas: Modelo, Subir modelo (FBX/GLB/GLTF, solo sesión) y Planos y documentos (14 tarjetas). `loadModelFromFile` procesa archivos locales sin red ni persistencia.

### Tarea T-33 — Verificación integrada y documentación
- **Responsable:** CX-02.
- **Estado:** Comandos automatizados y revisión estática completados; navegador no verificado porque el panel Deska requirió cambiar al workspace `web-presentacion` y no había operación de cambio disponible. Pendiente de verificación visual posterior, prueba con webcam real y video I5.2.
- **Evidencia:** gesture-state, hand-overlay, model-registry, model-upload, smoke-assets, build, check-offline y build:portable terminaron con código 0. Script de IDs DOM: ninguna referencia ausente. Búsqueda de colores: sin verdes; solo azules/naranjas. Revisión estática: carga de archivo cableada, modo de controlador según pestaña, autorrotación con cámara apagada condicionada a que el controlador no corra.
