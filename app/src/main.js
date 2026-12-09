import * as THREE from "three";
import { createCamera, createCameraControls } from "./camera-controls.js";
import * as modelLoader from "./model-loader.js";
import * as gestureStateModule from "./gesture-state.js";
import { createAsciiBackground } from "./ascii-fx.js";
import { initUI, resolveEffectiveSpeckleUrl, SPECKLE_UNCONFIGURED_MESSAGE } from "./ui.js";
import * as speckleLoader from "./speckle-loader.js";
import {
    createIdleRecenterTimer,
    loadIdleSeconds,
    saveIdleSeconds
} from "./idle-recenter.js";
import { loadSensitivity, saveSensitivity } from "./sensitivity.js";

const ALLOWED_UPLOAD_EXTENSIONS = new Set(["fbx", "glb", "gltf"]);
const LARGE_UPLOAD_WARNING_BYTES = 150 * 1024 * 1024; // 150 MB
const CAMERA_DEVICE_STORAGE_KEY = "sanluis.cameraDeviceId";

function loadSelectedCameraDeviceId() {
    try {
        return String(localStorage.getItem(CAMERA_DEVICE_STORAGE_KEY) || "").trim();
    } catch {
        return "";
    }
}

function saveSelectedCameraDeviceId(deviceId) {
    const normalized = String(deviceId || "").trim();
    try {
        if (normalized) {
            localStorage.setItem(CAMERA_DEVICE_STORAGE_KEY, normalized);
        } else {
            localStorage.removeItem(CAMERA_DEVICE_STORAGE_KEY);
        }
    } catch {
        // Ignorar errores de almacenamiento (modo privado o cuota)
    }
    return normalized;
}

function getAutoRotateSettings() {
    const gs = gestureStateModule.GESTURE_SETTINGS || {};
    const delayMs = Number.isFinite(gs.AUTO_ROTATE_DELAY_MS) ? gs.AUTO_ROTATE_DELAY_MS : 2000;
    const speed = Number.isFinite(gs.AUTO_ROTATE_SPEED) ? gs.AUTO_ROTATE_SPEED : 0.6;
    const ramp = Number.isFinite(gs.AUTO_ROTATE_RAMP) ? gs.AUTO_ROTATE_RAMP : 2.5;
    return { delayMs, speed, ramp };
}
// Estado global de la aplicación
let scene = null;
let modelContainer = null;
let camera = null;
let renderer = null;
let cameraControls = null;
let handController = null;
let handControllerInitPromise = null;
let lastHandControllerInitError = null;
let ui = null;
let asciiBg = null;


// Modelos subidos temporalmente en esta sesión (solo se conserva File en memoria; mallas fuera de escena se liberan con disposeModel)
const sessionUploads = [];
let sessionUploadCounter = 0;

let activeModel = null;
let activeModelKey = null;
let activeModelSource = "model";
let speckleRegistry = [];
let activeSpeckleUrl = "";
let activeSpeckleVersion = null;
let activeSpeckleMeta = null;
let activeSpeckleTabKey = null;
let currentLoadRequestId = 0;
let isLoadingModel = false;
let isDraggingFile = false;
let isUserInteracting = false;
let lastUserInteractionTime = performance.now();
let idleSeconds = loadIdleSeconds();
let sensitivity = loadSensitivity();
let selectedCameraDeviceId = loadSelectedCameraDeviceId();
let idleAutoRotateAmount = 0;
const ASCII_RESUME_DELAY_MS = 300;
let isAsciiPausedForInteraction = false;
let asciiResumeTimerId = null;
let activeHandState = "idle";
const idleRecenterTimer = createIdleRecenterTimer({ delayMs: idleSeconds * 1000 });
let idleRecenterStarted = false;
let isPageVisible = !document.hidden;
let isRenderLoopRunning = false;
let lastFrameTime = performance.now();

const releaseCameraOnPageExit = () => handController?.stop?.();
window.addEventListener("pagehide", releaseCameraOnPageExit);
window.addEventListener("beforeunload", releaseCameraOnPageExit);

