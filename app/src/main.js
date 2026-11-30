import * as THREE from "three";
import { createCamera, createCameraControls } from "./camera-controls.js";
import { createModelSelector } from "./model-selector.js";
import * as modelLoader from "./model-loader.js";

const SCENE_BG_COLOR = 0x1e293b;
const INITIAL_MODEL_KEY = "complejo";

// Estado global de la aplicación
let scene = null;
let camera = null;
let renderer = null;
let cameraControls = null;
let handController = null;
let ui = null;

let activeModel = null;
let activeModelKey = null;
let currentLoadRequestId = 0;
let isUserInteracting = false;
let isPageVisible = !document.hidden;
let lastFrameTime = performance.now();

// Medidor ligero de FPS (activado con ?debug=1)
const isDebugMode = new URLSearchParams(window.location.search).get("debug") === "1";
let fpsWidget = null;
let frameCount = 0;
let lastFpsUpdateTime = performance.now();

function createFpsWidget() {
    if (!isDebugMode || fpsWidget) return;
    fpsWidget = document.createElement("div");
    fpsWidget.id = "debug-fps";
    fpsWidget.style.position = "fixed";
    fpsWidget.style.top = "10px";
    fpsWidget.style.right = "10px";
    fpsWidget.style.zIndex = "9999";
    fpsWidget.style.padding = "4px 8px";
    fpsWidget.style.background = "rgba(0, 0, 0, 0.75)";
    fpsWidget.style.color = "#4ade80";
    fpsWidget.style.fontFamily = "monospace";
    fpsWidget.style.fontSize = "12px";
    fpsWidget.style.borderRadius = "4px";
    fpsWidget.style.pointerEvents = "none";
    fpsWidget.textContent = "FPS: --";
    document.body.appendChild(fpsWidget);
}

function updateFps(now) {
    if (!fpsWidget) return;
    frameCount++;
    const elapsed = now - lastFpsUpdateTime;
    if (elapsed >= 500) {
        const fps = Math.round((frameCount * 1000) / elapsed);
        const ms = (elapsed / frameCount).toFixed(1);
        fpsWidget.textContent = `FPS: ${fps} (${ms} ms)`;
        frameCount = 0;
        lastFpsUpdateTime = now;
    }
}

function getSceneContainer() {
    return document.getElementById("scene") || document.body;
}

