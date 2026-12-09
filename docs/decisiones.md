# Registro de decisiones técnicas

## 2026-11-30 — Fase 0 (CL-01)

- **D-001:** Se reutiliza el clon existente de `repo-3d-view-model/3D-view-model` en lugar de volver a clonarlo.
- **D-002:** La integridad de los FBX originales se controla con SHA-256 (valores en `docs/pruebas.md`). Cualquier agente puede verificarla con `sha256sum fbx_edificio_educacion/*.fbx`.
- **D-003:** La estructura `app/` se crea vacía; su relación con el repositorio base (si `app/` reemplaza o se integra con `3D-view-model`) se decidirá antes de A1.2.

## 2026-11-30 — Fase 1 (AG-01)

- **D-004:** Se mantiene `app/` como la nueva raíz de la aplicación (`app/src/model-loader.js` y `app/src/main.js`) consumiendo los modelos locales de `app/public/models/`, sin modificar los archivos de `repo-3d-view-model/3D-view-model` ni los FBX originales de `fbx_edificio_educacion/`.
- **D-005:** El modelo `centro_san_luis_complejo_v1.fbx` exportado desde Revit tiene orientación Z-UP y dimensiones sin normalizar (`1130.36 × 104.10 × 1067.27` unidades, centro desplazado `[51.76, -0.81, -21.73]`, 8095 mallas). Se envuelve en un `THREE.Group` contenedor (`loadedModelRoot`) para preservar la rotación automática `-PI/2` en X que aplica `FBXLoader`, y se normaliza dinámicamente a `targetSize: 18` unidades (escala resultante `~0.015924`) centrado en X/Z y apoyado en `y = 0`, con constantes configurables en `MODEL_CONFIGS` (`app/src/model-loader.js`).
- **D-006:** Al iniciar la aplicación solo se carga el modelo del complejo (`loadComplexModel`); `EDUCATION_MODEL_PATH` queda definido en `MODEL_CONFIGS` para carga bajo demanda en A3.2 sin cargarse al arranque.
- **D-007:** Se calibró la iluminación y el fondo de escena (`0x1e293b`, `AmbientLight` 0.45 considerando la luz ambiental embebida en el FBX, `HemisphereLight` 0.65, `DirectionalLight` principal 1.9 y relleno 0.55) y se encapsuló el encuadre automático de cámara (`frameCameraToBounds`) junto con `OrbitControls` con amortiguación para garantizar visibilidad completa del terreno y edificios.

## 2026-11-30 — Tareas A2.1 y A3.1 (AG-02)

- **D-004:** En `app/src/camera-controls.js` se encapsulan `createCamera` y `createCameraControls` usando `OrbitControls` con amortiguación (`DAMPING_FACTOR = 0.06`), `screenSpacePanning = false` y límites de ángulo polar (`MIN_POLAR_ANGLE = 0.08`, `MAX_POLAR_ANGLE = Math.PI * 0.48`) para evitar que la cámara cruce por debajo del terreno.
- **D-005:** `fitToObject` calcula la esfera envolvente (`Box3` / `BoundingSphere`) de cada modelo cargado y ajusta dinámicamente `minDistance`, `maxDistance`, posición y `target` de `OrbitControls`, garantizando que el modelo no se pierda de vista al cambiar entre Complejo y Edificio de Educación.
- **D-006:** En `app/src/model-selector.js` se define `MODELS_CONFIG` con las rutas `/models/complejo/centro_san_luis_complejo_v1.fbx` y `/models/educacion/educacion_detalle_v1.fbx`. El selector bloquea clics concurrentes mientras hay una carga activa y evita recargar el modelo ya activo.
- **D-007:** En `app/src/main.js` la carga de modelos se realiza bajo demanda: al iniciar solo se solicita `complejo`. Antes de agregar un nuevo modelo se ejecuta `releaseActiveModel()` (que remueve de escena y libera geometrías, materiales y texturas del modelo anterior) y se utiliza `loadRequestId` para descartar cargas obsoletas si el usuario cambia rápido de botón.
- **D-008:** Para respetar los límites entre agentes (`AG-01` posee `model-loader.js` y `CX-01` posee `hand-controls.js`), `app/src/main.js` importa dinámicamente `./model-loader.js` y `./hand-controls.js`, y sincroniza `handController?.setObject?.(activeModel)` tras cada cambio de modelo.
- **D-009:** `app/public/index.html` se creó sin enlaces a CDN, con estilos base mínimos en línea para no invadir `app/public/styles.css` (asignado a `CX-02` en C4.1).

## 2026-11-30 — Tareas A2.2, A2.3 y A2.4 (CX-01)