// Medidor ligero de FPS (activado con ?debug=1)
const isDebugMode = new URLSearchParams(window.location.search).get("debug") === "1";
let fpsWidget = null;
let frameCount = 0;
let lastFpsUpdateTime = performance.now();
let emaFrameMs = 16.7;
let lastInteractionTime = 0;
let currentPixelRatio = 1;
const DPR_INTERACTION_GRACE_MS = 220;
const DPR_DOWN_COOLDOWN_MS = 180;
let sceneDirty = true;
let settledFrames = 0;
let activeModelTriangleCount = 0;
let lastDprChangeTime = 0;
let heavyModelRestTimer = 0;
let lastRenderedPositionX = NaN;
let lastRenderedPositionY = NaN;
let lastRenderedPositionZ = NaN;
let lastRenderedQuaternionX = NaN;
let lastRenderedQuaternionY = NaN;
let lastRenderedQuaternionZ = NaN;
let lastRenderedQuaternionW = NaN;
let lastRenderedTargetX = NaN;
let lastRenderedTargetY = NaN;
let lastRenderedTargetZ = NaN;
let lastRenderedNear = NaN;
let lastRenderedFar = NaN;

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
        const info = renderer?.info;
        const triangles = info?.render?.triangles || 0;
        const triangleLabel = triangles >= 1_000_000
            ? `${(triangles / 1_000_000).toFixed(1)}M`
            : triangles.toLocaleString();
        fpsWidget.textContent = `${settledFrames >= 2 ? "IDLE" : `FPS: ${fps} (${ms} ms)`} · DC: ${info?.render?.calls || 0} · Tris: ${triangleLabel} · DPR: ${currentPixelRatio.toFixed(2)}`;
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

/**
 * Detiene al instante la rotación automática sin cámara y reinicia el temporizador de 2 s.
 * Solo actúa sobre OrbitControls cuando el controlador de manos NO está corriendo.
 */
function stopIdleAutoRotateAndResetTimer() {
    lastUserInteractionTime = performance.now();
    idleAutoRotateAmount = 0;
    idleRecenterTimer.reset();
    idleRecenterStarted = false;
    if (cameraControls?.controls) {
        cameraControls.controls.autoRotate = false;
        cameraControls.controls.autoRotateSpeed = 0;
    }
}

function setIdleSeconds(nextSeconds) {
    idleSeconds = saveIdleSeconds(nextSeconds);
    idleRecenterTimer.setDelayMs(idleSeconds * 1000);
    stopIdleAutoRotateAndResetTimer();
    if (idleSeconds <= 0) {
        cameraControls?.cancelIdleRecenter?.();
    }
    return idleSeconds;
}

function setSensitivity(next) {
    sensitivity = saveSensitivity(
        next && typeof next === "object" ? { ...sensitivity, ...next } : next
    );
    cameraControls?.setSensitivity?.(sensitivity);
    handController?.setSensitivity?.(sensitivity);
    ui?.setSensitivity?.(sensitivity);
    return { ...sensitivity };
}

function clearAsciiResumeTimer() {
    if (asciiResumeTimerId !== null) {
        clearTimeout(asciiResumeTimerId);
        asciiResumeTimerId = null;
    }
}

function pauseAsciiForInteraction() {
    clearAsciiResumeTimer();
    if (!isAsciiPausedForInteraction) {
        isAsciiPausedForInteraction = true;
        asciiBg?.pause?.();
    }
}

