/**
 * @file hand-controls.js
 * Controlador de visión por computadora para interacción con modelos 3D (1 y 2 manos)
 * y navegación de carrusel (1 mano principal) mediante MediaPipe Hand Landmarker.
 *
 * CONTRATO DE API:
 * - createHandController({ video, camera, controls, onStatus, overlayCanvas, onGesture })
 *   - Métodos retornados:
 *     { start(), stop(), isRunning(), update(dt), setObject(obj), isHandDetected(),
 *       setMode(mode), getMode(), dispatchGesture(g), dispose() }
 * - mode "detail": no mueve la cámara; emite detail-pan {dx,dy} (fracción de viewport),
 *   detail-zoom {factor,centerX,centerY} (factor por frame, centro 0..1) y detail-close.
 *
 * ESTADOS DE onStatus:
 * - "idle" | "loading" | "no-hand" | "rotating" | "panning" | "zooming" | "carousel" | "error"
 */

import * as THREE from "three";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import { GESTURE_SETTINGS, createGestureState, smoothValue } from "./gesture-state.js";
import { createHandOverlay } from "./hand-overlay.js";

export const NUM_HANDS = 4;
export const DETECTION_INTERVAL_MS = 25;
export const MIN_HAND_DETECTION_CONFIDENCE = 0.65;
export const MIN_HAND_PRESENCE_CONFIDENCE = 0.65;
export const MIN_TRACKING_CONFIDENCE = 0.65;
export const ZOOM_MIN_RADIUS_FACTOR = 0.002;
export const ZOOM_MIN_ABSOLUTE = 0.05;
export const ZOOM_MAX_RADIUS_FACTOR = 4.0;
export const PAN_BOUNDS_SCALE = 1.5;
export const CAMERA_DEVICE_STORAGE_KEY = "sanluis.cameraDeviceId";
const VIRTUAL_CAMERA_PATTERNS = [
    /phone\s*link/i, /enlace\s*m[oó]vil/i, /windows\s+virtual/i, /virtual\s+camera/i,
    /obs\s+virtual/i, /droidcam/i, /iriun/i, /camo/i, /epoccam/i, /ivcam/i,
    /snap\s+camera/i, /continuity/i
];

export function isLikelyVirtualCamera(label = "") {
    return VIRTUAL_CAMERA_PATTERNS.some((pattern) => pattern.test(String(label || "")));
}

export function sortVideoDevicesForAuto(devices = []) {
    return [...devices].sort((a, b) => Number(isLikelyVirtualCamera(a?.label)) - Number(isLikelyVirtualCamera(b?.label)));
}

export async function listVideoDevices(mediaDevices = globalThis.navigator?.mediaDevices) {
    if (!mediaDevices?.enumerateDevices) return [];
    const found = (await mediaDevices.enumerateDevices()).filter((device) => device.kind === "videoinput");
    return found.map((device, index) => {
        const label = String(device.label || "").trim();
        return {
            deviceId: String(device.deviceId || ""),
            label: label || `Cámara ${index + 1}`,
            isVirtual: isLikelyVirtualCamera(label),
            hasLabel: Boolean(label)
        };
    });
}
const MIN_POLAR_ANGLE = 0.08;
const MAX_POLAR_ANGLE = Math.PI * 0.48;

function buildLandmarkerOptions(modelPath, delegate) {
    return {
        baseOptions: { modelAssetPath: modelPath, delegate },
        runningMode: "VIDEO",
        numHands: NUM_HANDS,
        minHandDetectionConfidence: MIN_HAND_DETECTION_CONFIDENCE,
        minHandPresenceConfidence: MIN_HAND_PRESENCE_CONFIDENCE,
        minTrackingConfidence: MIN_TRACKING_CONFIDENCE
    };
}

/**
 * Resuelve rutas de activos locales de MediaPipe hacia una URL absoluta canónica en navegador
 * (sin barra final para carpetas WASM), evitando fallos con base "./" o rutas relativas en bundles.
 */
export function resolveMediaPipeAssetUrl(relativePath, { stripTrailingSlash = false } = {}) {
    const cleanRel = String(relativePath || "").replace(/^\/+/, "");
    const rawBase = import.meta.env?.BASE_URL || "./";
    const baseWithSlash = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;

    let resolved = `${baseWithSlash}${cleanRel}`;
    if (typeof window !== "undefined" && window.location?.href) {
        try {
            resolved = new URL(cleanRel, new URL(baseWithSlash, window.location.href)).href;
        } catch {
            // Conservar ruta relativa limpia si el entorno no soporta construcción de URL
        }
    }

    return stripTrailingSlash ? resolved.replace(/\/+$/, "") : resolved;
}

/**
 * Inicia la reproducción del elemento <video> de forma tolerante a autoplay concurrente
 * (AbortError) y contenedores inicialmente ocultos, acotado con timeouts para no bloquear start().
 */
async function playVideoSafely(video, stream) {
    if (!video) return;

    video.muted = true;
    video.playsInline = true;
    video.setAttribute?.("playsinline", "");
    video.setAttribute?.("muted", "");

    // Hacer visible el contenedor antes de play() para evitar que el navegador pause la decodificación
    if (video.dataset) {
        video.dataset.active = "true";
    }
    const container = video.parentElement;
    if (container?.classList?.contains("webcam-container") && container.dataset) {
        container.dataset.active = "true";
    }

    video.srcObject = stream;

    if (typeof video.addEventListener === "function" && Number(video.readyState) < 1) {
        await Promise.race([
            new Promise((resolve) => {
                const onLoaded = () => {
                    video.removeEventListener("loadedmetadata", onLoaded);
                    resolve();
                };
                video.addEventListener("loadedmetadata", onLoaded, { once: true });
            }),
            new Promise((resolve) => setTimeout(resolve, 1500))
        ]);
    }

    if (typeof video.play !== "function") return;

    const attemptPlay = () =>
        Promise.race([
            Promise.resolve(video.play()),
            new Promise((resolve) => setTimeout(resolve, 3000))
        ]);

    try {
        await attemptPlay();
    } catch (playErr) {
        if (playErr?.name === "AbortError") {
            await new Promise((resolve) => setTimeout(resolve, 60));
            if (video.paused && video.srcObject === stream) {
                try {
                    await attemptPlay();
                } catch (retryErr) {
                    if (retryErr?.name !== "AbortError") {
                        throw retryErr;
                    }
                }
            }
            return;
        }
        throw playErr;
    }
}