- **D-010:** `app/src/gesture-state.js` mantiene lógica pura para centro de palma (landmarks 0, 5, 9, 13 y 17), zona muerta, deltas de rotación, distancia relativa entre manos y temporizador de ausencia de 5 s. `app/src/hand-controls.js` aplica esos deltas a la cámara mediante coordenadas esféricas de OrbitControls; el modelo no se rota.
- **D-011:** La detección usa `@mediapipe/tasks-vision` local, `BASE_URL` de Vite y modo VIDEO con dos manos; intenta GPU y recurre a CPU. El muestreo se limita a 25 Hz y omite cuadros repetidos de video. La cámara denegada o inaccesible comunica estado `error` sin lanzar la excepción al consumidor.
- **D-012:** Ajustes de gestos: sensibilidad rotacional 5.2, zona muerta 0.004, suavizado rotacional exponencial 12 s⁻¹, suavizado de zoom 10 s⁻¹ y velocidad de autorrotación 0.6 con rampa 2.5 s⁻¹.

## 2026-11-30 — Tareas C4.1, C4.2 y C4.3 (CX-02)

- **D-013:** La interfaz vive en `app/index.html` y `app/src/styles.css`, con tipografía del sistema y recursos visuales ligeros; `app/src/ui.js` administra estado de carga, estado de manos, errores de cámara y navegación entre visor, planos y documentos sin desmontar el visor.
- **D-014:** Planos y documentos se enumeran desde JSON local bajo `BASE_URL`; planos usan imágenes lazy con visor ampliado y PDF se abre en pestaña local.

## 2026-11-30 — Fase 0, A1, A3.2 y Optimización de Rendimiento/Portabilidad (AG-01)

- **D-015:** Se consolida la configuración base en `app/package.json` (`"type": "module"`, Three.js `^0.187.0`, `@mediapipe/tasks-vision` `^1.2.3`, Vite `^8.3.8`) con scripts estandarizados (`dev`, `build`, `preview`, `setup`, `convert-models`, `build:portable`), y `app/vite.config.js` con `base: "./"` para garantizar funcionamiento y enlaces relativos en cualquier entorno portable.
- **D-016:** Creación de rutinas reutilizables en `app/tools/`:
  - `verify-originals.mjs`: valida por SHA-256 los FBX originales contra los hashes inmutables de `docs/pruebas.md`, terminando con código 1 si hay discrepancias.
  - `setup-assets.mjs`: rutina idempotente que verifica SHA-256 de los FBX originales, copia los binarios WASM de `@mediapipe/tasks-vision` a `app/public/mediapipe/wasm/`, descarga localmente `hand_landmarker.task` en `app/public/mediapipe/` y copia los FBX a `app/public/models/` solo si no existen, dejando el entorno 100% listo para modo offline y agentes sin red (CX-01 / CX-02).
- **D-017:** Pipeline de conversión de alta velocidad y compresión (`app/tools/convert-models.mjs`):
  - Convierte los FBX originales a GLB preliminar mediante `fbx2gltf` preservando materiales y geometría con coordenadas corregidas (Z-UP a Y-UP).
  - Optimiza el GLB con `@gltf-transform optimize` aplicando `dedup`, `instance`, `join`, `weld`, `simplify` moderado (error 0.0001) y compresión `meshopt`.
  - Reduce el Complejo de 103.36 MB a 8.99 MB (91.3% reducción) y el Edificio de Educación de 92.47 MB a 8.30 MB (91.0% reducción), cumpliendo el límite de <100 MB de GitHub y la meta de <20 MB por modelo.
- **D-018:** Evolución de `app/src/model-loader.js` con contrato híbrido:
  - `loadModel(key, { onProgress })`: intenta en primera instancia el formato `.glb` optimizado mediante `GLTFLoader` y `MeshoptDecoder` (importado localmente desde `three/examples/jsm/libs/meshopt_decoder.module.js`, sin CDN); en caso de fallo, recurre transparentemente a `FBXLoader`.
  - Optimizaciones de render: desactiva sombras en mallas estáticas (`castShadow = false`, `receiveShadow = false`), congela matrices (`matrixAutoUpdate = false`) y comparte instancias idénticas de materiales en memoria.
  - Mantiene retrocompatibilidad con `loadFbxModel`, `loadComplexModel` y exporta `disposeModel` para liberación recursiva de recursos en GPU/memoria.

## 2026-11-30 — Integración main.js, Rendimiento y Portabilidad (AG-02)

- **D-019:** Reintegración completa y exclusiva de `app/src/main.js`:
  - Escena Three.js calibrada integrando `createCamera` y `createCameraControls` (`camera-controls.js`).
  - Carga inicial única de "complejo" y carga bajo demanda de "educacion" a través de `ui.js` / `model-selector.js`.
  - Liberación segura de modelos previos con `disposeModelSafe` / `disposeModel` de `model-loader.js` (geometrías, materiales y texturas).
  - Control de concurrencia mediante `currentLoadRequestId` para descartar cargas obsoletas ante selecciones rápidas.
  - Integración dinámica y tolerante de `hand-controls.js` (`createHandController`) y `ui.js` (`initUI`), con fallback UI integrado en caso de ausencia.
  - Sincronización del objeto activo con `handController?.setObject(activeModel)` y centrado dinámico con `cameraControls.fitToObject(activeModel)`.
  - En el ciclo de renderizado: ejecución de `handController?.update(dt)` previo a `cameraControls.update(dt)`. Pausa de la autorrotación lenta durante el arrastre con el mouse (`controls.addEventListener("start"/"end")`) y reanudación posterior.
