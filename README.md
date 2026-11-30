# Visor Interactivo — Centro Comunitario San Luis

Visor web 3D interactivo con visión por computadora para la presentación de los modelos BIM (Revit → FBX → GLB) del **Centro Comunitario San Luis**. Permite explorar y navegar maquetas arquitectónicas tanto con mouse como mediante reconocimiento de gestos de las manos en tiempo real con **MediaPipe Hand Landmarker**.

---

## Características principales

- **Control multimodal e intuitivo:**
  - **Mouse:** Rotación orbital, paneo y zoom fluidos con Three.js OrbitControls.
  - **Una mano:** Control de rotación del modelo en el espacio mediante la posición de la mano frente a la webcam.
  - **Dos manos:** Control de zoom dinámico abriendo o cerrando la distancia entre ambas manos.
  - **Rotación automática:** Si no se detecta ninguna mano durante 5 segundos, el modelo rota lentamente de manera autónoma para exhibición continua.
- **Rendimiento extremo:** Modelos exportados desde Revit y optimizados a formato **GLB con compresión Meshopt** (~8.7 a 9.4 MB en lugar de ~100 MB de los FBX originales), reduciendo el tiempo de carga de más de 7 segundos a solo **~70 milisegundos (~100x más rápido)** y manteniendo 90–120+ FPS en renderizado.
- **100% Offline y Portable (Sin CDN):** Todos los binarios WASM de MediaPipe, el modelo de visión `hand_landmarker.task`, Three.js y estilos se ejecutan localmente sin depender de internet ni descargas externas.
- **Selector de modelos BIM:** Cambio dinámico entre la maqueta general del **Complejo completo** y el modelo detallado del **Edificio de Educación**.
- **Secciones complementarias:** Visualizador integrado de planos arquitectónicos (imágenes) y documentación técnica (PDFs) embebidos.

---

## Requisitos del sistema

- **Node.js:** Versión 20 o superior.
- **Webcam:** Cámara web conectada y funcional (requerida para los controles por visión).
  > **Nota de seguridad del navegador:** La API de cámara web (`navigator.mediaDevices.getUserMedia`) solo está permitida en contextos seguros: `http://localhost`, `http://127.0.0.1` o mediante conexiones HTTPS.

---

## Uso rápido en desarrollo

Clona el repositorio y ejecuta los siguientes comandos desde la terminal:

```bash
# Navegar a la carpeta de la aplicación
cd app

# Instalar dependencias locales
npm install

# Iniciar servidor de desarrollo
npm run dev
```

Abre en tu navegador la URL indicada (usualmente `http://localhost:5173`). Opcionalmente puedes agregar el parámetro `?debug=1` en la barra de direcciones (`http://localhost:5173/?debug=1`) para visualizar el monitor de FPS y el panel de telemetría de gestos.

---

## Scripts y herramientas reutilizables

Todos los comandos se ejecutan desde el directorio `app/`:

| Comando / Script | Descripción |
|---|---|
| `npm run dev` | Inicia el servidor de desarrollo Vite con Hot Module Replacement en el puerto 5173. |
| `npm run build` | Compila la aplicación web estática optimizada para producción en `app/dist/`. |
| `npm run preview` | Previsualiza localmente la compilación de producción en el puerto 5173. |
| `npm run setup` | Configura los activos offline: descarga `hand_landmarker.task` y copia los binarios WASM de `@mediapipe/tasks-vision` a `public/mediapipe/`. |
| `npm run convert-models` | Pipeline automatizado de conversión de modelos: procesa los FBX originales a GLB con simplificación y compresión Meshopt. *(Requiere tener los FBX originales en la carpeta `fbx_edificio_educacion/`, los cuales no se suben al repositorio por límites de tamaño de GitHub)*. |
| `node tools/verify-originals.mjs` | Verifica la integridad criptográfica (SHA-256) de los modelos FBX originales para asegurar que permanezcan intactos. |
| `npm run build:portable` | Empaqueta la aplicación en la carpeta `portable/` con servidor estático autónomo (`serve.mjs`) y ejecutable de Windows (`iniciar.bat`). |
| `node tools/build-portable.mjs --with-node` | Genera el paquete portable incluyendo una copia local de `node.exe`, permitiendo llevar la demo a equipos sin Node.js instalado. |
| `node tools/check-offline.mjs` | Audita exhaustivamente los archivos compilados en `dist/` para verificar la ausencia absoluta de enlaces o dependencias a CDNs externos. |
| `node tests/gesture-state.test.mjs` | Ejecuta las pruebas unitarias del autómata de estados de gestos, cálculo de rotaciones y temporizador de autorrotación. |