/**
 * Calcula el punto de anclaje 3D para el zoom hacia el punto medio entre ambas manos.
 * Lanza un Raycaster contra el modelo activo; si no intersecta, usa el plano perpendicular en target.
 */
export function computeZoomAnchor({
    ndc,
    camera,
    target,
    object = null,
    raycaster = new THREE.Raycaster(),
    meshCandidates = null
}) {
    const safeTarget = target ? target.clone() : new THREE.Vector3();
    if (!camera) {
        return { point: safeTarget, source: "target" };
    }

    const nx = Number.isFinite(ndc?.x) ? THREE.MathUtils.clamp(ndc.x, -1, 1) : 0;
    const ny = Number.isFinite(ndc?.y) ? THREE.MathUtils.clamp(ndc.y, -1, 1) : 0;

    try {
        camera.updateProjectionMatrix?.();
        camera.updateMatrixWorld();
        raycaster.setFromCamera(new THREE.Vector2(nx, ny), camera);
    } catch {
        return { point: safeTarget, source: "target" };
    }

    if (object && Array.isArray(meshCandidates)) {
        try {
            const intersections = [];
            for (const candidate of meshCandidates) {
                if (candidate.box && raycaster.ray.intersectBox(candidate.box, new THREE.Vector3())) {
                    intersections.push(candidate);
                }
            }
            intersections.sort((a, b) => {
                const da = raycaster.ray.origin.distanceToSquared(a.box.getCenter(new THREE.Vector3()));
                const db = raycaster.ray.origin.distanceToSquared(b.box.getCenter(new THREE.Vector3()));
                return da - db;
            });
            for (const candidate of intersections.slice(0, 6)) {
                const hit = raycaster.intersectObject(candidate.mesh, false)[0];
                const pt = hit?.point;
                if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z) && hit.distance > 0) {
                    return { point: pt.clone(), source: "model" };
                }
            }
        } catch {
            // Si alguna malla falla en raycast, recurrir al plano perpendicular a la vista
        }
    } else if (object) {
        try {
            object.updateMatrixWorld(true);
            const hits = raycaster.intersectObject(object, true);
            for (const hit of hits) {
                const pt = hit?.point;
                if (
                    pt &&
                    Number.isFinite(pt.x) &&
                    Number.isFinite(pt.y) &&
                    Number.isFinite(pt.z) &&
                    hit.distance > 0
                ) {
                    return { point: pt.clone(), source: "model" };
                }
            }
        } catch {
            // Si alguna malla falla en raycast, recurrir al plano perpendicular a la vista
        }
    }

    const viewDir = new THREE.Vector3();
    camera.getWorldDirection(viewDir);
    if (viewDir.lengthSq() < 1e-6) {
        viewDir.subVectors(safeTarget, camera.position);
        if (viewDir.lengthSq() < 1e-6) {
            viewDir.set(0, 0, -1);
        } else {
            viewDir.normalize();
        }
    }

    const viewPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(viewDir, safeTarget);
    const planeHit = raycaster.ray.intersectPlane(viewPlane, new THREE.Vector3());
    if (
        planeHit &&
        Number.isFinite(planeHit.x) &&
        Number.isFinite(planeHit.y) &&
        Number.isFinite(planeHit.z)
    ) {
        return { point: planeHit, source: "plane" };
    }

    return { point: safeTarget, source: "target" };
}

/**
 * Aplica un paso de zoom moviendo tanto la cámara como controls.target hacia el ancla fija
 * con el mismo factor de escala, restringiendo target a la caja límite de pan (1,5×).
 */
export function applyAnchoredZoomStep({
    camera,
    target,
    anchor,
    nextDistance,
    minPan,
    maxPan
}) {
    if (!camera || !target || !Number.isFinite(nextDistance) || nextDistance <= 0) {
        return false;
    }

    const offset = camera.position.clone().sub(target);
    const currentDistance = offset.length();
    if (!Number.isFinite(currentDistance) || currentDistance <= 1e-4) {
        return false;
    }

    const scale = nextDistance / currentDistance;
    if (!Number.isFinite(scale) || scale <= 0) {
        return false;
    }

    if (
        !anchor ||
        !Number.isFinite(anchor.x) ||
        !Number.isFinite(anchor.y) ||
        !Number.isFinite(anchor.z)
    ) {
        const dir = offset.normalize();
        const nextPos = target.clone().addScaledVector(dir, nextDistance);
        if (Number.isFinite(nextPos.x) && Number.isFinite(nextPos.y) && Number.isFinite(nextPos.z)) {
            camera.position.copy(nextPos);
            return true;
        }
        return false;
    }

    const rawTarget = anchor.clone().addScaledVector(target.clone().sub(anchor), scale);
    const rawCameraPos = anchor.clone().addScaledVector(camera.position.clone().sub(anchor), scale);

    const clampedTarget = minPan && maxPan
        ? rawTarget.clone().clamp(minPan, maxPan)
        : rawTarget;
    const clampCorrection = clampedTarget.clone().sub(rawTarget);
    const finalCameraPos = rawCameraPos.add(clampCorrection);

    if (
        Number.isFinite(finalCameraPos.x) &&
        Number.isFinite(finalCameraPos.y) &&
        Number.isFinite(finalCameraPos.z) &&
        Number.isFinite(clampedTarget.x) &&
        Number.isFinite(clampedTarget.y) &&
        Number.isFinite(clampedTarget.z)
    ) {
        camera.position.copy(finalCameraPos);
        target.copy(clampedTarget);
        return true;
    }

    return false;
}