- **D-020:** Optimizaciones de rendimiento ("veloz"):
  - `WebGLRenderer` configurado con `powerPreference: "high-performance"`, antialiasing condicional solo si `devicePixelRatio <= 1` y restricción de `pixelRatio` a máximo 1.5.
  - Sombras desactivadas (`shadowMap.enabled = false`).
  - Planos `near` y `far` de cámara ajustados dinámicamente al radio envolvente (`bounds`) de cada modelo en `fitToObject` (`camera-controls.js`) para evitar artefactos de profundidad y optimizar el descarte de geometría.
  - Pausa del render cuando la pestaña no es visible (`document.hidden` / evento `visibilitychange`), ahorrando ciclos de CPU/GPU.
  - Seguimiento del progreso de carga mediante `onProgress` conectado a `ui.setLoading(progress)`.
  - Medidor de FPS en tiempo real integrado, activable opcionalmente con el parámetro de URL `?debug=1`.
- **D-021:** Rutinas de portabilidad y verificación offline (`app/tools/` y `portable/`):
  - `app/tools/build-portable.mjs`: compila con Vite, copia `dist/` a `../portable/app/` omitiendo los archivos `.fbx` cuando existe versión `.glb` optimizada (reducción de peso de >205 MB a ~54 MB), genera `portable/serve.mjs`, `portable/iniciar.bat` y `portable/LEEME.txt`. Soporta la opción `--with-node` para copiar el binario `node.exe` a `portable/node/node.exe`.
  - `app/tools/check-offline.mjs`: escanea recursivamente `dist/` en busca de URLs de CDNs externos (`jsdelivr`, `unpkg`, `googleapis`, `cdnjs`, etc.) y falla con código 1 si existen referencias remotas.
  - `portable/serve.mjs`: servidor estático HTTP con la biblioteca nativa `node:http` (cero dependencias externas), tipos MIME completos (.wasm, .glb, .task, .fbx, etc.), soporte HEAD/GET, prevención de path traversal, escucha en `127.0.0.1:5173` (contexto seguro requerido para webcam) y apertura automática del navegador.
  - `portable/iniciar.bat`: lanzador Windows por doble clic que detecta `portable\node\node.exe`, en su defecto el Node.js del sistema, o muestra instrucciones claras en pantalla.

## 2026-11-30 — Corrección de Cámara, MediaPipe, Overlay y Sincronización de Contenido (AG-01)

- **D-022:** Corrección integral de `app/src/hand-controls.js` y `app/src/gesture-state.js`:
  - **Causa raíz identificada del fallo de cámara/MediaPipe y rotación con mouse:**
    1) Ausencia de idempotencia y control de estado en `start()`: al invocar `start()` con la cámara ya abierta o en concurrencia, `getUserMedia` fallaba con `NotReadableError` ("Device in use") y lanzaba la excepción `"No se pudo iniciar la cámara o MediaPipe"`.
    2) Propagación de valores no finitos / NaN a `camera.position`: ante deltas sin validar o ratios nulos, las coordenadas de la cámara se corrompían con `NaN`, congelando `OrbitControls` y anulando de forma permanente la interacción con el mouse.
    3) Errores por timestamp no monótono en MediaPipe `detectForVideo`: se implementó un reloj monotónico estrictamente creciente `Math.max(lastMonotonicTimestamp + 1, Math.round(now))`.
    4) Falta de aislamiento ante fallos de GPU: ante errores en el delegado GPU de MediaPipe, se conmuta de fondo y de forma asíncrona al delegado CPU sin bloquear el ciclo de renderizado de Three.js.
    5) Envoltorio global de `update(dt)` en bloque `try / catch`: ante cualquier error inesperado de visión, se reporta estado `error`, se llama a `stop()` limpiamente y se garantiza `controls.enabled = true` para que el mouse nunca deje de responder.
- **D-023:** Nuevo contrato del controlador de manos y ciclo de vida:
  - `createHandController({ video, camera, controls, onStatus, overlayCanvas })`:
    - `start()`: idempotente (reutiliza la promesa en curso o no hace nada si ya corre), inicializa `HandLandmarker` una sola vez y lo reutiliza entre inicios y detenciones.
    - `stop()`: apaga las pistas de la webcam (`track.stop()`), libera `video.srcObject`, limpia el canvas del overlay, desactiva la autorrotación por gestos (`controls.autoRotate = false`, `autoRotateSpeed = 0`) y emite estado `"idle"`.
    - `isRunning()`: expone booleano del estado activo.
- **D-024:** Implementación de `app/src/hand-overlay.js`:
  - Dibuja 21 landmarks y esqueleto óseo en canvas 2D superpuesto, sincronizando dinámicamente su resolución con `videoWidth`/`videoHeight`.
  - Colores distintivos: Mano 1 en Cyan/Celeste (`#38bdf8`) y Mano 2 en Ámbar/Dorado (`#fbbf24`).
  - Detección inteligente de reflejo CSS (`transform: scaleX(-1)`): si el canvas no está espejado por CSS invierte las coordenadas X, y si está espejado por CSS contra-refleja las etiquetas de texto mediante `ctx.scale(-1, 1)` para que las etiquetas "Rotar" y "Zoom" siempre se lean de izquierda a derecha.
