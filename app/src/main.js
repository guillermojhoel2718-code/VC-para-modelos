import * as THREE from "three";
import { createCamera, createCameraControls } from "./camera-controls.js";
import {
    createModelSelector,
    loadModelRegistry,
    getInitialModelEntry,
    normalizeModelRegistry
} from "./model-selector.js";
import * as modelLoader from "./model-loader.js";
import * as gestureStateModule from "./gesture-state.js";
import { createAsciiBackground } from "./ascii-fx.js";
import { initUI } from "./ui.js";

const ALLOWED_UPLOAD_EXTENSIONS = new Set(["fbx", "glb", "gltf"]);
const LARGE_UPLOAD_WARNING_BYTES = 150 * 1024 * 1024; // 150 MB

function getAutoRotateSettings() {
    const gs = gestureStateModule.GESTURE_SETTINGS || {};
    const delayMs = Number.isFinite(gs.AUTO_ROTATE_DELAY_MS) ? gs.AUTO_ROTATE_DELAY_MS : 2000;
    const speed = Number.isFinite(gs.AUTO_ROTATE_SPEED) ? gs.AUTO_ROTATE_SPEED : 0.6;
    const ramp = Number.isFinite(gs.AUTO_ROTATE_RAMP) ? gs.AUTO_ROTATE_RAMP : 2.5;
    return { delayMs, speed, ramp };
}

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

// Modelos subidos temporalmente en esta sesión (solo se conserva File en memoria; mallas fuera de escena se liberan con disposeModel)
const sessionUploads = [];
let sessionUploadCounter = 0;

let activeModel = null;
let activeModelKey = null;
let currentLoadRequestId = 0;
let isLoadingModel = false;
let isDraggingFile = false;
let isUserInteracting = false;
let lastUserInteractionTime = performance.now();
let idleAutoRotateAmount = 0;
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
 * Detiene al instante la rotación automática sin cámara y reinicia el temporizador de 2 s.
 * Solo actúa sobre OrbitControls cuando el controlador de manos NO está corriendo.
 */
function stopIdleAutoRotateAndResetTimer() {
    lastUserInteractionTime = performance.now();
    idleAutoRotateAmount = 0;
    const handRunning = typeof handController?.isRunning === "function" && handController.isRunning();
    if (!handRunning && cameraControls?.controls) {
        cameraControls.controls.autoRotate = false;
        cameraControls.controls.autoRotateSpeed = 0;
    }
}

function normalizeProgressValue(eventOrNumber) {
    if (typeof eventOrNumber === "number") {
        if (!Number.isFinite(eventOrNumber)) return NaN;
        if (eventOrNumber > 1 && eventOrNumber <= 100) {
            return Math.max(0, Math.min(1, eventOrNumber / 100));
        }
        return Math.max(0, Math.min(1, eventOrNumber));
    }
    if (eventOrNumber && typeof eventOrNumber === "object") {
        if (typeof eventOrNumber.progress === "number" && Number.isFinite(eventOrNumber.progress)) {
            return Math.max(0, Math.min(1, eventOrNumber.progress));
        }
        if (typeof eventOrNumber.ratio === "number" && Number.isFinite(eventOrNumber.ratio)) {
            return Math.max(0, Math.min(1, eventOrNumber.ratio));
        }
        if (eventOrNumber.lengthComputable && eventOrNumber.total > 0) {
            return Math.max(0, Math.min(1, eventOrNumber.loaded / eventOrNumber.total));
        }
        if (eventOrNumber.total > 0 && eventOrNumber.loaded >= 0) {
            return Math.max(0, Math.min(1, eventOrNumber.loaded / eventOrNumber.total));
        }
        if (eventOrNumber.loaded > 0) {
            return Math.min(eventOrNumber.loaded / (100 * 1024 * 1024), 0.95);
        }
    }
    return NaN;
}

function extractFileExtension(fileName) {
    const match = /\.([a-z0-9]+)$/i.exec(String(fileName || "").trim());
    return match ? match[1].toLowerCase() : "";
}