function setupLights(targetScene) {
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
    targetScene.add(ambientLight);

    const hemisphereLight = new THREE.HemisphereLight(0xf5f9ff, 0x334155, 0.65);
    hemisphereLight.position.set(0, 30, 0);
    targetScene.add(hemisphereLight);

    const sunLight = new THREE.DirectionalLight(0xfff8eb, 1.8);
    sunLight.position.set(18, 28, 16);
    targetScene.add(sunLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fillLight.position.set(-16, 12, -14);
    targetScene.add(fillLight);
}

function disposeModelSafe(modelObj) {
    if (!modelObj) return;
    if (typeof modelLoader.disposeModel === "function") {
        modelLoader.disposeModel(modelObj);
    } else {
        modelObj.traverse?.((child) => {
            if (child.geometry) child.geometry.dispose();
            if (child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                for (const m of mats) m?.dispose?.();
            }
        });
    }
}

async function loadModelWithFallback(key, { onProgress } = {}) {
    const loaderFn = Reflect.get(modelLoader, "loadModel") || modelLoader.loadFbxModel;
    if (typeof loaderFn === "function") {
        return await loaderFn(key, { onProgress });
    }
    throw new Error(`No se encontró función de carga para el modelo "${key}" en model-loader.js`);
}

async function switchModel(key) {
    if (activeModelKey === key && activeModel) return;

    const requestId = ++currentLoadRequestId;
    ui?.setLoading?.(0);

    try {
        const result = await loadModelWithFallback(key, {
            onProgress: (event) => {
                if (requestId !== currentLoadRequestId) return;
                let progress = null;
                if (event.lengthComputable && event.total > 0) {
                    progress = event.loaded / event.total;
                } else if (event.loaded > 0) {
                    progress = Math.min(event.loaded / (100 * 1024 * 1024), 0.95);
                }
                ui?.setLoading?.(progress);
            }
        });

        // Descartar si mientras cargaba se solicitó otro modelo
        if (requestId !== currentLoadRequestId) {
            disposeModelSafe(result?.model);
            return;
        }

        if (activeModel) {
            scene.remove(activeModel);
            disposeModelSafe(activeModel);
            activeModel = null;
        }

        activeModel = result.model;
        activeModelKey = key;
        scene.add(activeModel);

        handController?.setObject?.(activeModel);

        if (cameraControls) {
            cameraControls.fitToObject(activeModel);
        }

        ui?.setActiveModel?.(key);
        ui?.setLoading?.(null);
    } catch (error) {
        if (requestId === currentLoadRequestId) {
            console.error(`Error al cargar modelo [${key}]:`, error);
            ui?.setLoading?.(null);
            ui?.showError?.(`No se pudo cargar el modelo "${key}": ${error.message}`);
        }
    }
}

async function startCamera() {
    const video = document.getElementById("webcam");
    if (!video) return;

    if (!handController) {
        await initHandController();
    }

    if (handController) {
        try {
            await handController.start();
            video.dataset.active = "true";
        } catch (error) {
            console.error("Error al iniciar cámara:", error);
            ui?.showError?.(`Error de cámara: ${error?.message || error}`);
        }
    }
}

async function initUIIntegration() {
    let uiModule = null;
    try {
        uiModule = await import("./ui.js");
    } catch {
        // ui.js aún no existe o no está disponible, se usa fallback abajo
    }

    if (uiModule && typeof uiModule.initUI === "function") {
        try {
            ui = uiModule.initUI({
                onSelectModel: (key) => switchModel(key),
                onStartCamera: () => startCamera(),
                onResetCamera: () => cameraControls?.reset?.()
            });
            return;
        } catch (error) {
            console.warn("Fallo al inicializar ui.js, usando fallback:", error);
        }
    }

    // Fallback tolerante si ui.js no existe
    const fallbackSelector = createModelSelector({
        container: document.getElementById("model-selector"),
        initialModelKey: INITIAL_MODEL_KEY,
        onSelectModel: (config) => switchModel(config.key)
    });

    const loadingPanel = document.getElementById("loading-panel");
    const loadingProgress = document.getElementById("loading-progress");
    const statusEl = document.getElementById("status");
    const statusText = statusEl?.querySelector(".status-text");
    const cameraError = document.getElementById("camera-error");
    const resetBtn = document.getElementById("reset-camera");
    const startCamBtn = document.getElementById("start-camera");

    if (resetBtn) {
        resetBtn.addEventListener("click", () => cameraControls?.reset?.());
    }

    if (startCamBtn) {
        startCamBtn.addEventListener("click", () => startCamera());
    }

    ui = {
        setActiveModel(key) {
            fallbackSelector.setActiveKey(key);
        },
        setLoading(progress) {
            if (loadingPanel) {
                if (progress === null || progress === undefined) {
                    loadingPanel.hidden = true;
                } else {
                    loadingPanel.hidden = false;
                    if (loadingProgress) {
                        loadingProgress.value = Math.max(0, Math.min(1, progress));
                    }
                }
            }
            fallbackSelector.setLoading(progress !== null && progress !== undefined);
        },
        setHandStatus(statusObj) {
            if (!statusEl) return;
            if (statusObj?.state) statusEl.dataset.state = statusObj.state;
            if (statusText && statusObj?.message) statusText.textContent = statusObj.message;
        },
        showError(msg) {
            if (cameraError) {
                cameraError.hidden = false;
                cameraError.textContent = msg;
            }
        },
        showSection() {}
    };
}

async function initHandController() {
    const video = document.getElementById("webcam");
    if (!video || !cameraControls) return;

    try {
        const handModule = await import("./hand-controls.js");
        if (typeof handModule.createHandController === "function") {
            handController = await handModule.createHandController({
                video,
                camera,
                controls: cameraControls.controls,
                onStatus: (status) => {
                    ui?.setHandStatus?.(status);
                }
            });

            if (activeModel) {
                handController.setObject?.(activeModel);
            }
        }
    } catch (error) {
        console.warn("hand-controls.js no disponible o falló:", error);
    }
}

function handleResize(container) {
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    if (!width || !height || !renderer || !cameraControls) return;

    cameraControls.resize(width, height);
    renderer.setSize(width, height);
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(Math.min(dpr, 1.5));
}

function renderLoop(now) {
    if (!isPageVisible) return;
    requestAnimationFrame(renderLoop);

    const deltaSeconds = Math.min((now - lastFrameTime) / 1000, 0.1);
    lastFrameTime = now;

    // Actualizar controlador de manos antes de los controles de cámara
    if (handController) {
        handController.update(deltaSeconds);
    }

    // La rotación automática lenta debe pausarse mientras el usuario usa el mouse y reanudarse después
    if (isUserInteracting && cameraControls?.controls) {
        cameraControls.controls.autoRotate = false;
    }

    cameraControls?.update(deltaSeconds);
    renderer.render(scene, camera);

    if (isDebugMode) {
        updateFps(now);
    }
}

async function init() {
    const container = getSceneContainer();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(SCENE_BG_COLOR);

    setupLights(scene);

    const dpr = window.devicePixelRatio || 1;
    camera = createCamera(width / height);

    renderer = new THREE.WebGLRenderer({
        powerPreference: "high-performance",
        antialias: dpr <= 1
    });
    renderer.setPixelRatio(Math.min(dpr, 1.5));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    cameraControls = createCameraControls(camera, renderer.domElement);

    // Detección de uso de mouse/touch para pausar rotación automática
    const controls = cameraControls.controls;
    controls.addEventListener("start", () => {
        isUserInteracting = true;
    });
    controls.addEventListener("end", () => {
        isUserInteracting = false;
    });

    // Pausa del render cuando la pestaña está oculta
    document.addEventListener("visibilitychange", () => {
        isPageVisible = !document.hidden;
        if (isPageVisible) {
            lastFrameTime = performance.now();
            requestAnimationFrame(renderLoop);
        }
    });

    window.addEventListener("resize", () => handleResize(container));

    if (isDebugMode) {
        createFpsWidget();
    }

    // Iniciar bucle de renderizado
    requestAnimationFrame(renderLoop);

    // Integración tolerante de UI y hand-controls
    await initUIIntegration();
    await initHandController();

    // Carga inicial: únicamente el modelo "complejo"
    await switchModel(INITIAL_MODEL_KEY);

    // Exponer objeto de depuración para validación e inspección
    window.__APP_3D__ = {
        scene,
        camera,
        renderer,
        cameraControls,
        getHandController: () => handController,
        getActiveModel: () => activeModel,
        switchModel
    };
}

init().catch((err) => {
    console.error("Error crítico al inicializar la aplicación:", err);
});