- **D-025:** Herramienta de sincronización de contenido (`app/tools/sync-content.mjs` y `npm run sync-content`):
  - Sincroniza archivos `.pdf`, `.png`, `.jpg`, `.jpeg`, `.webp` desde `../documentos` y `../planos` hacia `app/public/documentos` y `app/public/planos`, copiando únicamente si el archivo cambió (comparación de tamaño y `mtimeMs`).
  - Genera `documentos.json` y `planos.json` con metadatos extendidos: `titulo` legible, `archivo`, `tipo` (`"pdf"` | `"imagen"`) y `tamanoMB`.
  - Detección y exclusión de archivos > 50 MB en `.gitignore`: se detectó `Memorias Estructura_Centro de Desarrollo Comunitario Integral.pdf` (55.51 MB) y se añadió a `.gitignore` para cumplir con las políticas de GitHub.

## 2026-11-30 — Navegación Resiliente, Causa Raíz "Failed to fetch", Guía de Gestos y Visor Embebido (AG-02)

- **D-026:** Navegación persistente sin destrucción del visor 3D:
  - Se garantiza que el visor Three.js y su contexto WebGL nunca se destruyan al alternar entre el modelo 3D y las secciones de Documentos o Planos.
  - La visibilidad se controla alternando el atributo `hidden` entre `#scene` y `#content-section`.
  - Tanto el botón "Volver al modelo" como los botones de selector de modelo ("Complejo" y "Edificio de Educación") activan `showSection("modelo")`, invocan `onReturnToModel()` para redimensionar el canvas vía `handleResize()` y reanudan inmediatamente el bucle `renderLoop` mediante `ensureRenderLoop()`.
- **D-027:** Diagnóstico y corrección de causa raíz de "Failed to fetch" en carga de modelos:
  - **Causa raíz 1 (Resolución de rutas):** Las referencias absolutas directas (`/models/...`) no resolvían correctamente bajo prefijos de subruta o servidores con `base: "./"`. Se implementó `resolveModelUrl()` en `main.js` componiendo URLs canónicas contra `import.meta.env.BASE_URL` y la ubicación del documento.
  - **Causa raíz 2 (Soporte HTTP Range 206 en servidor portable):** Para archivos binarios grandes (.glb) y documentos PDF, los navegadores emiten solicitudes con cabecera `Range: bytes=start-end`. El servidor `serve.mjs` anterior respondía con descargas completas sin cabeceras Range, provocando abortos de fetch. Se implementó soporte nativo de Range requests devolviendo HTTP 206 y streams parciales `fs.createReadStream(filePath, { start, end })`.
  - **Causa raíz 3 (Normalización de rutas y CORS en Windows):** En `serve.mjs` se añadió soporte universal CORS (`Access-Control-Allow-Origin: *`) y se corrigió la prevención de path traversal para que sea case-insensitive en Windows, evitando bloqueos 403 espurios.
- **D-028:** Control de cámara interactivo on/off y guía visual de gestos:
  - El botón `#start-camera` conmuta de forma reactiva entre "Activar cámara" y "Apagar cámara" invocando `handController.start()`, `stop()` e `isRunning()`. Ante cualquier error de captura o denegación de permisos, se captura la excepción, se notifica al usuario y el botón vuelve al estado "Activar cámara".
  - En el ciclo de render (`renderLoop`), la llamada a `handController.update(dt)` se protegió dentro de un bloque `try/catch` para asegurar que ningún error de visión interrumpa el renderizado 3D ni el control por mouse.
  - Se incorporó la guía visual `#gesture-guide` con las tres reglas del sistema, resaltando en tiempo real con la clase `.is-active` la regla asociada al estado actual de `onStatus` ("one-hand", "two-hands", "no-hand").
- **D-029:** Integración geométrica exacta de canvas overlay y webcam:
  - El contenedor `.webcam-container` agrupa `<video id="webcam">` y `<canvas id="hand-overlay">` con posicionamiento absoluto compartido, relación de aspecto 4:3 y regla de espejo CSS sincronizada (`transform: scaleX(-1)`).
  - El canvas cuenta con `pointer-events: none` y se entrega como `overlayCanvas` al inicializar `createHandController`, permitiendo el trazado en vivo de los 21 landmarks sin interferir con la interacción de la página.
- **D-030:** Visor embebido para documentos y planos con tolerancia a codificación URI:
  - Lectura de `documentos.json` y `planos.json` con metadatos de tamaño y tipo.
  - Los archivos PDF se muestran en un visor embebido (`<iframe class="document-frame">`) con barra de herramientas que incluye "← Volver a la lista" y enlace directo "Abrir en pestaña nueva" (`target="_blank"`).
  - Para los planos en imagen se mantiene la apertura en modal de alta resolución.
  - Todas las rutas a archivos con espacios o caracteres con acento/eñe se codifican mediante `encodeURIComponent(item.archivo).replace(/%2F/g, "/")`.
  - Se actualizó `build-portable.mjs` para ejecutar `sync-content.mjs` en el paso preliminar, garantizando que los archivos pesados (>50 MB) omitidos de Git sí se transfieran a la carpeta portable final.