---

## Distribución portable (Llevar a otra computadora)

Para ejecutar la presentación en un equipo de exhibición sin conexión a internet ni herramientas de desarrollo:

1. En tu máquina de desarrollo, genera el paquete con Node.js embebido:
   ```bash
   cd app
   node tools/build-portable.mjs --with-node
   ```
2. Copia la carpeta resultante `portable/` (mediante memoria USB o red local) a la computadora destino.
3. En la computadora destino, simplemente haz **doble clic en `iniciar.bat`**.
   - El script detecta automáticamente el Node.js embebido (o el del sistema si existe), levanta el servidor local HTTP en `http://127.0.0.1:5173` y abre el navegador por defecto.

---

## Controles y navegación

### Navegación 3D
- **Mouse:**
  - Clic izquierdo + arrastrar: Orbitar / rotar modelo.
  - Rueda de desplazamiento: Acercar / alejar (Zoom).
  - Clic derecho + arrastrar: Desplazar vista (Pan).
- **Gestos de mano (Cámara web):**
  - **1 mano detectada:** Mover la mano para rotar la maqueta suavemente.
  - **2 manos detectadas:** Variar la distancia entre manos para hacer zoom in / zoom out.
  - **Sin manos detectadas:** Tras 5 segundos de inactividad, se activa la rotación automática suave.
- **Botón "Centrar vista":** Restaura la posición de la cámara y el enfoque original del modelo activo.

### Secciones de Planos y Documentos
La aplicación cuenta con pestañas laterales para consultar información técnica complementaria:
- **Planos arquitectónicos:**
  - Coloca las imágenes (`.png` o `.jpg`) en `app/public/planos/`.
  - Regístralas en `app/public/planos/planos.json` siguiendo esta estructura:
    ```json
    [
      { "titulo": "Planta General", "archivo": "planta-general.png" },
      { "titulo": "Cortes y Fachadas", "archivo": "cortes.png" }
    ]
    ```
- **Documentos técnicos:**
  - Coloca los archivos `.pdf` en `app/public/documentos/`.
  - Regístralos en `app/public/documentos/documentos.json` con la estructura:
    ```json
    [
      { "titulo": "Memoria Descriptiva", "archivo": "memoria.pdf" },
      { "titulo": "Especificaciones Técnicas", "archivo": "especificaciones.pdf" }
    ]
    ```

---

## Estructura del proyecto

