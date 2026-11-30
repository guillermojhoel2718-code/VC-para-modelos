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
| `I5.1` | Prueba integral con webcam física en entorno real | `CL-01` / Usuario | Pendiente (hardware usuario) |
| `I5.2` | Grabación de video demostrativo de respaldo | `CL-01` / Usuario | Pendiente (a cargo de usuario) |