## 2026-11-30 — Fase 9: Desplazamiento con Puño, Zoom Acumulativo y Paleta Estricta Azul/Naranja (AG-01 / AG-02)

- **D-031 (T-15, AG-01):** Evolución del control gestual con una mano en `gesture-state.js` y `hand-controls.js`:
  - Mano abierta = rotación orbital (`"rotating"`).
  - Puño cerrado = desplazamiento en plano de cámara (`"panning"`) restringido a una caja envolvente de `1,5×` el tamaño del modelo.
  - Pellizco índice–pulgar = zoom acumulativo tipo embrague/trinquete (`"zooming"`) con ventana inicial de estabilización (~120 ms), límites estrictos `0,35×` a `4×` el radio envolvente del modelo y frenado cuadrático suave en el 15% extremo del rango.
  - Overlay 2D (`hand-overlay.js`) migrado a azul claro derivado de `#156082` y naranja `#e5871b`.
- **D-032 (T-16 y T-17, AG-02):** Unificación cromática estricta en azul `#156082` y naranja `#e5871b`:
  - Superficies derivadas del azul `#156082`: `#06141c` (fondo), `#0a1f2b` (cabecera), `#0f2c3d` (tarjetas/paneles), `#5ea3c7` / `#72bde4` (estados informativos e insignias PDF); texto `#e6f0f5` / `#9fb8c6`.
  - Se eliminaron todos los colores fuera de la paleta: amarillo `#eab308`, celeste `#38bdf8`, morado `#a855f7`, rojo `#f87171` / `#fecaca` y grises slate `#1e293b` / `#0f172a` / `0x93c5fd`.
  - Las advertencias y errores usan exclusivamente naranja `#e5871b` junto al icono `⚠` para distinguirse sin introducir rojo.
  - En el carrusel (`carousel.js`), los archivos PDF e imágenes se diferencian mediante insignia azul claro con icono de documento (`PDF`) frente a insignia naranja con icono de imagen (`IMAGEN`).


## 2026-11-30 — Fase 10: Zoom hacia el Punto del Pellizco, Retorno sin Saltos y Registro Dinámico de Modelos (AG-01 / AG-02)

- **D-033 (T-22, AG-01):** Precisión gestual y registro dinámico en `gesture-state.js`, `hand-controls.js`, `model-loader.js` y `convert-models.mjs`:
  - Zoom por pellizco dirigido hacia el punto apuntado: al iniciar el pellizco se lanza un `Raycaster` contra el modelo activo (o contra el plano perpendicular en `target` como respaldo) fijando un ancla 3D estable durante ese pellizco, con límites `0,35×`–`4×` y caja de pan `1,5×`.
  - Filtro adaptativo One Euro en palma y razón de pellizco; reinicio de referencias al perder la mano, periodo de gracia de `300 ms`, descarte de `2 frames` al reaparecer y atenuación en bordes.
  - Incremento de sensibilidades `~1,5×` (rotación `7,8`, pan `2,7`, zoom `3,3`) e intervalo de inferencia reducido a `25 ms` (40 Hz).
  - `getModelRegistry()` en `model-loader.js` lee y valida `app/public/models/modelos.json` con caché y respaldo interno; `convert-models.mjs` procesa dicho registro y soporta `--only <key>`.
- **D-034 (T-23, AG-02):** Menú dinámico desde `modelos.json`, resiliencia de UI y empaquetado portable:
  - `app/public/models/modelos.json` centraliza la definición declarativa de modelos; `model-selector.js`, `ui.js` y `main.js` construyen el menú desplegable dinámicamente, habilitan scroll vertical con `>6` modelos y, ante cualquier error de carga, muestran aviso naranja con `⚠` conservando el modelo anterior activo.
  - `build-portable.mjs` incorpora `modelos.json` en `portable/app/models/` y omite los `.fbx` cuyo `.glb` optimizado exista.

## 2026-12-01 — Fase 11: Corrección de Inicialización/Contenidos y Esquema de Gestos a Dos Manos (AG-01 / AG-02)

- **D-035 (T-25, AG-02):** Corrección de la regresión de `671acc5` en arranque de UI y resolución de activos:
  - `main.js` importa `initUI` de forma estática e inicializa la interfaz en `0 ms` con `DEFAULT_MODEL_REGISTRY` y botones base en `#model-menu-list`, ejecutando `initHandController()` y `loadModelRegistry()` (con timeout de `4 s`) sin bloquear los listeners del menú ni de las secciones.
  - `resolvePublicAssetUrl` y `resolveContentFileUrl` normalizan rutas contra `BASE_URL` evitando codificar comas como `%2C` para mantener compatibilidad simultánea con `decodeURI` (Vite/`sirv`) y `decodeURIComponent` (`serve.mjs`), respaldado por `app/tests/smoke-assets.test.mjs`.