function stripFileExtension(fileName) {
    return String(fileName || "").replace(/\.[a-z0-9]+$/i, "").trim();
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
            // Continuar con los datos disponibles
        }
    }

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
    return await loaderFn(key, { onProgress, configOverride: overrideArg });
}

function applyNewActiveModel(nextObject3d, nextKey, { sessionLabel = null } = {}) {
    if (activeModel && activeModel !== nextObject3d) {
        scene.remove(activeModel);
        disposeModelSafe(activeModel);
        activeModel = null;
    }

    activeModel = nextObject3d;
    activeModelKey = nextKey;
    scene.add(activeModel);

    // Sincronizar límites de gestos, encuadrar cámara y recalcular límites de zoom/pan según tamaño
    handController?.setObject?.(activeModel);
    if (cameraControls) {
        cameraControls.fitToObject(activeModel);
    }

    stopIdleAutoRotateAndResetTimer();
    ui?.setActiveModel?.(nextKey, { sessionLabel });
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
    isLoadingModel = true;
    stopIdleAutoRotateAndResetTimer();
    ui?.setLoading?.(0, "CARGANDO MODELO 3D");

    try {
        const result = await loadModelWithFallback(key, {
            onProgress: (event) => {
                if (requestId !== currentLoadRequestId) return;
                ui?.setLoading?.(normalizeProgressValue(event), "CARGANDO MODELO 3D");
            }
        });

        if (requestId !== currentLoadRequestId) {
            disposeModelSafe(result?.model || result?.object3d);
            return;
        }

        const nextObj = result?.model || result?.object3d;
        applyNewActiveModel(nextObj, key, { sessionLabel: null });

        ui?.clearError?.({ onlyModelError: true });
        ui?.setLoading?.(null);
    } catch (error) {
        if (requestId === currentLoadRequestId) {
            console.warn(`Aviso al cargar modelo [${key}]:`, error);
            ui?.setLoading?.(null);

            if (hadActiveModel && previousModelKey) {
                activeModelKey = previousModelKey;
                const prevSession = sessionUploads.find((s) => s.id === previousModelKey);
                ui?.setActiveModel?.(previousModelKey, {
                    sessionLabel: prevSession?.fileName || null
                });
                ensureRenderLoop();
            }

            const detail = error?.message || "archivo no disponible";
            ui?.showError?.(
                `⚠ No se pudo cargar el modelo "${targetLabel}": ${detail}`,
                { preserveCamera: true }
            );
        }
    } finally {
        if (requestId === currentLoadRequestId) {
            isLoadingModel = false;
            stopIdleAutoRotateAndResetTimer();
        }
    }
}

/**
 * Procesa un archivo local (.fbx, .glb, .gltf) usando loadModelFromFile de model-loader.js,
 * lo registra en la sesión actual en memoria y lo abre inmediatamente en el visor 3D.
 */