function scheduleAsciiResumeAfterInteraction() {
    if (!isAsciiPausedForInteraction || asciiResumeTimerId !== null) return;
    asciiResumeTimerId = setTimeout(() => {
        asciiResumeTimerId = null;
        isAsciiPausedForInteraction = false;
        if (isPageVisible && (ui?.getMode?.() || "model") === "model") {
            asciiBg?.resume?.();
        }
    }, ASCII_RESUME_DELAY_MS);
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
function applyNewActiveModel(nextObject3d, nextKey, { sessionLabel = null } = {}) {
    while (modelContainer?.children?.length > 0) {
        const child = modelContainer.children[0];
        modelContainer.remove(child);
        try {
            if (child === activeModel && activeModelSource === "speckle") speckleLoader.disposeSpeckleModel(child);
            else disposeModelSafe(child);
        } catch (error) {
            console.warn("No se pudo liberar completamente un modelo anterior:", error);
        }
    }

    activeModel = nextObject3d;
    activeModelSource = String(nextKey).startsWith("speckle:") ? "speckle" : "model";
    activeModelKey = nextKey;
    modelContainer.add(activeModel);
    activeModelTriangleCount = 0;
    activeModel.traverse((node) => {
        if (node.isMesh && node.geometry) {
            const position = node.geometry.getAttribute("position");
            const index = node.geometry.index;
            activeModelTriangleCount += Math.floor((index ? index.count : position?.count || 0) / 3);
        }
    });
    sceneDirty = true;
    settledFrames = 0;

    // Sincronizar límites de gestos, encuadrar cámara y recalcular límites de zoom/pan según tamaño
    handController?.setObject?.(activeModel);
    if (cameraControls) {
        cameraControls.fitToObject(activeModel);
    }

    stopIdleAutoRotateAndResetTimer();
    ui?.setActiveModel?.(nextKey, { sessionLabel });
}

function suspendCurrentSpeckleModel() {
    if (!activeModel || activeModelSource !== "speckle") return;
    while (modelContainer?.children?.length > 0) {
        const child = modelContainer.children[0];
        modelContainer.remove(child);
        try {
            if (child === activeModel && activeModelSource === "speckle") speckleLoader.disposeSpeckleModel(child);
            else disposeModelSafe(child);
        } catch (error) {
            console.warn("No se pudo liberar completamente un modelo anterior:", error);
        }
    }
    activeModel = null;
    activeModelKey = null;
    handController?.setObject?.(null);
}

async function handleLoadSpeckle(url, { checkUpdate = false, staleWhileRevalidate = false, tabKey = null, forceReload = false } = {}) {
    const resolvedKey = tabKey || speckleRegistry.find((entry) => entry.url === url)?.key || url;
    const targetTabKey = `speckle:${resolvedKey}`;
    if (!url || typeof speckleLoader.loadSpeckleModel !== "function") {
        ++currentLoadRequestId;
        isLoadingModel = false;
        suspendCurrentSpeckleModel();
        activeSpeckleUrl = "";
        activeSpeckleVersion = null;
        activeSpeckleMeta = null;
        activeSpeckleTabKey = targetTabKey;
        ui?.setSpeckleStatus?.({ state: "unconfigured", message: SPECKLE_UNCONFIGURED_MESSAGE });
        return;
    }
    if (
        activeModelSource === "speckle" &&
        activeSpeckleTabKey === targetTabKey &&
        activeSpeckleUrl === url &&
        !checkUpdate &&
        !forceReload &&
        activeModel
    ) {
        if (activeSpeckleMeta) ui?.setSpeckleStatus?.({ ...activeSpeckleMeta, state: "ready" });
        return;
    }
    if (activeModel && (activeSpeckleTabKey !== targetTabKey || activeSpeckleUrl !== url || forceReload)) {
        if (activeModelSource === "speckle") suspendCurrentSpeckleModel();
        else {
            modelContainer.remove(activeModel);
            disposeModelSafe(activeModel);
            activeModel = null;
            activeModelKey = null;
            handController?.setObject?.(null);
        }
        if (activeSpeckleTabKey !== targetTabKey || activeSpeckleUrl !== url) {
            activeSpeckleVersion = null;
            activeSpeckleMeta = null;
        }
    }
    const requestId = ++currentLoadRequestId;
    isLoadingModel = true;
    stopIdleAutoRotateAndResetTimer();
    ui?.setSpeckleStatus?.({ state: "loading", message: "Cargando modelo Speckle…", progress: 0 });
    try {
        if (staleWhileRevalidate) {
            let localCopy = null;
            try { localCopy = await speckleLoader.loadSpeckleLocalCopy(url); } catch { /* sin copia local */ }
            if (requestId !== currentLoadRequestId) { speckleLoader.disposeSpeckleModel(localCopy?.object3d); return; }
            if (localCopy) {
                if (!localCopy.object3d?.traverse) throw new Error("La copia local no contiene una escena válida");
                activeSpeckleUrl = url;
                activeSpeckleVersion = localCopy.versionId || null;
                activeSpeckleMeta = { source: localCopy.source, versionId: localCopy.versionId, updatedAt: localCopy.updatedAt };
                activeSpeckleTabKey = targetTabKey;
                applyNewActiveModel(localCopy.object3d, `speckle:${url}`);
                ui?.setSpeckleStatus?.({ ...localCopy, state: "ready" });
                ui?.clearError?.({ onlyModelError: true });
                isLoadingModel = false;
                if (localCopy.versionId !== "bundled") void refreshSpeckleInBackground(url, requestId, localCopy, targetTabKey);
                return;
            }
        }
        let latestVersion = null;
        if ((checkUpdate || staleWhileRevalidate) && typeof speckleLoader.getLatestSpeckleVersion === "function") {
            const latest = await speckleLoader.getLatestSpeckleVersion(url);
            if (requestId !== currentLoadRequestId) return;
            if (latest?.versionId === activeSpeckleVersion) {
                ui?.setSpeckleStatus?.({ ...latest, source: "live", state: "ready", message: "El modelo ya está actualizado." });
                return;
            }
            latestVersion = latest;
        }
        const result = await speckleLoader.loadSpeckleModel(url, {
            preferCache: false,
            latestVersion,
            onProgress: (progress) => {
                if (requestId === currentLoadRequestId) ui?.setSpeckleStatus?.({ state: "loading", progress: normalizeProgressValue(progress), message: "Cargando modelo Speckle…" });
            }
        });
        if (requestId !== currentLoadRequestId) { speckleLoader.disposeSpeckleModel(result?.object3d); return; }
        if (!result?.object3d?.traverse) throw new Error("El cargador no devolvió una escena 3D válida");
        if (staleWhileRevalidate && activeSpeckleVersion && result.versionId === activeSpeckleVersion) {
            speckleLoader.disposeSpeckleModel(result.object3d);
            ui?.setSpeckleStatus?.({ ...result, state: "ready" });
            return;
        }
        activeSpeckleUrl = url;
        activeSpeckleVersion = result.versionId || null;
        activeSpeckleMeta = { source: result.source, versionId: result.versionId, updatedAt: result.updatedAt };
        activeSpeckleTabKey = targetTabKey;
        applyNewActiveModel(result.object3d, `speckle:${url}`);
        ui?.setSpeckleStatus?.({ ...result, state: "ready" });
        ui?.clearError?.({ onlyModelError: true });
    } catch (error) {
        if (requestId === currentLoadRequestId) {
            ui?.setSpeckleStatus?.({ state: "error", message: `No se pudo cargar Speckle: ${error?.message || error}` });
        }
    } finally {
        if (requestId === currentLoadRequestId) { isLoadingModel = false; stopIdleAutoRotateAndResetTimer(); }
    }
}

function navigateToManualUpload() {
    ui?.showSection?.("subir");
    requestAnimationFrame(() => document.getElementById("model-file-input")?.click());
}

async function refreshSpeckleInBackground(url, requestId, localCopy, targetTabKey) {
    try {
        if (activeSpeckleTabKey !== targetTabKey || activeSpeckleUrl !== url) return;
        const latest = await speckleLoader.getLatestSpeckleVersion(url);
        if (requestId !== currentLoadRequestId) return;
        if (activeSpeckleTabKey !== targetTabKey || activeSpeckleUrl !== url) return;
        if (latest?.versionId === localCopy.versionId) {
            ui?.setSpeckleStatus?.({ ...localCopy, state: "ready" });
            return;
        }
        ui?.setSpeckleStatus?.({ state: "loading", message: "Nueva versión disponible, actualizando…", progress: 0 });
        const updated = await speckleLoader.loadSpeckleModel(url, {
            latestVersion: latest,
            onProgress: (progress) => {
                if (requestId === currentLoadRequestId) ui?.setSpeckleStatus?.({ state: "loading", progress: normalizeProgressValue(progress), message: "Nueva versión disponible, actualizando…" });
            }
        });
        if (requestId !== currentLoadRequestId) { speckleLoader.disposeSpeckleModel(updated?.object3d); return; }
        if (activeSpeckleTabKey !== targetTabKey) { speckleLoader.disposeSpeckleModel(updated?.object3d); return; }
        activeSpeckleVersion = updated.versionId || latest.versionId;
        activeSpeckleMeta = { source: updated.source, versionId: updated.versionId || latest.versionId, updatedAt: updated.updatedAt };
        applyNewActiveModel(updated.object3d, `speckle:${url}`);
        ui?.setSpeckleStatus?.({ ...updated, state: "ready" });
    } catch (error) {
        if (requestId === currentLoadRequestId) ui?.setSpeckleStatus?.({ ...localCopy, state: "ready", message: `Copia local disponible; no se pudo comprobar la actualización (${error?.message || error}).` });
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
        ui?.showSection?.("subir");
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
        ui?.showSection?.("subir");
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

async function handleRefreshCameras() {
    if (!handController) {
        await initHandController();
    }
    if (!handController) {
        const reason = lastHandControllerInitError?.message
            ? `: ${lastHandControllerInitError.message}`
            : "";
        ui?.showError?.(`No se pudo inicializar el controlador de manos${reason}`);
        return [];
    }

    ui?.setCameraRefreshLoading?.(true);
    try {
        const devices = (await handController.probeVideoDevices?.()) || [];
        ui?.setCameraDevices?.(
            devices,
            selectedCameraDeviceId,
            handController.getActiveDeviceId?.() || ""
        );
        if (devices.length > 0) {
            ui?.clearError?.({ onlyModelError: false });
        } else {
            ui?.showError?.("No se detectaron cámaras disponibles.");
        }
        return devices;
    } catch (error) {
        ui?.showError?.(error?.message || "No se pudieron listar las cámaras disponibles.");
        return [];
    } finally {
        ui?.setCameraRefreshLoading?.(false);
    }
}

async function handleSelectCameraDevice(nextDeviceId) {
    selectedCameraDeviceId = saveSelectedCameraDeviceId(nextDeviceId);
    if (!handController) {
        await initHandController();
    }
    if (!handController) return selectedCameraDeviceId;

    const isRunning = typeof handController.isRunning === "function"
        ? handController.isRunning()
        : false;

    if (isRunning) {
        ui?.setCameraLoading?.(true);
        try {
            await handController.setDeviceId?.(selectedCameraDeviceId, { restartIfRunning: true });
            ui?.clearError?.({ onlyModelError: false });
            const nowRunning = typeof handController.isRunning === "function"
                ? handController.isRunning()
                : false;
            ui?.setCameraActive?.(nowRunning);
        } catch (error) {
            ui?.showError?.(error?.message || "No se pudo cambiar de cámara");
            const nowRunning = typeof handController.isRunning === "function"
                ? handController.isRunning()
                : false;
            ui?.setCameraActive?.(nowRunning);
        } finally {
            ui?.setCameraLoading?.(false);
        }
    } else {
        await handController.setDeviceId?.(selectedCameraDeviceId, { restartIfRunning: false });
        ui?.clearError?.({ onlyModelError: false });
    }

    return selectedCameraDeviceId;
}

/**
 * Callback ejecutado al volver a "Modelo" o "Subir modelo":
 * redimensiona canvas y reanuda render loop sin destruir el contexto WebGL.
 */
function handleReturnToModel() {
    isPageVisible = true;
    sceneDirty = true;
    settledFrames = 0;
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
    const mode = section === "documentacion" ? (ui?.getMode?.() || "detail") : "model";
    if (handController && typeof handController.setMode === "function") {
        try {
            handController.setMode(mode);
        } catch (e) {
            console.warn("Aviso al cambiar modo de gestos:", e);
        }
    }

    if (mode === "model") {
        sceneDirty = true;
        settledFrames = 0;
        clearAsciiResumeTimer();
        isAsciiPausedForInteraction = false;
        asciiBg?.resume?.();
    } else {
        clearAsciiResumeTimer();
        isAsciiPausedForInteraction = false;
        asciiBg?.pause?.();
        stopIdleAutoRotateAndResetTimer();
    }
}

function handleDetailChange(isOpen) {
    const mode = isOpen
        ? "detail"
        : (ui?.getMode?.() || (ui?.getSection?.() === "documentacion" ? "carousel" : "model"));
    if (handController && typeof handController.setMode === "function") {
        try {
            handController.setMode(mode);
        } catch (e) {
            console.warn("Aviso al cambiar modo de gestos en detalle:", e);
        }
    }
    if (mode !== "model") {
        stopIdleAutoRotateAndResetTimer();
    }
}

async function loadSpeckleRegistry() {
    try {
        const registryUrl = new URL("models/speckle.json", new URL(import.meta.env.BASE_URL || "./", window.location.href));
        const response = await fetch(registryUrl);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const entries = await response.json();
        speckleRegistry = Array.isArray(entries) ? entries : [];
        const ordered = [...speckleRegistry].sort((a, b) => Number(a.orden) - Number(b.orden));
        const tabs = [...document.querySelectorAll('#main-tablist [role="tab"]')];
        ordered.forEach((entry, index) => {
            const tab = tabs[index];
            if (!tab || index > 1) return;
            tab.dataset.tab = `speckle-${index + 1}`;
            tab.dataset.modelKey = entry.key;
            const label = tab.querySelector(".nav-tab-label");
            if (label) label.textContent = entry.nombre || entry.key;
        });
    } catch (error) {
        console.warn("No se pudo leer models/speckle.json", error);
        speckleRegistry = [];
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
            initialModelKey: initialKey,
            onUploadFile: (file) => handleUploadFile(file),
            onSelectSessionModel: (id) => handleSelectSessionModel(id),
            onFileDragStateChange: (dragging) => {
                isDraggingFile = Boolean(dragging);
                if (isDraggingFile) {
                    stopIdleAutoRotateAndResetTimer();
                }
            },
            onStartCamera: () => toggleCamera(),
            onSelectCameraDevice: (deviceId) => handleSelectCameraDevice(deviceId),
            onRefreshCameras: () => handleRefreshCameras(),
            onResetCamera: () => resetCameraView(),
            onReturnToModel: () => handleReturnToModel(),
            onSectionChange: (section) => handleSectionChange(section),
            onDetailChange: (isOpen) => handleDetailChange(isOpen),
            onLoadSpeckle: (url, options) => handleLoadSpeckle(url, options),
            speckleModels: speckleRegistry,
            onLoadManualModel: navigateToManualUpload,
            idleSeconds,
            onIdleSecondsChange: (val) => setIdleSeconds(val),
            sensitivity,
            onSensitivityChange: (next) => setSensitivity(next)
        });
        return;
    } catch (error) {
        console.error("Fallo al inicializar ui.js, activando respaldo:", error);
    }

    void models;
    void initialKey;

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
            void key;
        },
        setModels(nextModels, nextActiveKey) {
            void nextModels; void nextActiveKey;
        },
        getModels: () => [],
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
        setCameraDevices() {},
        setCameraRefreshLoading() {},
        showError(msg, { preserveCamera = false } = {}) {
            const text = msg && String(msg).startsWith("…") ? msg : `⚠ ${msg || "Cámara no disponible"}`;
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
        getSection: () => "speckle-1",
        setCatalogFilter() {},
        getCarousel: () => null,
        closeDetail() { return false; },
        nextDetailPage() { return false; },
        prevDetailPage() { return false; },
        goToDetailPage() { return false; },
        getDetailPageInfo: () => null,
        panDetail() {},
        zoomDetail() {},
        nextCarousel() {},
        prevCarousel() {},
        openCurrentCarousel() {},
        isDetailOpen: () => false,
        getMode: () => "model",
        setSensitivity() {},
        getSensitivity: () => ({ ...sensitivity })
    };
}