/** Avanza cámara y objetivo en la dirección de vista, conservando su separación. */
export function applyDollyThrough({ camera, target, distance, direction = null }) {
    if (!camera || !target || !Number.isFinite(distance) || distance <= 0) return false;
    if (![camera.position?.x, camera.position?.y, camera.position?.z, target.x, target.y, target.z].every(Number.isFinite)) return false;
    const forward = direction?.clone?.() || new THREE.Vector3();
    if (!direction) camera.getWorldDirection(forward);
    if (![forward.x, forward.y, forward.z].every(Number.isFinite) || forward.lengthSq() < 1e-10) return false;
    forward.normalize();
    camera.position.addScaledVector(forward, distance);
    target.addScaledVector(forward, distance);
    return [camera.position.x, camera.position.y, camera.position.z, target.x, target.y, target.z].every(Number.isFinite);
}

/**
 * Acumula un factor exponencial incremental por frame sobre la distancia objetivo de zoom,
 * aplicando frenado cuadrático suave en el 15% extremo cercano a los límites 0,35×..4×.
 */
export function applyIncrementalZoomTarget({
    targetDistance,
    zoomFactor,
    minDistance,
    maxDistance
}) {
    if (!Number.isFinite(targetDistance) || targetDistance <= 0) {
        return minDistance;
    }
    if (!Number.isFinite(zoomFactor) || zoomFactor <= 0 || zoomFactor === 1) {
        return THREE.MathUtils.clamp(targetDistance, minDistance, maxDistance);
    }

    const brakeZone = Math.max(minDistance * 0.2, 1e-5);
    let brakeFactor = 1.0;

    if (zoomFactor < 1 && targetDistance < minDistance + brakeZone) {
        const t = Math.max(0, (targetDistance - minDistance) / brakeZone);
        brakeFactor = Math.max(0.06, t * t);
    } else if (zoomFactor > 1 && targetDistance > maxDistance - brakeZone) {
        const t = Math.max(0, (maxDistance - targetDistance) / brakeZone);
        brakeFactor = Math.max(0.06, t * t);
    }

    const dampedFactor = Math.pow(zoomFactor, brakeFactor);
    return THREE.MathUtils.clamp(targetDistance * dampedFactor, minDistance, maxDistance);
}

/**
 * Calcula la siguiente distancia cámara-objetivo con límites 0,35×..4×
 * y frenado cuadrático suave en el 15% extremo del recorrido.
 */
export function computeZoomStepDistance({
    currentDistance,
    refDistance,
    zoomFactor,
    minDistance,
    maxDistance,
    dt,
    zoomSmoothing = GESTURE_SETTINGS.ZOOM_SMOOTHING
}) {
    if (!Number.isFinite(currentDistance) || !Number.isFinite(refDistance) || !Number.isFinite(zoomFactor) || zoomFactor <= 0) {
        return currentDistance;
    }

    const rawTargetDist = refDistance * zoomFactor;
    const brakeZone = Math.max(minDistance * 0.2, 1e-5);
    let brakeFactor = 1.0;

    if (rawTargetDist < currentDistance && currentDistance < minDistance + brakeZone) {
        const t = Math.max(0, (currentDistance - minDistance) / brakeZone);
        brakeFactor = Math.max(0.04, t * t);
    } else if (rawTargetDist > currentDistance && currentDistance > maxDistance - brakeZone) {
        const t = Math.max(0, (maxDistance - currentDistance) / brakeZone);
        brakeFactor = Math.max(0.04, t * t);
    }

    const desiredDist = THREE.MathUtils.clamp(rawTargetDist, minDistance, maxDistance);
    const safeDt = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    const maxDeltaPerFrame = Math.max(0.5, currentDistance * 12.0) * safeDt;
    const rawDelta = THREE.MathUtils.clamp(desiredDist - currentDistance, -maxDeltaPerFrame, maxDeltaPerFrame);
    const zoomSmooth = 1 - Math.exp(-Math.max(0, zoomSmoothing) * safeDt);

    return THREE.MathUtils.clamp(
        currentDistance + rawDelta * brakeFactor * zoomSmooth,
        minDistance,
        maxDistance
    );
}