async function handleUploadFile(file, { existingSessionEntry = null } = {}) {
    if (!file || typeof file.name !== "string") {
        const msg = "⚠ No se recibió ningún archivo válido.";
        ui?.showUploadFeedback?.(msg);
        ui?.showError?.(msg, { preserveCamera: true });
        return false;
    }

    const ext = extractFileExtension(file.name);
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
        const invalidMsg = `⚠ Extensión no válida (${ext ? `.${ext}` : "sin extensión"}) en "${file.name}". Solo se admiten archivos .fbx, .glb y .gltf.`;
        ui?.showUploadFeedback?.(invalidMsg);
        ui?.showError?.(invalidMsg, { preserveCamera: true });
        return false;
    }

    if (file.size === 0) {
        const emptyMsg = `⚠ El archivo "${file.name}" está vacío o corrupto (0 bytes).`;
        ui?.showUploadFeedback?.(emptyMsg);
        ui?.showError?.(emptyMsg, { preserveCamera: true });
        return false;
    }

    const loadModelFromFile = Reflect.get(modelLoader, "loadModelFromFile");
    if (typeof loadModelFromFile !== "function") {
        const missingExportMsg = `⚠ La función loadModelFromFile aún no está disponible en model-loader.js para abrir "${file.name}".`;
        ui?.showUploadFeedback?.(missingExportMsg);
        ui?.showError?.(missingExportMsg, { preserveCamera: true });
        return false;
    }

    const isVeryLarge = file.size > LARGE_UPLOAD_WARNING_BYTES;
    const sizeMB = (file.size / (1024 * 1024)).toFixed(1);
    if (isVeryLarge) {
        const warnLarge = `⚠ Archivo muy grande (${sizeMB} MB > 150 MB): leyendo "${file.name}", el procesamiento puede tardar…`;
        ui?.showUploadFeedback?.(warnLarge);
        ui?.showError?.(warnLarge, { preserveCamera: true });
    } else {
        ui?.clearUploadFeedback?.();
        ui?.clearError?.({ onlyModelError: true });
    }

    const previousModelKey = activeModelKey;
    const hadActiveModel = Boolean(activeModel);
    const requestId = ++currentLoadRequestId;
    isLoadingModel = true;
    stopIdleAutoRotateAndResetTimer();
    ui?.setLoading?.(0, "LEYENDO ARCHIVO 3D");

    try {
        const result = await loadModelFromFile(file, {
            upAxis: "z",
            onProgress: (ev) => {
                if (requestId !== currentLoadRequestId) return;
                ui?.setLoading?.(normalizeProgressValue(ev), "PROCESANDO MODELO LOCAL");
            }
        });

        const object3d = result?.object3d || result?.model;
        if (!object3d || typeof object3d.traverse !== "function") {
            throw new Error("El archivo no devolvió una escena 3D válida");
        }

        if (requestId !== currentLoadRequestId) {
            disposeModelSafe(object3d);
            return false;
        }

        let sessionEntry = existingSessionEntry
            || sessionUploads.find(
                (item) =>
                    item.fileName === file.name &&
                    item.sizeBytes === file.size &&
                    item.lastModified === (file.lastModified || 0)
            );

        if (sessionEntry) {
            sessionEntry.file = file;
            sessionEntry.format = String(result?.format || ext).toUpperCase();
            sessionEntry.name = result?.name || stripFileExtension(file.name) || file.name;
        } else {
            sessionEntry = {
                id: `session:${++sessionUploadCounter}`,
                name: result?.name || stripFileExtension(file.name) || file.name,
                fileName: file.name,
                sizeBytes: file.size,
                format: String(result?.format || ext).toUpperCase(),
                lastModified: file.lastModified || 0,
                file
            };
            sessionUploads.unshift(sessionEntry);
        }

        applyNewActiveModel(object3d, sessionEntry.id, {
            sessionLabel: sessionEntry.fileName
        });
        ui?.setSessionUploads?.(sessionUploads, sessionEntry.id);

        if (isVeryLarge) {
            ui?.showUploadFeedback?.(
                `⚠ Archivo grande (${sizeMB} MB) cargado en memoria temporal: "${file.name}".`
            );
            ui?.clearError?.({ onlyModelError: true });
        } else {
            ui?.clearUploadFeedback?.();
            ui?.clearError?.({ onlyModelError: true });
        }

        ui?.setLoading?.(null);
        ui?.showSection?.("modelo");
        return true;
    } catch (error) {
        if (requestId === currentLoadRequestId) {
            console.warn(`Aviso al procesar archivo subido [${file.name}]:`, error);
            ui?.setLoading?.(null);

            if (hadActiveModel && previousModelKey) {
                activeModelKey = previousModelKey;
                const prevSession = sessionUploads.find((s) => s.id === previousModelKey);
                ui?.setActiveModel?.(previousModelKey, {
                    sessionLabel: prevSession?.fileName || null
                });
                ensureRenderLoop();
            }

            const detail = error?.message || "archivo corrupto o formato no soportado";
            const corruptMsg = `⚠ No se pudo abrir "${file.name}": ${detail}`;
            ui?.showUploadFeedback?.(corruptMsg);
            ui?.showError?.(corruptMsg, { preserveCamera: true });
        }
        return false;
    } finally {
        if (requestId === currentLoadRequestId) {
            isLoadingModel = false;
            stopIdleAutoRotateAndResetTimer();
        }
    }
}