function handleGesture(gesture) {
    if (!gesture || typeof gesture !== "object") return;
    if (ui?.isDetailOpen?.()) {
        if (gesture.type === "detail-page") {
            if (gesture.direction === "next") {
                ui?.nextDetailPage?.();
            } else if (gesture.direction === "prev") {
                ui?.prevDetailPage?.();
            }
        } else if (gesture.type === "detail-pan") {
            ui?.panDetail?.(gesture.dx, gesture.dy);
        } else if (gesture.type === "detail-zoom") {
            ui?.zoomDetail?.(gesture.factor, gesture.centerX, gesture.centerY);
        } else if (gesture.type === "detail-close") {
            ui?.closeDetail?.();
        }
        return;
    }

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
                    sensitivity,
                    deviceId: selectedCameraDeviceId,
                    onCamerasChange: ({ devices, selectedDeviceId, activeDeviceId }) => {
                        ui?.setCameraDevices?.(devices, selectedDeviceId, activeDeviceId);
                    },
                    onStatus: (status) => {
                        activeHandState = status?.state || "idle";
                        ui?.setHandStatus?.(status);
                    },
                    onGesture: handleGesture
                });
                handController.setSensitivity?.(sensitivity);
                lastHandControllerInitError = null;
                void handController.getVideoDevices?.();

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
    currentPixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(currentPixelRatio);
    lastDprChangeTime = performance.now();
    sceneDirty = true;
    settledFrames = 0;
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
    const frameMs = Math.max(0, now - lastFrameTime);
    emaFrameMs += (frameMs - emaFrameMs) * 0.12;
    lastFrameTime = now;

    if (handController) {
        try {
            handController.update(deltaSeconds);
        } catch (handError) {
            console.error("Error en handController.update:", handError);
        }
    }

    const handsDetected = Boolean(handController?.isHandDetected?.());
    const isHandMovingCamera = handsDetected && (
        activeHandState === "rotating" ||
        activeHandState === "panning" ||
        activeHandState === "zooming"
    );
    if (isUserInteracting || isHandMovingCamera) {
        pauseAsciiForInteraction();
    } else {
        scheduleAsciiResumeAfterInteraction();
    }
    const isModelView = (ui?.getMode?.() || "model") === "model";
    const idleEnabled = idleSeconds > 0;
    const idleEligible = !handsDetected && !isUserInteracting && !isLoadingModel && !isDraggingFile &&
        Boolean(activeModel) && isModelView && idleEnabled;

    if (idleEligible && idleRecenterTimer.update(deltaSeconds)) {
        cameraControls?.recenter?.({ duration: 1 });
        idleRecenterStarted = true;
    } else if (!idleEligible) {
        idleRecenterTimer.reset();
        idleRecenterStarted = false;
        if (handsDetected || !idleEnabled || !isModelView) {
            cameraControls?.cancelIdleRecenter?.();
        }
    }

    // La autorrotación empieza al concluir el recentrado de inactividad.
    if (cameraControls?.controls) {
        const { speed, ramp } = getAutoRotateSettings();
        const isInhibited = handsDetected || isUserInteracting || isLoadingModel || isDraggingFile ||
            !activeModel || !isModelView || !idleEnabled;

        if (isInhibited) {
            idleAutoRotateAmount = 0;
            cameraControls.controls.autoRotate = false;
            cameraControls.controls.autoRotateSpeed = 0;
        } else if (idleRecenterStarted && idleRecenterTimer.fired && !cameraControls.isTransitioning?.()) {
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
    const isCameraActive = isUserInteracting || isHandMovingCamera || cameraControls?.isTransitioning?.();
    if (isCameraActive) lastInteractionTime = now;
    const fullDpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const isHeavyModel = activeModelTriangleCount >= 500_000;
    const interactionRecent = isCameraActive || now - lastInteractionTime < DPR_INTERACTION_GRACE_MS;
    let nextDpr = fullDpr;
    const isVeryHeavyModel = activeModelTriangleCount >= 2_000_000;
    if (isVeryHeavyModel && isCameraActive) {
        nextDpr = Math.min(fullDpr, emaFrameMs > 24 ? 0.75 : 1.0);
        heavyModelRestTimer = 0;
    } else if (isVeryHeavyModel && currentPixelRatio < fullDpr) {
        if (!heavyModelRestTimer) heavyModelRestTimer = now;
        if (now - heavyModelRestTimer >= 280) {
            nextDpr = fullDpr;
            sceneDirty = true;
            heavyModelRestTimer = 0;
        } else {
            nextDpr = currentPixelRatio;
        }
    } else if (isHeavyModel && interactionRecent) {
        if (emaFrameMs > 28) nextDpr = Math.min(fullDpr, 0.75);
        else if (emaFrameMs > 20) nextDpr = Math.min(fullDpr, 1.0);
    }
    if (Math.abs(nextDpr - currentPixelRatio) > 0.001 &&
        (nextDpr > currentPixelRatio || now - lastDprChangeTime >= DPR_DOWN_COOLDOWN_MS)) {
        currentPixelRatio = nextDpr;
        renderer.setPixelRatio(nextDpr);
        lastDprChangeTime = now;
        sceneDirty = true;
        settledFrames = 0;
    }
    if (isModelView && renderer && scene && camera) {
        const position = camera.position;
        const quaternion = camera.quaternion;
        const target = cameraControls.controls.target;
        const cameraMoved = Math.abs(position.x - lastRenderedPositionX) > 1e-6 ||
            Math.abs(position.y - lastRenderedPositionY) > 1e-6 ||
            Math.abs(position.z - lastRenderedPositionZ) > 1e-6 ||
            Math.abs(quaternion.x - lastRenderedQuaternionX) > 1e-6 ||
            Math.abs(quaternion.y - lastRenderedQuaternionY) > 1e-6 ||
            Math.abs(quaternion.z - lastRenderedQuaternionZ) > 1e-6 ||
            Math.abs(quaternion.w - lastRenderedQuaternionW) > 1e-6 ||
            Math.abs(target.x - lastRenderedTargetX) > 1e-6 ||
            Math.abs(target.y - lastRenderedTargetY) > 1e-6 ||
            Math.abs(target.z - lastRenderedTargetZ) > 1e-6 ||
            camera.near !== lastRenderedNear || camera.far !== lastRenderedFar;
        const needsActiveRender = sceneDirty || cameraMoved || isCameraActive || cameraControls.controls.autoRotate;
        const shouldRender = needsActiveRender || settledFrames < 2;
        if (shouldRender) {
            renderer.render(scene, camera);
            lastRenderedPositionX = position.x;
            lastRenderedPositionY = position.y;
            lastRenderedPositionZ = position.z;
            lastRenderedQuaternionX = quaternion.x;
            lastRenderedQuaternionY = quaternion.y;
            lastRenderedQuaternionZ = quaternion.z;
            lastRenderedQuaternionW = quaternion.w;
            lastRenderedTargetX = target.x;
            lastRenderedTargetY = target.y;
            lastRenderedTargetZ = target.z;
            lastRenderedNear = camera.near;
            lastRenderedFar = camera.far;
            if (needsActiveRender) {
                sceneDirty = false;
                settledFrames = 0;
            } else {
                settledFrames++;
            }
        }
    } else {
        settledFrames = 0;
    }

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
    await loadSpeckleRegistry();
    const container = getSceneContainer();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    scene = new THREE.Scene();
    modelContainer = new THREE.Group();
    modelContainer.name = "ActiveModelContainer";
    scene.add(modelContainer);
    scene.background = null; // Transparente para permitir visualizar el fondo ASCII

    setupLights(scene);

    const dpr = window.devicePixelRatio || 1;
    currentPixelRatio = Math.min(dpr, 1.5);
    lastDprChangeTime = performance.now();
    camera = createCamera(width / height);

    renderer = new THREE.WebGLRenderer({
        powerPreference: "high-performance",
        antialias: dpr <= 1,
        alpha: true
    });
    renderer.setPixelRatio(currentPixelRatio);
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    // Inicializar el fondo ASCII sutil detrás del canvas WebGL
    asciiBg = createAsciiBackground(container);

    cameraControls = createCameraControls(camera, renderer.domElement);
    cameraControls.setSensitivity(sensitivity);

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
    container.addEventListener("wheel", () => {
        stopIdleAutoRotateAndResetTimer();
        pauseAsciiForInteraction();
    }, { passive: true });
    container.addEventListener("touchstart", () => stopIdleAutoRotateAndResetTimer(), { passive: true });
    window.addEventListener("keydown", () => {
        if ((ui?.getMode?.() || "model") === "model") {
            stopIdleAutoRotateAndResetTimer();
        }
    });

    // Pausa del render y del fondo ASCII cuando la pestaña está oculta
    document.addEventListener("visibilitychange", () => {
        isPageVisible = !document.hidden;
        clearAsciiResumeTimer();
        isAsciiPausedForInteraction = false;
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
    initUIIntegration([], "speckle-centro");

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
        getModelRegistry: () => [...speckleRegistry],
        getSessionUploads: () =>
            sessionUploads.map(({ id, name, fileName, sizeBytes, format }) => ({
                id,
                name,
                fileName,
                sizeBytes,
                format
            })),
        uploadModelFile: handleUploadFile,
        selectSessionModel: handleSelectSessionModel,
        isAutoRotating: () => Boolean(cameraControls?.controls?.autoRotate),
        getIdleSeconds: () => idleSeconds,
        setIdleSeconds,
        getSensitivity: () => ({ ...sensitivity }),
        setSensitivity,
        getCameraDevices: () => handController?.getVideoDevices?.() || Promise.resolve([]),
        getSelectedCameraDeviceId: () => selectedCameraDeviceId,
        setCameraDeviceId: handleSelectCameraDevice,
        onGesture: handleGesture,
        handleGesture
    };

    // Inicializar controlador de manos en paralelo sin bloquear la UI
    const handInitTask = initHandController();

    const firstSpeckle = [...speckleRegistry].sort((a, b) => Number(a.orden) - Number(b.orden))[0];
    ui?.showSection?.("speckle-1");
    const initialSpeckleUrl = resolveEffectiveSpeckleUrl(firstSpeckle).url;
    if (initialSpeckleUrl) await handleLoadSpeckle(initialSpeckleUrl, { staleWhileRevalidate: true, tabKey: firstSpeckle?.key });
    else ui?.setSpeckleStatus?.({ state: "unconfigured", message: SPECKLE_UNCONFIGURED_MESSAGE });

    await handInitTask;
}

init().catch((err) => {
    console.error("Error crítico al inicializar la aplicación:", err);
});