- **D-036 (T-26, AG-01):** Rediseño del control gestual 3D a una y dos manos (`numHands: 2`) y robustez de cámara:
  - En modo modelo se eliminaron puño y pellizco: `1` mano rota el modelo (`"rotating"`); `2` manos separándose/juntándose hacen zoom hacia el punto medio proyectado por `Raycaster` (`"zooming"`); `2` manos moviéndose juntas desplazan la vista (`"panning"`), con confirmación de `3 frames` para la segunda mano y bloqueo por gesto dominante con histéresis. En modo carrusel se mantienen `swipe` y `pinch-tap` con una mano.
  - `hand-controls.js` resuelve rutas de MediaPipe a URLs absolutas sin doble barra, preserva timestamps monótonos entre ciclos `stop()`/`start()`, aplica fallback `{ video: true }` ante `OverconstrainedError` y protege `computeZoomAnchor` con `try/catch` sin modelo cargado.
- **D-037 (T-27, AG-02):** Sincronización de guía visual de gestos y mensajes de estado:
  - Se actualizaron `[data-guide-group="model"]` en `app/index.html` y `HAND_MESSAGES` en `app/src/ui.js` con los textos e iconos de 1 y 2 manos (`rotating` 🖐, `zooming` 👐, `panning` 🙌, `no-hand` 🔄), eliminando cualquier referencia a puño o pellizco en modo 3D.
- **D-038 (2026-12-03):** Speckle usa stale-while-revalidate con copia IndexedDB/GLB inmediata; la consulta de versión y sustitución del modelo ocurren en segundo plano. El GLB de respaldo se optimiza con gltf-transform (`dedup`, `weld`, quantize y Meshopt) y se excluye de Git por >50 MB, pero se conserva en `build-portable`. `app.speckle.systems` es la excepción de red funcional de la pestaña de prueba; `odml.pa.googleapis.com/v1/log` es telemetría inerte de MediaPipe.
- **D-039 (2026-12-03):** Zoom profundo conserva `minDistance = max(0.05, radio × 0.002)` y dolly-through; la autorrotación se inhibe si cámara-target < `0.3 × radio` o el modelo activo es Speckle.
- **D-040 (2026-12-03, CX-01):** Se conservó `ZOOM_SENSITIVITY = 0.65` para acercamiento y se añadió `ZOOM_OUT_GAIN = 1.5` (ganancia ×2,3 para alejar), con refuerzo logarítmico al aproximarse al límite profundo. El pan gestual usa `PAN_GAIN = 6.75` (antes `PAN_SENSITIVITY = 2.7`) más escala por distancia cámara-objetivo, manteniendo One Euro y referencias de reentrada.
- **D-041 (2026-12-03, CX-01):** Después de 5000 ms sin manos ni interacción de mouse/touch, `camera-controls.js` recentra al centro del modelo activo en 1 s con easing. La autorrotación conserva 2000 ms y puede continuar después del recentrado; una interacción cancela la transición. El temporizador aislado en `idle-recenter.js` permite pruebas deterministas.

- **D-042 (2026-12-03, AG-02):** El conteo de inactividad en `main.js` y `idle-recenter.js` solo corre cuando `handController.isHandDetected()` es `false` (incluyendo la gracia de 300 ms en `hand-controls.js`). Se eliminó la activación paralela de `OrbitControls.autoRotate` en `hand-controls.js` y se añadió `cancelIdleRecenter()` en `camera-controls.js` para cancelar al instante cualquier recentrado o giro si aparece una mano. Además se incorporó el control `"Centrar y girar tras"` en `#viewport-hud` (0.5–60 s, paso 0.5, casilla *Auto* / 0 = desactivado) persistente en `localStorage` (`sanluis.idleSeconds`).


## 2026-12-03 - Embrague de zoom y tiempo editable (CX-01)

- **D-043:** El zoom a dos manos queda enganchado con dos punos cerrados; la distancia usa muneca y bases de palma (landmarks 0/5/9/17). Dos palmas abiertas pausan con estado y overlay gris punteado. El cambio de pose se reancla tras 3 frames. La misma regla aplica al detalle y preserva sensibilidad, limite por frame, gracia de 300 ms y dolly-through.
- **D-044:** El tiempo de recentrado es un campo de texto decimal, acepta coma o punto y aplica con Enter o blur. Se normaliza a 0.5-60 s (0 desactiva), conserva Auto y persiste en `sanluis.idleSeconds`.


## 2026-12-05 — Sensibilidad unificada y optimización 60 FPS en cámara y render loop (AG-02)