async function handleSelectSessionModel(sessionId) {
    const entry = sessionUploads.find((item) => item.id === sessionId);
    if (!entry) return false;

    if (activeModelKey === entry.id && activeModel) {
        ui?.clearError?.({ onlyModelError: true });
        ui?.setActiveModel?.(entry.id, { sessionLabel: entry.fileName });
        ui?.showSection?.("modelo");
        return true;
    }

    return await handleUploadFile(entry.file, { existingSessionEntry: entry });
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
        try {
            handController.stop?.();
        } catch (error) {
            console.warn("Aviso al detener controlador de manos:", error);
        }
        ui?.setCameraActive?.(false);
        stopIdleAutoRotateAndResetTimer();
    } else {
        ui?.setCameraLoading?.(true);
        try {
            await handController.start();
            const nowRunning = typeof handController.isRunning === "function"
                ? handController.isRunning()
                : true;
            ui?.setCameraActive?.(nowRunning);
            if (!nowRunning) {
                ui?.showError?.("La cámara no está disponible. Puedes explorar el modelo con el mouse.");
                stopIdleAutoRotateAndResetTimer();
            } else {
                requestAnimationFrame(() => handleResize(getSceneContainer()));
            }
        } catch (error) {
            console.warn("Aviso al iniciar cámara:", error);
            ui?.setCameraActive?.(false);
            ui?.showError?.(`Error de cámara: ${error?.message || error}`);
            stopIdleAutoRotateAndResetTimer();
        } finally {
            ui?.setCameraLoading?.(false);
        }
    }
}