```text
web-presentacion/
├── .gitignore                      # Exclusiones de Git (excluye FBX pesados, dist, portable, node_modules)
├── README.md                       # Documentación principal del proyecto
├── CLAUDE.md                       # Guía de especificaciones y directrices del proyecto
├── AGENTS.md                       # Normas y restricciones para agentes autónomos
├── harness.md                      # Matriz de agentes, roles y desglose de fases
├── plan de implementacion.md       # Hoja de ruta y estado de tareas
├── docs/
│   ├── decisiones.md               # Bitácora técnica y registro de arquitectura
│   └── pruebas.md                  # Registro de pruebas, mediciones de rendimiento y benchmarks
└── app/
    ├── package.json                # Configuración de dependencias y scripts de ejecución
    ├── index.html                  # Punto de entrada HTML de la interfaz web
    ├── vite.config.js              # Configuración de empaquetado de Vite
    ├── public/
    │   ├── models/                 # Modelos 3D optimizados en formato GLB (meshopt)
    │   │   ├── complejo/           # centro_san_luis_complejo_v1.glb (~9.4 MB)
    │   │   └── educacion/          # educacion_detalle_v1.glb (~8.7 MB)
    │   ├── mediapipe/              # Modelo hand_landmarker.task y binarios WASM locales
    │   ├── planos/                 # Catálogo e imágenes de planos arquitectónicos
    │   └── documentos/             # Catálogo y PDFs de especificaciones técnicas
    ├── src/
    │   ├── main.js                 # Orquestación de escena Three.js, animación y ciclo principal
    │   ├── model-loader.js         # Cargador con soporte GLTF/MeshoptDecoder y FBX alternativo
    │   ├── model-selector.js       # Manejador de cambio entre complejo y educación
    │   ├── camera-controls.js      # Controles de cámara, bounds dinámicos y transiciones
    │   ├── hand-controls.js        # Integración con MediaPipe Vision y ciclo de video
    │   ├── gesture-state.js        # Autómata de reconocimiento de gestos de 1 y 2 manos
    │   ├── ui.js                   # Controlador de la interfaz gráfica y navegación
    │   └── styles.css              # Estilos visuales de la aplicación
    ├── tests/
    │   └── gesture-state.test.mjs  # Pruebas unitarias de gestos y autorrotación
    └── tools/
        ├── setup-assets.mjs        # Descarga de assets de visión y copia de WASMs
        ├── convert-models.mjs      # Conversor FBX a GLB con compresión Meshopt
        ├── verify-originals.mjs    # Validador de sumas SHA-256 de archivos fuente
        ├── build-portable.mjs      # Generador del paquete offline autocontenido
        └── check-offline.mjs       # Verificador de cero llamadas CDN en dist/
```

---

## Equipo de trabajo (Matriz de agentes)

| Agente | Motor | Rol | Alcance principal |
|---|---|---|---|
| `CL-01` | Claude Opus | Orquestador | Planificación, revisión de arquitectura, integración y control de calidad. |
| `AG-01` | Antigravity Hydrogen | Ingeniero 3D / Assets | Conversión de modelos FBX → GLB, compresión Meshopt y optimización de carga. |
| `AG-02` | Antigravity Hydrogen | Ingeniero de interacción y portabilidad | Integración de controles Three.js, render loop, paquete portable y auditoría offline. |
| `CX-01` | Codex Luna Default Low | Ingeniero de visión por computadora | MediaPipe Hand Landmarker, tracking de landmarks, autómata de gestos y pruebas. |
| `CX-02` | Codex Luna Default Low | Ingeniero de interfaz y recursos | UI modular, diseño responsivo y catálogo de planos y documentos. |

---

## Estado del proyecto y bitácoras

- Registro de decisiones de arquitectura: [docs/decisiones.md](docs/decisiones.md)
- Registro de pruebas y benchmarks: [docs/pruebas.md](docs/pruebas.md)

### Estado actual:
- [x] Conversión y optimización de maquetas 3D (GLB meshopt: ~8.7–9.4 MB cada una).
- [x] Decodificación Meshopt 100% local en navegador.
- [x] Control orbital y centrado por mouse funcional.
- [x] Autómata de reconocimiento de gestos implementado y validado mediante pruebas unitarias (`gesture-state.test.mjs`).
- [x] Rotación automática tras 5 s de inactividad activa y suave.
- [x] Secciones de planos y documentos con carga bajo demanda.
- [x] Auditoría offline aprobada (cero dependencias de CDN en producción).
- [x] Empaquetado portable con servidor nativo y `iniciar.bat`.
- [ ] **Pendiente:** Prueba de validación visual con cámara web real y operario humano interactuando con los gestos de 1 y 2 manos.
