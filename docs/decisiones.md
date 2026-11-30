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