/**
 * Callback ejecutado al volver a "Modelo" o "Subir modelo":
 * redimensiona canvas y reanuda render loop sin destruir el contexto WebGL.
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
        cameraControls?.update?.(0);
        lastFrameTime = performance.now();
        stopIdleAutoRotateAndResetTimer();
        ensureRenderLoop();
    });
}

function handleSectionChange(section) {
    const mode = section === "documentacion" ? "carousel" : "model";
    if (handController && typeof handController.setMode === "function") {
        try {
            handController.setMode(mode);
        } catch (e) {
            console.warn("Aviso al cambiar modo de gestos:", e);
        }
    }

    if (mode === "model") {
        asciiBg?.resume?.();
    } else {
        asciiBg?.pause?.();
        stopIdleAutoRotateAndResetTimer();
    }
}

function resetCameraView() {
    stopIdleAutoRotateAndResetTimer();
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
            onUploadFile: (file) => handleUploadFile(file),
            onSelectSessionModel: (id) => handleSelectSessionModel(id),
            onFileDragStateChange: (dragging) => {
                isDraggingFile = Boolean(dragging);
                if (isDraggingFile) {
                    stopIdleAutoRotateAndResetTimer();
                }
            },
            onStartCamera: () => toggleCamera(),
            onResetCamera: () => resetCameraView(),
            onReturnToModel: () => handleReturnToModel(),
            onSectionChange: (section) => handleSectionChange(section)
        });
        return;
    } catch (error) {
        console.error("Fallo al inicializar ui.js, activando respaldo:", error);
    }

    const fallbackSelector = createModelSelector({
        container: document.getElementById("model-menu-list") || undefined,
        models,
        initialModelKey: initialKey,
        onSelectModel: (config) => switchModel(config.key)
    });

    const loadingPanel = document.getElementById("loading-panel");
    const loadingProgress = document.getElementById("loading-progress");
    const statusEl = document.getElementById("status");
    const statusText = statusEl?.querySelector(".status-text");
    const cameraError = document.getElementById("camera-error");
    const resetBtn = document.getElementById("reset-camera");
    const startCamBtn = document.getElementById("start-camera");

    resetBtn?.addEventListener("click", () => resetCameraView());
    startCamBtn?.addEventListener("click", () => toggleCamera());

    ui = {
        setActiveModel(key) {
            fallbackSelector?.setActiveKey?.(key);
        },
        setModels(nextModels, nextActiveKey) {
            fallbackSelector?.setModels?.(nextModels, nextActiveKey);
        },
        getModels: () => fallbackSelector?.getModels?.() || [],
        setSessionUploads() {},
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
        showUploadFeedback() {},
        clearUploadFeedback() {},
        showSection() {},
        getSection: () => "modelo",
        setCatalogFilter() {},
        getCarousel: () => null,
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

    const handRunning = typeof handController?.isRunning === "function" && handController.isRunning();

    // Actualizar controlador de manos con try/catch: un error de gestos nunca
    // debe detener el loop de renderizado ni la navegación con el mouse.
    if (handController) {
        try {
            handController.update(deltaSeconds);
        } catch (handError) {
            console.error("Error en handController.update:", handError);
        }
    }

    // Autorrotación a 2 s sin cámara: cuando handController está encendido, AG-01 gobierna controls.autoRotate
    if (!handRunning && cameraControls?.controls) {
        const { delayMs, speed, ramp } = getAutoRotateSettings();
        const isModelView = (ui?.getMode?.() || "model") === "model";
        const isInhibited =
            isUserInteracting ||
            isLoadingModel ||
            isDraggingFile ||
            !activeModel ||
            !isModelView;

        if (isInhibited) {
            lastUserInteractionTime = now;
            idleAutoRotateAmount = 0;
            cameraControls.controls.autoRotate = false;
            cameraControls.controls.autoRotateSpeed = 0;
        } else if (now - lastUserInteractionTime >= delayMs) {
            const smoothFactor = 1 - Math.exp(-ramp * deltaSeconds);
            idleAutoRotateAmount = Math.min(1, idleAutoRotateAmount + (1 - idleAutoRotateAmount) * smoothFactor);
            cameraControls.controls.autoRotate = idleAutoRotateAmount > 0.001;
            cameraControls.controls.autoRotateSpeed = speed * idleAutoRotateAmount;
        } else {
            idleAutoRotateAmount = 0;
            cameraControls.controls.autoRotate = false;
            cameraControls.controls.autoRotateSpeed = 0;
        }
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

    // Eventos start/end de OrbitControls + entradas de mouse/teclado/táctil detienen autorrotación al instante
    const controls = cameraControls.controls;
    controls.addEventListener("start", () => {
        isUserInteracting = true;
        stopIdleAutoRotateAndResetTimer();
    });
    controls.addEventListener("end", () => {
        isUserInteracting = false;
        stopIdleAutoRotateAndResetTimer();
    });

    container.addEventListener("pointerdown", () => stopIdleAutoRotateAndResetTimer(), { passive: true });
    container.addEventListener("wheel", () => stopIdleAutoRotateAndResetTimer(), { passive: true });
    container.addEventListener("touchstart", () => stopIdleAutoRotateAndResetTimer(), { passive: true });
    window.addEventListener("keydown", () => {
        if ((ui?.getMode?.() || "model") === "model") {
            stopIdleAutoRotateAndResetTimer();
        }
    });

    // Pausa del render y del fondo ASCII cuando la pestaña está oculta
    document.addEventListener("visibilitychange", () => {
        isPageVisible = !document.hidden;
        if (isPageVisible) {
            if (ui?.getMode?.() === "model") {
                asciiBg?.resume?.();
            }
            stopIdleAutoRotateAndResetTimer();
            ensureRenderLoop();
        } else {
            asciiBg?.pause?.();
        }
    });

    window.addEventListener("resize", () => handleResize(container));

    if (isDebugMode) {
        createFpsWidget();
    }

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
        getSessionUploads: () =>
            sessionUploads.map(({ id, name, fileName, sizeBytes, format }) => ({
                id,
                name,
                fileName,
                sizeBytes,
                format
            })),
        switchModel,
        uploadModelFile: handleUploadFile,
        selectSessionModel: handleSelectSessionModel,
        isAutoRotating: () => Boolean(cameraControls?.controls?.autoRotate),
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
        // Carga inicial: únicamente Complejo (menor "orden")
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