- **D-045 (`app/src/camera-controls.js`):** Se conectó `normalizeSensitivityConfig` / `SENSITIVITY_DEFAULTS` (`./sensitivity.js`) en `createCameraControls`, exponiendo `setSensitivity(next)` y `getSensitivity()` para escalar proporcionalmente `OrbitControls.rotateSpeed`, `panSpeed`, `zoomSpeed` y el paso de dolly-through (`wheelDolly`). Además se optimizó `update(dt)` eliminando la asignación por frame de `THREE.Vector3()` mediante `dollyDirectionScratch` y ejecutando `camera.updateProjectionMatrix()` solo cuando `Math.abs(nextNear - camera.near) > 1e-4 || Math.abs(nextFar - camera.far) > 1e-3`.
- **D-046 (`app/src/main.js`):** Se integró `loadSensitivity` / `saveSensitivity` en `main.js` sincronizando `ui`, `cameraControls`, `handController` y `window.__APP_3D__` (`getSensitivity` / `setSensitivity`). Para sostener 60 FPS durante la navegación 3D, `asciiBg.pause()` se activa mientras el usuario interactúa con mouse, rueda o gestos de cámara (`rotating`/`panning`/`zooming`) y se reanuda tras ~300 ms de reposo. También se limpió el mojibake de cadenas UTF-8 en `main.js`.

- **D-047 (T-61, AG-01):** Corrección de decodificación SGEO para unidades en pies (`6 = ft` en offset 8 del header SGEO en `decodeSgeoMesh`), priorización del GLB optimizado sobre caché IndexedDB de misma versión y sincronización de `app/public/models/speckle.json` con los dos modelos reales: **Complejo** (`369e4cd059.glb`, 12.08 MiB, 191 mallas / 2,485,239 triángulos efectivos) y **Edificio Educación** (`aff8a2f91c.glb`, 4.75 MiB, 113 mallas / 1,693,820 triángulos efectivos).
- **D-048 (T-62, CX-02):** Se añadió DPR dinámico adaptativo durante interacción en `main.js`, pausa de render WebGL fuera del visor 3D, métricas `DC / Tris / DPR` en `?debug=1`, etiqueta **Edificio Educación** en `app/index.html` y protección de `embedToken` en `app/src/ui.js`.
- **D-049 (T-63, AG-02):** Se actualizó `app/tests/smoke-assets.test.mjs` para validar las entradas activas (`369e4cd059` y `aff8a2f91c`) y se eliminaron los archivos obsoletos `b94f356e70.glb` y `b94f356e70.json` para mantener ligero el paquete `portable/`.
- **D-050 (T-64, AG-01):** Se eliminó `bakeSmallInstancedMeshes` y las pasadas destructivas de `sync-speckle.mjs`, se incrementó `IDB_VERSION = 2` en `speckle-loader.js` para purgar cachés antiguos en IndexedDB y se regeneraron ambos GLB (`369e4cd059.glb` de `21.47 MiB` con `624` mallas y `aff8a2f91c.glb` de `4.18 MiB` con `331` mallas) con `relErr < 0.002%` y `outliers = 0`.
- **D-051 (T-65, CX-01):** Se incorporó `ActiveModelContainer` único en `app/src/main.js` para evitar modelos sobrepuestos al alternar pestañas, liberación de cámara en `pagehide`/`beforeunload` y reintento `{ video: true }` con enumeración multi-dispositivo `videoinput` ante `NotReadableError`/`Could not start video source` en `app/src/hand-controls.js`.
- **D-052 (T-67, AG-02):** Se regeneró `portable/` y se verificó en navegador real (`portable/serve.mjs`) que tanto Complejo como Edificio Educación mantienen `ActiveModelContainer.children.length === 1`, `Box3` íntegro (`0` submallas fuera de límites) y `0` errores de consola tras alternar pestañas.
- **D-053 (T-68/T-69/T-70, CX-01/CX-02/AG-02):** Se incorporó el selector de cámara (`#camera-device-select` y `#refresh-cameras` en `.camera-panel`) con persistencia en `localStorage` bajo `sanluis.cameraDeviceId` (`""` = Automática elimina la clave). En `hand-controls.js`, el modo automático prioriza webcams físicas sobre cámaras virtuales/Enlace Móvil (`isLikelyVirtualCamera` / `sortVideoDevicesForAuto`), permite cambio en vivo sin recrear `HandLandmarker` (`setDeviceId`), escucha `devicechange` y expone `probeVideoDevices()`. `main.js` conecta `onSelectCameraDevice`, `onRefreshCameras`, `onCamerasChange` y los helpers de depuración en `window.__APP_3D__`, respaldado por `app/tests/camera-devices.test.mjs`.
- **D-054 (T-71/T-72/T-73/AG-02, 2026-12-05):** Optimizaciones puras de rendimiento sin alterar lógica funcional:
  - **Visión y overlay (`hand-controls.js`, `hand-overlay.js`):** raycast de zoom restringido a 6 mallas pequeñas precalculadas con `Box3`; captura `320×240` ideal (máx `640×480` a 30 fps) para MediaPipe; `overlay.resize` y `overlay.draw` solo cuando cambia detección/modo; caché de `cssMirrored` (sin `getComputedStyle` por frame), omisión de `clearRect` vacío y batching de articulaciones.
  - **Materiales e instanciado (`speckle-loader.js`):** conversión de materiales sólidos sin texturas de `MeshStandardMaterial` a `MeshLambertMaterial`/`MeshPhongMaterial` en `optimizeSpeckleScene` con `INSTANCE_MERGE_THRESHOLD = 16`, reduciendo draw calls ~30% (`624 → 444` en Complejo y `331 → 225` en Educación).
  - **Render bajo demanda y DPR (`main.js`, `camera-controls.js`):** render WebGL bajo demanda en reposo (`settledFrames`), conteo cacheado `activeModelTriangleCount`, DPR adaptativo con histéresis en `main.js` y hot path sin asignaciones en `camera-controls.js`.
  - **Simplificación GLB (`app/tools/sync-speckle.mjs`):** en el perfil `balanced`, se ajustó `simplifyRatio` de `0.45` a `0.0` (manteniendo `error: 0.004` y `lockBorder: true`, sin `bakeSmallInstancedMeshes` ni cuantización burda), reduciendo triángulos en Complejo (`10.95M → 10.47M`) y Educación (`2.55M → 2.25M`) con `Box3` íntegro (`outliers = 0`), resultando en `23.26 MiB` (`369e4cd059.glb`) y `5.48 MiB` (`aff8a2f91c.glb`).
