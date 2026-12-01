import * as THREE from "three";
import { createCamera, createCameraControls } from "./camera-controls.js";
import {
    createModelSelector,
    loadModelRegistry,
    getInitialModelEntry,
    normalizeModelRegistry
} from "./model-selector.js";
import * as modelLoader from "./model-loader.js";
import { createAsciiBackground } from "./ascii-fx.js";
import { initUI } from "./ui.js";

// Estado global de la aplicación
let scene = null;
let camera = null;
let renderer = null;
let cameraControls = null;
let handController = null;
let handControllerInitPromise = null;
let lastHandControllerInitError = null;
let ui = null;
let asciiBg = null;

let modelRegistry = [];
const modelRegistryMap = new Map();

let activeModel = null;
let activeModelKey = null;
let currentLoadRequestId = 0;
let isUserInteracting = false;
let isPageVisible = !document.hidden;
let isRenderLoopRunning = false;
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
    fpsWidget.style.background = "rgba(6, 20, 28, 0.88)";
    fpsWidget.style.color = "#e5871b";
    fpsWidget.style.fontFamily = '"Cascadia Mono", Consolas, monospace';
    fpsWidget.style.fontSize = "12px";
    fpsWidget.style.borderRadius = "4px";
    fpsWidget.style.border = "1px solid rgba(229, 135, 27, 0.4)";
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
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.55);
    targetScene.add(ambientLight);

    const hemisphereLight = new THREE.HemisphereLight(0xf5f9ff, 0x0f2c3d, 0.65);
    hemisphereLight.position.set(0, 30, 0);
    targetScene.add(hemisphereLight);

    const sunLight = new THREE.DirectionalLight(0xfff8eb, 1.8);
    sunLight.position.set(18, 28, 16);
    targetScene.add(sunLight);

    const fillLight = new THREE.DirectionalLight(0x5ea3c7, 0.55);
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

function syncRegistryCache(list) {
    modelRegistry = Array.isArray(list) ? list : [];
    modelRegistryMap.clear();
    for (const item of modelRegistry) {
        if (item?.key) {
            modelRegistryMap.set(item.key, item);
        }
    }
}

/**
 * Resuelve una ruta de modelo contra el base URL de Vite y la ubicación actual
 * para evitar fallos de fetch en modos portable o bajo subrutas relativas.
 */
function resolveModelUrl(rawPath) {
    if (!rawPath) return rawPath;
    if (/^(https?:|blob:|data:)/i.test(rawPath)) return rawPath;
    let clean = rawPath.trim();
    if (clean.startsWith("./")) {
        clean = clean.slice(2);
    } else if (clean.startsWith("/")) {
        clean = clean.slice(1);
    }
    const base = import.meta.env.BASE_URL || "./";
    return new URL(clean, new URL(base, window.location.href)).href;
}