export function createHandController({
    video,
    camera,
    controls,
    onStatus = () => {},
    overlayCanvas = null,
    onGesture = () => {},
    sensitivity = null,
    deviceId = "",
    onCamerasChange = null
}) {
    const gesture = createGestureState({ mirrored: true, initialMode: "model", sensitivity });
    const spherical = new THREE.Spherical();
    const scratchOffset = new THREE.Vector3();
    const scratchPosition = new THREE.Vector3();
    const scratchRight = new THREE.Vector3(1, 0, 0);
    const scratchUp = new THREE.Vector3(0, 1, 0);
    const scratchDelta = new THREE.Vector3();
    const scratchTarget = new THREE.Vector3();
    const scratchActualDelta = new THREE.Vector3();
    const scratchCenter = new THREE.Vector3();
    const scratchForward = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const overlay = createHandOverlay(overlayCanvas, video);
    const overlayDimensions = { width: 0, height: 0 };
    let lastOverlayMode = null;
    let lastVisibleHandCount = -1;

    let visionInstance = null;
    let landmarker = null;
    let currentDelegate = "GPU";
    let isRecoveringDelegate = false;

    let stream = null;
    let running = false;
    let selectedDeviceId = String(deviceId || "").trim();
    let activeDeviceId = "";
    let startingPromise = null;
    let disposed = false;

    let lastVideoTime = -1;
    let lastDetectionTime = -Infinity;
    let lastMonotonicTimestamp = 0;

    let hands = [];
    let handednesses = [];
    let activeHandCount = 0;
    let inGracePeriod = false;
    let object = null;
    let zoomMeshCandidates = null;
    let statusState = null;

    // Estado de sesión de zoom incremental con ancla 3D proyectada en el punto medio entre ambas manos
    const zoomSession = {
        active: false,
        wasMoving: false,
        targetDistance: 0,
        anchor: null
    };

    function resetZoomSession() {
        zoomSession.active = false;
        zoomSession.wasMoving = false;
        zoomSession.targetDistance = 0;
        zoomSession.anchor = null;
    }

    const modelBounds = {
        minPan: new THREE.Vector3(-60, -10, -60),
        maxPan: new THREE.Vector3(60, 60, 60),
        minDistance: 2,
        maxDistance: 400
    };
    let activeModelRadius = 1;
    function radiusForDolly() { return activeModelRadius; }

    function updateBounds(targetObject) {
        if (!targetObject) return;
        try {
            const box = new THREE.Box3().setFromObject(targetObject);
            if (box.isEmpty()) return;

            const center = box.getCenter(new THREE.Vector3());
            const size = box.getSize(new THREE.Vector3());
            const sphere = box.getBoundingSphere(new THREE.Sphere());
            const radius = Math.max(1, sphere.radius);
            activeModelRadius = radius;

            const halfPan = size.clone().multiplyScalar(PAN_BOUNDS_SCALE * 0.5);
            halfPan.x = Math.max(halfPan.x, 8);
            halfPan.y = Math.max(halfPan.y, 8);
            halfPan.z = Math.max(halfPan.z, 8);

            modelBounds.minPan = center.clone().sub(halfPan);
            modelBounds.maxPan = center.clone().add(halfPan);

            modelBounds.minDistance = Math.max(ZOOM_MIN_ABSOLUTE, radius * ZOOM_MIN_RADIUS_FACTOR);
            modelBounds.maxDistance = Math.max(modelBounds.minDistance + 10, radius * ZOOM_MAX_RADIUS_FACTOR);

            if (controls) {
                controls.minDistance = modelBounds.minDistance;
                controls.maxDistance = modelBounds.maxDistance;
            }
        } catch (err) {
            console.warn("No se pudieron calcular los límites del modelo:", err);
        }
    }

    function report(state, message) {
        if (state === statusState) return;
        statusState = state;
        onStatus({ state, message });
    }

    function hideVideoPreview() {
        if (!video) return;
        video.srcObject = null;
        if (video.dataset) {
            video.dataset.active = "false";
        }
        const container = video.parentElement;
        if (container?.classList?.contains("webcam-container") && container.dataset) {
            container.dataset.active = "false";
        }
    }

    const getMediaDevices = () => globalThis.navigator?.mediaDevices;

    async function notifyCameras() {
        const devices = await listVideoDevices();
        onCamerasChange?.({ devices, selectedDeviceId, activeDeviceId });
        return devices;
    }

    async function acquireCameraStream(preferredDeviceId = "") {
        const mediaDevices = getMediaDevices();
        if (!mediaDevices?.getUserMedia) {
            throw new Error("El navegador no permite acceso a la cámara en este contexto");
        }
        if (stream) {
            for (const track of stream.getTracks?.() || []) track.stop();
            stream = null;
        }
        if (video) video.srcObject = null;

        const retryable = new Set(["OverconstrainedError", "ConstraintNotSatisfiedError", "NotReadableError", "AbortError"]);
        if (preferredDeviceId) {
            const exact = (withSize) => mediaDevices.getUserMedia({
                audio: false,
                video: {
                    deviceId: { exact: preferredDeviceId },
                    ...(withSize ? { width: { ideal: 320, max: 640 }, height: { ideal: 240, max: 480 }, frameRate: { ideal: 30, max: 30 } } : {})
                }
            });
            try {
                return await exact(true);
            } catch (err) {
                if (!retryable.has(err?.name)) throw localizeCameraError(err);
                await new Promise((resolve) => setTimeout(resolve, 150));
                try {
                    return await exact(false);
                } catch (retryError) {
                    throw new Error("La cámara seleccionada está desconectada o en uso. Elige otra cámara o libera el dispositivo e intenta de nuevo.", { cause: retryError });
                }
            }
        }

        const devices = await listVideoDevices(mediaDevices).catch(() => []);
        const physicalDevices = sortVideoDevicesForAuto(devices).filter((item) => item.deviceId && !item.isVirtual);
        const shouldPreferPhysical = devices.some((item) => item.deviceId) && devices[0]?.isVirtual && physicalDevices.length > 0;
        const tryExact = async (device) => {
            const constraints = (withSize) => ({
                audio: false,
                video: {
                    deviceId: { exact: device.deviceId },
                    ...(withSize ? { width: { ideal: 320, max: 640 }, height: { ideal: 240, max: 480 }, frameRate: { ideal: 30, max: 30 } } : {})
                }
            });
            try {
                return await mediaDevices.getUserMedia(constraints(true));
            } catch (error) {
                if (!retryable.has(error?.name)) throw error;
                await new Promise((resolve) => setTimeout(resolve, 150));
                return mediaDevices.getUserMedia(constraints(false));
            }
        };
        if (shouldPreferPhysical) {
            for (const device of physicalDevices) {
                try { return await tryExact(device); } catch { /* probar la siguiente cámara física */ }
            }
        }

        const attempts = [
            () => mediaDevices.getUserMedia({
                audio: false,
                video: {
                    width: { ideal: 320, max: 640 },
                    height: { ideal: 240, max: 480 },
                    frameRate: { ideal: 30, max: 30 },
                    facingMode: "user"
                }
            }),
            () => mediaDevices.getUserMedia({ audio: false, video: true })
        ];
        const errors = [];
        try {
            return await attempts[0]();
        } catch (err) {
            errors.push(err);
            if (!retryable.has(err?.name)) throw localizeCameraError(err);
        }

        await new Promise((resolve) => setTimeout(resolve, 150));
        try {
            return await attempts[1]();
        } catch (err) {
            errors.push(err);
            if (!retryable.has(err?.name)) throw localizeCameraError(err);
        }

        if (typeof mediaDevices.enumerateDevices === "function") {
            let devices = [];
            try { devices = sortVideoDevicesForAuto(await listVideoDevices(mediaDevices)); } catch (err) { errors.push(err); }
            for (const device of devices.filter((item) => item.deviceId)) {
                try {
                    return await mediaDevices.getUserMedia({
                        audio: false,
                        video: { deviceId: { exact: device.deviceId } }
                    });
                } catch (err) {
                    errors.push(err);
                    if (!retryable.has(err?.name)) throw localizeCameraError(err);
                }
            }
        }
        throw localizeCameraError(errors.at(-1) || errors[0]);
    }

    function localizeCameraError(error) {
        const names = new Set(["NotReadableError", "OverconstrainedError", "ConstraintNotSatisfiedError", "AbortError"]);
        if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError") {
            return new Error("Permiso de cámara denegado. Habilita el acceso a la cámara en el navegador.", { cause: error });
        }
        if (error?.name === "NotFoundError") {
            return new Error("No se detectó ninguna cámara conectada en este equipo.", { cause: error });
        }
        if (names.has(error?.name) || /Could not start video source/i.test(error?.message || "")) {
            return new Error("La cámara está ocupada por otra pestaña o programa (cierra la otra pestaña o app de cámara y vuelve a intentar)", { cause: error });
        }
        return error;
    }

    async function ensureLandmarker() {
        if (landmarker) return landmarker;

        const wasmPath = resolveMediaPipeAssetUrl("mediapipe/wasm", { stripTrailingSlash: true });
        const modelPath = resolveMediaPipeAssetUrl("mediapipe/hand_landmarker.task");

        try {
            if (!visionInstance) {
                visionInstance = await FilesetResolver.forVisionTasks(wasmPath);
            }

            try {
                landmarker = await HandLandmarker.createFromOptions(
                    visionInstance,
                    buildLandmarkerOptions(modelPath, currentDelegate)
                );
            } catch (gpuError) {
                console.warn("MediaPipe GPU no disponible, usando CPU:", gpuError);
                currentDelegate = "CPU";
                landmarker = await HandLandmarker.createFromOptions(
                    visionInstance,
                    buildLandmarkerOptions(modelPath, "CPU")
                );
            }

            lastMonotonicTimestamp = 0;
            return landmarker;
        } catch (initError) {
            visionInstance = null;
            landmarker = null;
            throw initError;
        }
    }

    async function start() {
        if (disposed) return;
        if (running) return;
        if (startingPromise) return startingPromise;

        startingPromise = (async () => {
            report("loading", "Cargando detección de manos…");
            try {
                if (!stream || !stream.active) {
                    stream = await acquireCameraStream(selectedDeviceId);
                }

                await playVideoSafely(video, stream);
                activeDeviceId = stream.getVideoTracks?.()[0]?.getSettings?.()?.deviceId || selectedDeviceId || "";
                await notifyCameras();
                await ensureLandmarker();

                overlay.resize();
                overlay.clear();
                running = true;
                lastVideoTime = -1;
                lastDetectionTime = -Infinity;
                // No retroceder nunca el timestamp si la instancia de HandLandmarker fue reutilizada
                lastMonotonicTimestamp = Math.max(lastMonotonicTimestamp, Math.round(performance.now()));
                hands = [];
                handednesses = [];
                activeHandCount = 0;
                inGracePeriod = false;
                gesture.reset();
                resetZoomSession();

                report("no-hand", "Sin mano detectada");
            } catch (error) {
                console.error("Error al iniciar controlador de manos:", error);
                stream?.getTracks().forEach((track) => track.stop());
                stream = null;
                hideVideoPreview();
                running = false;
                overlay.clear();
                report("error", error?.message || "No se pudo iniciar la cámara o MediaPipe");
                throw error;
            } finally {
                startingPromise = null;
            }
        })();

        return startingPromise;
    }

    function stop() {
        running = false;
        if (stream) {
            stream.getTracks().forEach((track) => track.stop());
            stream = null;
        }
        activeDeviceId = "";
        hideVideoPreview();

        overlay.clear();
        hands = [];
        handednesses = [];
        activeHandCount = 0;
        inGracePeriod = false;
        gesture.reset();
        resetZoomSession();

        if (controls) {
            controls.autoRotate = false;
            controls.autoRotateSpeed = 0;
            controls.enabled = true;
        }

        report("idle", "Detección de manos detenida");
    }

    function setMode(mode) {
        gesture.setMode(mode);
        resetZoomSession();
        if ((mode === "carousel" || mode === "detail") && controls) {
            controls.autoRotate = false;
        }
    }

    function getMode() {
        return gesture.getMode();
    }

    async function getVideoDevices() {
        return notifyCameras();
    }

    async function probeVideoDevices() {
        let devices = await listVideoDevices();
        if (devices.some((item) => !item.hasLabel) && !running) {
            const mediaDevices = getMediaDevices();
            try {
                const temporaryStream = await mediaDevices.getUserMedia({ audio: false, video: true });
                for (const track of temporaryStream.getTracks?.() || []) track.stop();
                devices = await getVideoDevices();
            } catch {
                onCamerasChange?.({ devices, selectedDeviceId, activeDeviceId });
            }
        } else {
            onCamerasChange?.({ devices, selectedDeviceId, activeDeviceId });
        }
        return devices;
    }

    function getSelectedDeviceId() { return selectedDeviceId; }
    function getActiveDeviceId() { return activeDeviceId; }

    async function setDeviceId(nextDeviceId, { restartIfRunning = true } = {}) {
        selectedDeviceId = String(nextDeviceId || "").trim();
        if (!running || !restartIfRunning) {
            await notifyCameras();
            return;
        }
        running = false;
        if (stream) {
            for (const track of stream.getTracks?.() || []) track.stop();
            stream = null;
        }
        if (video) video.srcObject = null;
        try {
            stream = await acquireCameraStream(selectedDeviceId);
            await playVideoSafely(video, stream);
            activeDeviceId = stream.getVideoTracks?.()[0]?.getSettings?.()?.deviceId || selectedDeviceId || "";
            lastVideoTime = -1;
            running = true;
            await notifyCameras();
        } catch (error) {
            stream?.getTracks?.().forEach((track) => track.stop());
            stream = null;
            activeDeviceId = "";
            hideVideoPreview();
            throw error;
        }
    }

    const mediaDevices = getMediaDevices();
    const onDeviceChange = () => { void getVideoDevices().catch(() => {}); };
    mediaDevices?.addEventListener?.("devicechange", onDeviceChange);

    function update(deltaSeconds) {
        if (disposed || !running) return;

        try {
            const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
            const now = performance.now();
            let didRunDetection = false;

            if (
                landmarker &&
                !isRecoveringDelegate &&
                video &&
                video.readyState >= 2 &&
                video.currentTime !== lastVideoTime &&
                now - lastDetectionTime >= DETECTION_INTERVAL_MS
            ) {
                didRunDetection = true;
                lastVideoTime = video.currentTime;
                lastDetectionTime = now;
                lastMonotonicTimestamp = Math.max(lastMonotonicTimestamp + 1, Math.round(now));

                try {
                    const result = landmarker.detectForVideo(video, lastMonotonicTimestamp);
                    hands = result?.landmarks || [];
                    handednesses = result?.handednesses || result?.handedness || [];
                } catch (detectError) {
                    console.warn("Fallo detectForVideo con delegado", currentDelegate, detectError);
                    if (currentDelegate === "GPU" && visionInstance) {
                        isRecoveringDelegate = true;
                        hands = [];
                        handednesses = [];
                        const modelPath = resolveMediaPipeAssetUrl("mediapipe/hand_landmarker.task");
                        (async () => {
                            try {
                                landmarker?.close();
                                landmarker = null;
                                currentDelegate = "CPU";
                                landmarker = await HandLandmarker.createFromOptions(
                                    visionInstance,
                                    buildLandmarkerOptions(modelPath, "CPU")
                                );
                                lastMonotonicTimestamp = 0;
                            } catch (fallbackErr) {
                                console.error("Fallo al cambiar a delegado CPU:", fallbackErr);
                                report("error", "Falló la detección de manos en GPU y CPU");
                                stop();
                            } finally {
                                isRecoveringDelegate = false;
                            }
                        })();
                    } else {
                        hands = [];
                        handednesses = [];
                        report("error", detectError?.message || "Falló la detección de manos");
                        stop();
                        return;
                    }
                }

            }

            const lastOverlayWidth = overlayDimensions.width;
            const lastOverlayHeight = overlayDimensions.height;
            if (video && (video.videoWidth !== lastOverlayWidth || video.videoHeight !== lastOverlayHeight)) {
                overlay.resize();
                overlayDimensions.width = video?.videoWidth || 0;
                overlayDimensions.height = video?.videoHeight || 0;
                overlayDimensions.width = video.videoWidth;
            }

            const currentDistance = camera.position.distanceTo(controls.target);
            const state = gesture.update({
                hands,
                handednesses,
                deltaSeconds: dt,
                cameraDistance: currentDistance,
                hasFreshFrame: didRunDetection
            });
            activeHandCount = state.handCount || 0;
            inGracePeriod = Boolean(state.inGracePeriod);
            const visibleHands = Array.isArray(state.activeHands) && state.activeHands.length > 0
                ? state.activeHands
                : [];

            if (didRunDetection || state.mode !== lastOverlayMode || visibleHands.length !== lastVisibleHandCount) {
                overlay.draw({
                    hands: visibleHands,
                    mode: state.mode,
                    pinchRatio: state.pinchRatio,
                    fistRatio: state.fistRatio
                });
                lastOverlayMode = state.mode;
                lastVisibleHandCount = visibleHands.length;
            }

            if (typeof onGesture === "function" && Array.isArray(state.gestures) && state.gestures.length > 0) {
                for (const g of state.gestures) {
                    onGesture(g);
                }
            }

            const statusMap = {
                "no-hand": ["no-hand", "Sin mano detectada"],
                rotating: ["rotating", "1 mano abierta: mueve para rotar el modelo"],
                panning: ["panning", "1 mano cerrada (puño): mueve para desplazar"],
                zooming: ["zooming", "2 puños: separa para acercar, junta para alejar"],
                "zoom-paused": ["zoom-paused", "Zoom en pausa: cierra ambos puños para continuar"],
                carousel: ["carousel", "Modo carrusel: desliza para navegar o pellizca para abrir"],
                ...(gesture.getMode() === "detail" ? {
                    rotating: ["rotating", "Detalle: palma abierta, desliza para cambiar lámina o baja para cerrar"],
                    panning: ["panning", "Detalle: puño cerrado, mueve para desplazar"],
                    zooming: ["zooming", "Detalle: separa o junta ambos puños para ajustar zoom"],
                    "zoom-paused": ["zoom-paused", "Detalle: abre ambas manos para pausar el zoom"]
                } : {})
            };

            if (landmarker && statusState !== "error") {
                if (!(state.mode === "no-hand" && state.inGracePeriod)) {
                    const reportData = (state.mode === "zooming" || state.mode === "zoom-paused")
                        ? [state.mode, state.mode === "zoom-paused" ? "Zoom en pausa" : "Dos puños: zoom enganchado"]
                        : (statusMap[state.mode] || ["no-hand", "Sin mano detectada"]);
                    report(reportData[0], reportData[1]);
                }
            }

            if (gesture.getMode() === "carousel" || gesture.getMode() === "detail") {
                if (controls) {
                    controls.autoRotate = false;
                }
                resetZoomSession();
                return;
            }

            if (camera && controls && controls.target) {
                controls.enabled = true;

                // 1. Rotación orbital con 1 mano abierta
                if (state.mode === "rotating" && !state.changed && !state.reentryStabilizing) {
                    resetZoomSession();
                    const factor = 1 - Math.exp(-GESTURE_SETTINGS.ROTATION_SMOOTHING * dt);
                    if (Number.isFinite(factor) && factor > 0 && (state.rotationX !== 0 || state.rotationY !== 0)) {
                        const offset = scratchOffset.copy(camera.position).sub(controls.target);
                        if (offset.lengthSq() > 0.0001) {
                            spherical.setFromVector3(offset);
                            const nextTheta = spherical.theta - state.rotationY * factor;
                            const minPolar = Number.isFinite(controls.minPolarAngle) ? controls.minPolarAngle : MIN_POLAR_ANGLE;
                            const maxPolar = Number.isFinite(controls.maxPolarAngle) ? controls.maxPolarAngle : MAX_POLAR_ANGLE;
                            const nextPhi = THREE.MathUtils.clamp(spherical.phi + state.rotationX * factor, minPolar, maxPolar);

                            if (Number.isFinite(nextTheta) && Number.isFinite(nextPhi)) {
                                spherical.theta = nextTheta;
                                spherical.phi = nextPhi;
                                const newPos = scratchPosition.setFromSpherical(spherical).add(controls.target);
                                if (Number.isFinite(newPos.x) && Number.isFinite(newPos.y) && Number.isFinite(newPos.z)) {
                                    camera.position.copy(newPos);
                                    controls.update();
                                }
                            }
                        }
                    }
                }

                // 2. Desplazamiento (Pan) con 1 mano cerrada (puño) dentro de la caja 1,5×
                if (state.mode === "panning" && !state.changed && !state.reentryStabilizing) {
                    resetZoomSession();
                    const factor = 1 - Math.exp(-GESTURE_SETTINGS.PAN_SMOOTHING * dt);
                    if (Number.isFinite(factor) && factor > 0 && (state.panDeltaX !== 0 || state.panDeltaY !== 0)) {
                        const panSpeed = currentDistance * GESTURE_SETTINGS.PAN_SENSITIVITY * factor;
                        const camRight = scratchRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
                        const camUp = scratchUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();

                        const deltaWorld = scratchDelta.set(0, 0, 0)
                            .addScaledVector(camRight, -state.panDeltaX * panSpeed)
                            .addScaledVector(camUp, state.panDeltaY * panSpeed);

                        if (Number.isFinite(deltaWorld.x) && Number.isFinite(deltaWorld.y) && Number.isFinite(deltaWorld.z)) {
                            const oldTarget = controls.target;
                            const newTarget = scratchTarget.copy(oldTarget).add(deltaWorld).clamp(modelBounds.minPan, modelBounds.maxPan);
                            const actualDelta = scratchActualDelta.copy(newTarget).sub(oldTarget);

                            camera.position.add(actualDelta);
                            controls.target.copy(newTarget);
                            controls.update();
                        }
                    }
                }

                // 3. Zoom incremental a dos manos hacia el punto medio (se detiene cuando las manos quedan quietas)
                if (state.mode === "zooming") {
                    const hasZoomDelta = !state.zoomIgnored &&
                        !state.reentryStabilizing &&
                        Number.isFinite(state.zoomFactor) &&
                        state.zoomFactor !== 1;

                    if (!zoomSession.active && !state.reentryStabilizing) {
                        const anchorNdc = state.zoomAnchorNdc || state.pinchNdc || { x: 0, y: 0 };
                        const anchorResult = computeZoomAnchor({
                            ndc: anchorNdc,
                            camera,
                            target: controls.target,
                            object,
                            raycaster,
                            meshCandidates: zoomMeshCandidates
                        });
                        zoomSession.active = true;
                        zoomSession.wasMoving = false;
                        zoomSession.targetDistance = THREE.MathUtils.clamp(
                            currentDistance,
                            modelBounds.minDistance,
                            modelBounds.maxDistance
                        );
                        zoomSession.anchor = anchorResult.point;
                    }

                    if (zoomSession.active && hasZoomDelta) {
                        if (!zoomSession.wasMoving) {
                            // Fijar ancla Raycaster actualizada al comenzar cada ráfaga de movimiento de zoom
                            const anchorNdc = state.zoomAnchorNdc || state.pinchNdc || { x: 0, y: 0 };
                            const anchorResult = computeZoomAnchor({
                                ndc: anchorNdc,
                                camera,
                                target: controls.target,
                                object,
                                raycaster,
                                meshCandidates: zoomMeshCandidates
                            });
                            zoomSession.anchor = anchorResult.point;
                            zoomSession.targetDistance = THREE.MathUtils.clamp(
                                currentDistance,
                                modelBounds.minDistance,
                                modelBounds.maxDistance
                            );
                        }
                        zoomSession.wasMoving = true;
                        let zoomFactor = state.zoomFactor;
                        // Alejamiento logarítmico más fuerte cuando la cámara está dentro del modelo.
                        if (zoomFactor > 1) {
                            const depth = THREE.MathUtils.clamp(
                                Math.log(Math.max(activeModelRadius * 0.3, currentDistance) / Math.max(modelBounds.minDistance, currentDistance)),
                                0,
                                4
                            );
                            zoomFactor = Math.pow(zoomFactor, GESTURE_SETTINGS.ZOOM_OUT_GAIN * (1 + depth));
                        }
                        zoomSession.targetDistance = applyIncrementalZoomTarget({
                            targetDistance: zoomSession.targetDistance,
                            zoomFactor,
                            minDistance: modelBounds.minDistance,
                            maxDistance: modelBounds.maxDistance
                        });
                        if (state.zoomFactor < 1 && currentDistance < activeModelRadius * 0.3) {
                            const proximity = THREE.MathUtils.clamp(1 - currentDistance / (activeModelRadius * 0.3), 0, 1);
                            zoomSession.targetDistance = applyIncrementalZoomTarget({
                                targetDistance: zoomSession.targetDistance,
                                zoomFactor: Math.pow(state.zoomFactor, 1 + proximity * 2.5),
                                minDistance: modelBounds.minDistance,
                                maxDistance: modelBounds.maxDistance
                            });
                        }
                        if (state.zoomFactor > 1) {
                            const center = object?.getWorldPosition?.(scratchCenter);
                            if (!center) scratchCenter.set(0, 0, 0);
                            const safeCenter = center || scratchCenter;
                            const depth = THREE.MathUtils.clamp(1 - currentDistance / (activeModelRadius * 0.3), 0, 1);
                            controls.target.lerp(safeCenter, Math.min(0.18, depth * 0.08));
                            zoomSession.anchor?.lerp(safeCenter, Math.min(0.18, depth * 0.08));
                        }
                        // Al agotar el rango, cada gesto adicional se convierte en avance suave dentro del modelo.
                        const requested = Math.max(0, -Math.log(state.zoomFactor) * radiusForDolly());
                        if (currentDistance <= modelBounds.minDistance * 1.05 && state.zoomFactor < 1 && requested > 0) {
                            const forward = zoomSession.anchor
                                ? scratchForward.copy(zoomSession.anchor).sub(camera.position)
                                : scratchForward.set(0, 0, 0);
                            if (!zoomSession.anchor) camera.getWorldDirection(forward);
                            const capped = Math.min(requested * 0.08, Math.max(0.02, radiusForDolly() * 0.025));
                            applyDollyThrough({ camera, target: controls.target, distance: capped, direction: forward });
                            zoomSession.targetDistance = modelBounds.minDistance;
                        }
                    } else if (didRunDetection && !hasZoomDelta) {
                        zoomSession.wasMoving = false;
                    }

                    if (zoomSession.active && !state.reentryStabilizing) {
                        const distGap = Math.abs(zoomSession.targetDistance - currentDistance);
                        if (distGap > 1e-4) {
                            const nextDistance = smoothValue(
                                currentDistance,
                                zoomSession.targetDistance,
                                GESTURE_SETTINGS.ZOOM_SMOOTHING,
                                dt
                            );
                            if (
                                applyAnchoredZoomStep({
                                    camera,
                                    target: controls.target,
                                    anchor: zoomSession.anchor,
                                    nextDistance,
                                    minPan: modelBounds.minPan,
                                    maxPan: modelBounds.maxPan
                                })
                            ) {
                                controls.update();
                            }
                        } else if (!zoomSession.wasMoving) {
                            zoomSession.targetDistance = currentDistance;
                        }
                    }
                } else {
                    resetZoomSession();

                    if (currentDistance < modelBounds.minDistance || currentDistance > modelBounds.maxDistance) {
                        const targetDist = THREE.MathUtils.clamp(currentDistance, modelBounds.minDistance, modelBounds.maxDistance);
                        const returnFactor = 1 - Math.exp(-4 * dt);
                        const returnDist = THREE.MathUtils.lerp(currentDistance, targetDist, returnFactor);
                        const dir = scratchOffset.copy(camera.position).sub(controls.target);
                        if (dir.lengthSq() > 0.0001 && Number.isFinite(returnDist)) {
                            dir.normalize();
                            camera.position.copy(scratchPosition.copy(controls.target).addScaledVector(dir, returnDist));
                            controls.update();
                        }
                    }
                }

                // La autorrotación por inactividad se gestiona exclusivamente desde main.js
                // cuando no hay manos detectadas (tras el periodo de gracia de 300 ms).
            }
        } catch (error) {
            console.error("Excepción en hand-controls update:", error);
            report("error", error?.message || "Error en el controlador de gestos");
            stop();
        }
    }

    function dispose() {
        stop();
        disposed = true;
        mediaDevices?.removeEventListener?.("devicechange", onDeviceChange);
        overlay.dispose();
        try {
            landmarker?.close();
        } catch {
            // Ignorar error al cerrar
        }
        landmarker = null;
        visionInstance = null;
        if (controls) {
            controls.autoRotate = false;
        }
    }

    return {
        start,
        stop,
        isRunning() {
            return running;
        },
        update,
        setSensitivity(next) {
            return gesture.setSensitivity(next);
        },
        getSensitivity() {
            return gesture.getSensitivity();
        },
        setObject(nextObject) {
            object = nextObject;
            resetZoomSession();
            updateBounds(nextObject);
            zoomMeshCandidates = [];
            if (nextObject) {
                nextObject.updateMatrixWorld(true);
                nextObject.traverse((mesh) => {
                    if (!mesh?.isMesh || mesh.isInstancedMesh || !mesh.geometry) return;
                    const geometry = mesh.geometry;
                    const triangles = geometry.index
                        ? geometry.index.count / 3
                        : (geometry.attributes.position?.count || 0) / 3;
                    if (!(triangles < 35000)) return;
                    if (!geometry.boundingBox) geometry.computeBoundingBox();
                    if (!geometry.boundingBox) return;
                    zoomMeshCandidates.push({ mesh, box: geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld) });
                });
            }
        },
        isHandDetected() {
            return running && (activeHandCount > 0 || inGracePeriod);
        },
        setMode,
        getMode,
        getVideoDevices,
        probeVideoDevices,
        getSelectedDeviceId,
        getActiveDeviceId,
        setDeviceId,
        dispatchGesture: onGesture,
        dispose
    };
}