- **D-055 (T-78/T-79, CX-02/AG-02, 2026-12-05):** Panel colapsable y desvanecible `#speckle-panel` en `#viewport-hud` bajo el botón compacto `#speckle-panel-toggle` ("Link Speckle") para ahorrar espacio sobre el visor 3D. Se preservan todos los IDs Speckle existentes, la paleta estricta azul `#156082` / naranja `#e5871b`, soporte `prefers-reduced-motion`, alineación horizontal acotada al viewport, exclusión mutua con `#sensitivity-panel`, cierre por clic exterior o `Escape`, apertura automática ante error o vínculo sin configurar, y auto-desvanecimiento no intrusivo cuando el puntero y el foco salen del panel.

## 2026-12-09 — Bloqueo de visión a una sola persona y visor PDF directo lámina por lámina en Planos

- **D-056 (Visión a una sola persona en `app/src/hand-controls.js` y `app/src/gesture-state.js`):** Se incrementó `NUM_HANDS = 4` en MediaPipe para que el sistema pueda detectar simultáneamente manos de terceros en el encuadre y filtrarlas de forma determinista hacia un único operador activo:
  - Descarte de manos pequeñas o lejanas mediante `MIN_PALM_SIZE = 0.055`, priorizando las palmas más cercanas al sensor (`size`, luego `score`).
  - Validación de coherencia de pareja para gestos a dos manos: relación de tamaño (`PAIR_MIN_SIZE_RATIO = 0.65`), lateralidad opuesta (`Left`/`Right` cuando está disponible) y límites de separación total y vertical proporcionales al tamaño de palma (`PAIR_MAX_DISTANCE_PALM_MULT = 7.5`, `PAIR_MAX_DISTANCE_MIN = 0.75`, `PAIR_MAX_VERTICAL_PALM_MULT = 3.8`, `PAIR_MAX_VERTICAL_MIN = 0.35`).
  - Bloqueo temporal de operador con gracia de `OPERATOR_LOCK_GRACE_SECONDS = 1.0` s (`OPERATOR_MATCH_MAX_DIST = 0.32`, `OPERATOR_SIZE_MIN_RATIO = 0.55`) para evitar saltos hacia manos de otras personas durante oclusiones breves.
- **D-057 (Consolidación de Planos en un único PDF en `app/public/planos/`):** Se sustituyeron los 10 archivos PDF individuales de `app/public/planos/` por el compendio único `Final para imprimir_compressed.pdf` (34 láminas, `29.42 MB`, debajo del límite de 50 MB de Git), actualizando `app/public/planos/planos.json` y `app/tools/build-portable.mjs`. `app/public/documentos/` (4 documentos + `documentos.json`) se mantuvo completamente intacto.
- **D-058 (Vista directa de Planos y control gestual lámina por lámina en `app/src/ui.js`, `app/src/main.js`, `app/src/gesture-state.js` y `app/src/styles.css`):**
  - Al abrir la pestaña **Planos y documentos**, la sub-vista **Planos** abre directamente el visor PDF en `Final para imprimir_compressed.pdf` (Lámina 1 / 34) con `ui.getMode() === "detail"`, sin pasar por una tarjeta intermedia ni permitir que `detail-close` cierre la vista directa; la sub-vista **Documentos** conserva el carrusel 3D con los 4 documentos (`ui.getMode() === "carousel"`).
  - El visor PDF renderiza lámina por lámina con controles `‹ Anterior` / `Siguiente ›`, selector numérico de lámina y re-renderizado nítido bajo demanda al hacer zoom (`1×–8×`).
  - Se añadieron el gesto `{ type: "detail-page", direction: "next" | "prev" }` (deslizar palma abierta en modo detalle, con `DETAIL_PAGE_HORIZONTAL_RATIO = 1.25` y `DETAIL_CLOSE_VERTICAL_RATIO = 1.4`) junto con `detail-pan` y `detail-zoom`, conectados en `main.js` hacia `ui.nextDetailPage()`, `ui.prevDetailPage()` y `ui.goToDetailPage(page)`.