async function loadModelWithFallback(key, { onProgress } = {}) {
    const loaderFn = Reflect.get(modelLoader, "loadModel") || modelLoader.loadFbxModel;
    if (typeof loaderFn !== "function") {
        throw new Error(`No se encontró función de carga para el modelo "${key}" en model-loader.js`);
    }

    const hasLoaderRegistry = typeof Reflect.get(modelLoader, "getModelRegistry") === "function";

    // Si la clave no está en el caché inicial, refrescar el registro por si cambió modelos.json
    let entry = modelRegistryMap.get(key) || null;
    let didForceReload = false;
    if (!entry) {
        try {
            const refreshed = await loadModelRegistry(modelLoader, { forceReload: true });
            syncRegistryCache(refreshed);
            ui?.setModels?.(refreshed, activeModelKey);
            entry = modelRegistryMap.get(key) || null;
            didForceReload = true;
        } catch {
            // Si no se pudo refrescar, continuar con los datos disponibles
        }
    }

    // Cuando model-loader.js exporta getModelRegistry(), delegar la resolución directamente a AG-01
    if (hasLoaderRegistry) {
        return await loaderFn(key, {
            onProgress,
            ...(didForceReload ? { registryOptions: { forceReload: true } } : {})
        });
    }

    const legacyConfig = modelLoader.MODEL_CONFIGS?.[key];
    const glbSource = entry?.glb || legacyConfig?.glbPath || "";
    const fbxSource = entry?.fbx || legacyConfig?.fbxPath || legacyConfig?.path || "";

    const configOverride = {};
    if (glbSource) {
        configOverride.glbPath = resolveModelUrl(glbSource);
    }
    if (fbxSource) {
        const resolvedFbx = resolveModelUrl(fbxSource);
        configOverride.fbxPath = resolvedFbx;
        configOverride.path = resolvedFbx;
    }
    if (entry?.upAxis === "y" || entry?.upAxis === "z") {
        configOverride.upAxis = entry.upAxis;
    }

    const overrideArg = Object.keys(configOverride).length > 0 ? configOverride : undefined;

    try {
        return await loaderFn(key, { onProgress, configOverride: overrideArg });
    } catch (error) {
        // Respaldo transitorio únicamente mientras model-loader.js aún no exporte getModelRegistry()
        const hasLoaderRegistry = typeof Reflect.get(modelLoader, "getModelRegistry") === "function";
        const isUnknownLegacyKey = /Clave de modelo desconocida/i.test(error?.message || "");
        if (!hasLoaderRegistry && isUnknownLegacyKey && entry && (glbSource || fbxSource)) {
            const templateKeys = Object.keys(modelLoader.MODEL_CONFIGS || {});
            const templateKey = templateKeys[0];
            if (templateKey) {
                const strictOverride = {
                    glbPath: glbSource ? resolveModelUrl(glbSource) : null,
                    fbxPath: fbxSource ? resolveModelUrl(fbxSource) : null,
                    path: fbxSource ? resolveModelUrl(fbxSource) : null,
                    ...(entry.upAxis === "y" || entry.upAxis === "z"
                        ? {
                            rotationOffset: entry.upAxis === "z"
                                ? { x: -Math.PI / 2, y: 0, z: 0 }
                                : { x: 0, y: 0, z: 0 }
                        }
                        : {})
                };
                const fallbackResult = await loaderFn(templateKey, {
                    onProgress,
                    configOverride: strictOverride
                });
                if (fallbackResult?.model) {
                    fallbackResult.model.userData.modelKey = key;
                }
                return fallbackResult;
            }
        }
        throw error;
    }
}

async function switchModel(key) {
    if (!key) return;
    if (activeModelKey === key && activeModel) {
        ui?.clearError?.({ onlyModelError: true });
        ui?.setActiveModel?.(key);
        return;
    }

    const previousModelKey = activeModelKey;
    const hadActiveModel = Boolean(activeModel);
    const targetEntry = modelRegistryMap.get(key);
    const targetLabel = targetEntry?.nombre || key;

    const requestId = ++currentLoadRequestId;
    ui?.setLoading?.(0);

    try {
        const result = await loadModelWithFallback(key, {
            onProgress: (event) => {
                if (requestId !== currentLoadRequestId) return;
                // Usar NaN (indeterminado) cuando aún no hay total computable para no cerrar loadingPanel prematuramente
                let progress = NaN;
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

        ui?.clearError?.({ onlyModelError: true });
        ui?.setActiveModel?.(key);
        ui?.setLoading?.(null);
    } catch (error) {
        if (requestId === currentLoadRequestId) {
            console.error(`Error al cargar modelo [${key}]:`, error);
            ui?.setLoading?.(null);

            // Si había un modelo activo previo, mantenerlo intacto en el visor y en el menú
            if (hadActiveModel && previousModelKey) {
                activeModelKey = previousModelKey;
                ui?.setActiveModel?.(previousModelKey);
                ensureRenderLoop();
            }

            const detail = error?.message || "archivo no disponible";
            ui?.showError?.(
                `⚠ No se pudo cargar el modelo "${targetLabel}": ${detail}`,
                { preserveCamera: true }
            );
        }
    }
}

/**
 * Alterna el estado de la cámara entre encendida y apagada usando el contrato
 * de handController (start / stop / isRunning).
 */
async function toggleCamera() {
    if (!handController) {
        ui?.setCameraLoading?.(true);
        try {
            await initHandController();
        } finally {
            ui?.setCameraLoading?.(false);
        }
    }

    if (!handController) {
        const reason = lastHandControllerInitError?.message
            ? `: ${lastHandControllerInitError.message}`
            : "";
        ui?.showError?.(`No se pudo inicializar el controlador de manos${reason}`);
        return;
    }

    const isRunning = typeof handController.isRunning === "function"
        ? handController.isRunning()
        : false;

    if (isRunning) {
        // Apagar cámara
        try {
            handController.stop?.();
        } catch (error) {
            console.warn("Aviso al detener controlador de manos:", error);
        }
        ui?.setCameraActive?.(false);
    } else {
        // Activar cámara
        ui?.setCameraLoading?.(true);
        try {
            await handController.start();
            const nowRunning = typeof handController.isRunning === "function"
                ? handController.isRunning()
                : true;
            ui?.setCameraActive?.(nowRunning);
            if (!nowRunning) {
                ui?.showError?.("La cámara no está disponible. Puedes explorar el modelo con el mouse.");
            } else {
                requestAnimationFrame(() => handleResize(getSceneContainer()));
            }
        } catch (error) {
            console.warn("Aviso al iniciar cámara:", error);
            ui?.setCameraActive?.(false);
            ui?.showError?.(`Error de cámara: ${error?.message || error}`);
        } finally {
            ui?.setCameraLoading?.(false);
        }
    }
}

/**
 * Callback ejecutado al regresar al modelo desde Documentos o Planos:
 * redimensiona canvas, reajusta cámara a objeto activo y reanuda render loop.
 */
function handleReturnToModel() {
    isPageVisible = true;
    asciiBg?.resume?.();

    if (handController && typeof handController.setMode === "function") {
        try {
            handController.setMode("model");
        } catch (e) {
            console.warn("Aviso al restaurar modo de gestos:", e);
        }
    }

    requestAnimationFrame(() => {
        const container = getSceneContainer();
        handleResize(container);
        if (activeModel && cameraControls) {
            cameraControls.fitToObject(activeModel);
        }
        lastFrameTime = performance.now();
        ensureRenderLoop();
    });
}

function handleSectionChange(section) {
    const mode = section === "modelo" ? "model" : "carousel";
    if (handController && typeof handController.setMode === "function") {
        try {
            handController.setMode(mode);
        } catch (e) {
            console.warn("Aviso al cambiar modo de gestos:", e);
        }
    }

    if (section === "modelo") {
        asciiBg?.resume?.();
    } else {
        asciiBg?.pause?.();
    }
}

function resetCameraView() {
    if (activeModel && cameraControls) {
        cameraControls.fitToObject(activeModel, { animate: true });
    } else {
        cameraControls?.reset?.({ animate: true });
    }
}

function initUIIntegration(models, initialKey) {
    try {
        ui = initUI({
            models,
            initialModelKey: initialKey,
            onSelectModel: (key) => switchModel(key),
            onStartCamera: () => toggleCamera(),
            onResetCamera: () => resetCameraView(),
            onReturnToModel: () => handleReturnToModel(),
            onSectionChange: (section) => handleSectionChange(section)
        });
        return;
    } catch (error) {
        console.error("Fallo al inicializar ui.js, activando respaldo:", error);
    }

    // Respaldo de emergencia solo si initUI lanzó excepción
    const menuBtn = document.getElementById("main-menu-btn");
    const dropdownMenu = document.getElementById("main-menu");
    if (menuBtn && dropdownMenu) {
        menuBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            dropdownMenu.hidden = !dropdownMenu.hidden;
            menuBtn.setAttribute("aria-expanded", String(!dropdownMenu.hidden));
        });
    }

    const fallbackSelector = createModelSelector({
        container: document.getElementById("model-menu-list") || document.getElementById("model-selector") || undefined,
        models,
        initialModelKey: initialKey,
        onSelectModel: (config) => {
            if (dropdownMenu) dropdownMenu.hidden = true;
            return switchModel(config.key);
        }
    });

    const loadingPanel = document.getElementById("loading-panel");
    const loadingProgress = document.getElementById("loading-progress");
    const statusEl = document.getElementById("status");
    const statusText = statusEl?.querySelector(".status-text");
    const cameraError = document.getElementById("camera-error");
    const resetBtn = document.getElementById("reset-camera");
    const startCamBtn = document.getElementById("start-camera");

    if (resetBtn) {
        resetBtn.addEventListener("click", () => resetCameraView());
    }

    if (startCamBtn) {
        startCamBtn.addEventListener("click", () => toggleCamera());
    }

    ui = {
        setActiveModel(key) {
            fallbackSelector?.setActiveKey?.(key);
        },
        setModels(nextModels, nextActiveKey) {
            fallbackSelector?.setModels?.(nextModels, nextActiveKey);
        },
        getModels: () => fallbackSelector?.getModels?.() || [],
        setLoading(progress) {
            if (loadingPanel) {
                if (progress === null || progress === undefined) {
                    loadingPanel.hidden = true;
                } else {
                    loadingPanel.hidden = false;
                    if (loadingProgress && Number.isFinite(progress)) {
                        loadingProgress.value = Math.max(0, Math.min(1, progress));
                    }
                }
            }
            fallbackSelector?.setLoading?.(progress !== null && progress !== undefined);
        },
        setHandStatus(statusObj) {
            if (!statusEl) return;
            if (statusObj?.state) statusEl.dataset.state = statusObj.state;
            if (statusText && statusObj?.message) statusText.textContent = statusObj.message;
        },
        setCameraActive(active) {
            if (startCamBtn) {
                startCamBtn.textContent = active ? "Apagar cámara" : "Activar cámara";
                startCamBtn.classList.toggle("is-active", Boolean(active));
            }
        },
        setCameraLoading(loading) {
            if (startCamBtn) {
                startCamBtn.disabled = Boolean(loading);
                if (loading) startCamBtn.textContent = "Iniciando cámara…";
            }
        },
        showError(msg, { preserveCamera = false } = {}) {
            const text = msg && String(msg).startsWith("⚠") ? msg : `⚠ ${msg || "Cámara no disponible"}`;
            if (cameraError) {
                cameraError.hidden = false;
                cameraError.textContent = text;
            }
            if (!preserveCamera && startCamBtn) {
                startCamBtn.textContent = "Activar cámara";
                startCamBtn.classList.remove("is-active");
                startCamBtn.disabled = false;
            }
        },
        clearError() {
            if (cameraError) cameraError.hidden = true;
        },
        showSection() {},
        nextCarousel() {},
        prevCarousel() {},
        openCurrentCarousel() {},
        isDetailOpen: () => false,
        getMode: () => "model"
    };
}

function handleGesture(gesture) {
    if (!gesture || typeof gesture !== "object") return;
    if (ui?.isDetailOpen?.()) return;

    if (gesture.type === "swipe") {
        if (gesture.direction === "left") {
            ui?.nextCarousel?.();
        } else if (gesture.direction === "right") {
            ui?.prevCarousel?.();
        }
    } else if (gesture.type === "pinch-tap") {
        ui?.openCurrentCarousel?.();
    }
}

async function initHandController() {
    if (handController) return handController;
    if (handControllerInitPromise) return handControllerInitPromise;

    const video = document.getElementById("webcam");
    const overlayCanvas = document.getElementById("hand-overlay");
    if (!video || !cameraControls) return null;

    handControllerInitPromise = (async () => {
        try {
            const handModule = await import("./hand-controls.js");
            if (typeof handModule.createHandController === "function") {
                handController = await handModule.createHandController({
                    video,
                    camera,
                    controls: cameraControls.controls,
                    overlayCanvas,
                    onStatus: (status) => {
                        ui?.setHandStatus?.(status);
                    },
                    onGesture: handleGesture
                });
                lastHandControllerInitError = null;

                if (activeModel) {
                    handController.setObject?.(activeModel);
                }

                if (typeof handController.setMode === "function") {
                    const currentMode = ui?.getMode?.() || "model";
                    try {
                        handController.setMode(currentMode);
                    } catch (e) {
                        console.warn("Aviso al fijar modo de gestos:", e);
                    }
                }
            }
        } catch (error) {
            lastHandControllerInitError = error;
            console.error("hand-controls.js no disponible o falló al inicializar:", error);
        } finally {
            handControllerInitPromise = null;
        }
        return handController;
    })();

    return handControllerInitPromise;
}

function handleResize(container) {
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    if (!width || !height || !renderer || !cameraControls) return;

    cameraControls.resize(width, height);
    renderer.setSize(width, height);
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(Math.min(dpr, 1.5));
    asciiBg?.resize?.();
}

function renderLoop(now) {
    if (!isPageVisible) {
        isRenderLoopRunning = false;
        return;
    }
    isRenderLoopRunning = true;
    requestAnimationFrame(renderLoop);

    const deltaSeconds = Math.min((now - lastFrameTime) / 1000, 0.1);
    lastFrameTime = now;

    // Actualizar controlador de manos con try/catch: un error de gestos nunca
    // debe detener el loop de renderizado ni la navegación con el mouse.
    if (handController) {
        try {
            handController.update(deltaSeconds);
        } catch (handError) {
            console.error("Error en handController.update:", handError);
        }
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

function ensureRenderLoop() {
    if (!isRenderLoopRunning && isPageVisible) {
        isRenderLoopRunning = true;
        lastFrameTime = performance.now();
        requestAnimationFrame(renderLoop);
    }
}

async function init() {
    const container = getSceneContainer();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    scene = new THREE.Scene();
    scene.background = null; // Transparente para permitir visualizar el fondo ASCII

    setupLights(scene);

    const dpr = window.devicePixelRatio || 1;
    camera = createCamera(width / height);

    renderer = new THREE.WebGLRenderer({
        powerPreference: "high-performance",
        antialias: dpr <= 1,
        alpha: true
    });
    renderer.setPixelRatio(Math.min(dpr, 1.5));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    // Inicializar el fondo ASCII sutil detrás del canvas WebGL
    asciiBg = createAsciiBackground(container);

    cameraControls = createCameraControls(camera, renderer.domElement);

    // Detección de uso de mouse/touch para pausar rotación automática
    const controls = cameraControls.controls;
    controls.addEventListener("start", () => {
        isUserInteracting = true;
    });
    controls.addEventListener("end", () => {
        isUserInteracting = false;
    });

    // Pausa del render y del fondo ASCII cuando la pestaña está oculta
    document.addEventListener("visibilitychange", () => {
        isPageVisible = !document.hidden;
        if (isPageVisible) {
            if (ui?.getMode?.() === "model") {
                asciiBg?.resume?.();
            }
            ensureRenderLoop();
        } else {
            asciiBg?.pause?.();
        }
    });

    window.addEventListener("resize", () => handleResize(container));

    if (isDebugMode) {
        createFpsWidget();
    }

    // Iniciar bucle de renderizado
    ensureRenderLoop();

    // Sembrar respaldo inicial y cablear UI de inmediato (0 ms) sin bloquear por red
    const seedRegistry = normalizeModelRegistry(modelLoader.DEFAULT_MODEL_REGISTRY || []);
    syncRegistryCache(seedRegistry);
    const seedInitialEntry = getInitialModelEntry(modelRegistry);

    initUIIntegration(modelRegistry, seedInitialEntry?.key ?? "complejo");

    // Exponer objeto de depuración desde el inicio para inspección y pruebas
    window.__APP_3D__ = {
        scene,
        camera,
        renderer,
        cameraControls,
        asciiBg,
        ui,
        getHandController: () => handController,
        getActiveModel: () => activeModel,
        getActiveModelKey: () => activeModelKey,
        getModelRegistry: () => [...modelRegistry],
        switchModel,
        onGesture: handleGesture,
        handleGesture
    };

    // Inicializar controlador de manos en paralelo sin bloquear la UI
    const handInitTask = initHandController();

    // Cargar registro dinámico de modelos (getModelRegistry de AG-01 o modelos.json)
    let registryLoadError = null;
    try {
        const loadedRegistry = await loadModelRegistry(modelLoader);
        if (loadedRegistry.length > 0) {
            syncRegistryCache(loadedRegistry);
            const targetActiveKey = activeModelKey ?? getInitialModelEntry(modelRegistry)?.key ?? null;
            ui?.setModels?.(modelRegistry, targetActiveKey);
        }
    } catch (err) {
        registryLoadError = err;
        console.error("Error al leer el registro de modelos:", err);
    }

    const initialEntry = getInitialModelEntry(modelRegistry);

    if (registryLoadError && modelRegistry.length === 0) {
        ui?.showError?.(
            `⚠ No se pudo leer el registro de modelos: ${registryLoadError?.message || registryLoadError}`,
            { preserveCamera: true }
        );
    } else if (initialEntry?.key && !activeModel && currentLoadRequestId === 0) {
        // Carga inicial: únicamente el modelo de menor "orden"
        await switchModel(initialEntry.key);
    } else if (!initialEntry?.key) {
        ui?.showError?.("⚠ No hay modelos configurados en modelos.json.", {
            preserveCamera: true
        });
    }

    await handInitTask;
}

init().catch((err) => {
    console.error("Error crítico al inicializar la aplicación:", err);
});
