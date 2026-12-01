/**
 * @file hand-controls.js
 * Controlador de visión por computadora para interacción con modelos 3D y navegación de carrusel
 * mediante MediaPipe Hand Landmarker y una sola mano.
 *
 * CONTRATO DE API:
 * - createHandController({ video, camera, controls, onStatus, overlayCanvas, onGesture })
 *   - Parámetros:
 *     - video: HTMLVideoElement (elemento de video para la webcam)
 *     - camera: THREE.Camera (cámara de la escena 3D)
 *     - controls: OrbitControls (controles de órbita de Three.js)
 *     - onStatus: (status: { state: string, message: string }) => void (opcional)
 *     - overlayCanvas: HTMLCanvasElement (lienzo para visualización de landmarks) (opcional)
 *     - onGesture: (gesture: { type: string, direction?: "left" | "right" }) => void (opcional)
 *   - Métodos retornados:
 *     - start(): Promise<void> - Inicia la webcam y el modelo de MediaPipe
 *     - stop(): void - Detiene la webcam y la detección
 *     - isRunning(): boolean - Consulta si el controlador está activo
 *     - update(deltaSeconds: number): void - Debe llamarse en el render loop de la escena
 *     - setObject(object3d: THREE.Object3D): void - Asigna el modelo activo de referencia
 *     - isHandDetected(): boolean - Consulta si hay al menos una mano detectada en el frame
 *     - setMode(mode: "model" | "carousel"): void - Alterna entre modo 3D y modo carrusel
 *     - getMode(): "model" | "carousel" - Retorna el modo activo
 *     - dispatchGesture(gesture: object): void - Despacha gestos manualmente
 *     - dispose(): void - Libera recursos, detiene el stream y cierra MediaPipe
 *
 * ESTADOS DE onStatus:
 * - "idle": Controlador detenido ("Detección de manos detenida")
 * - "loading": Inicializando cámara y modelo WASM ("Cargando detección de manos…")
 * - "no-hand": Cámara activa pero no se detecta ninguna mano ("Sin mano detectada")
 * - "rotating": Mano abierta detectada en modo modelo ("Una mano: mueve para rotar el modelo")
 * - "panning": Puño cerrado detectado en modo modelo ("Puño cerrado: mueve para desplazar")
 * - "zooming": Pellizco detectado en modo modelo ("Pellizco: junta dedos para alejar, separa para acercar")
 * - "carousel": Mano activa en modo carrusel ("Modo carrusel: desliza para navegar o pellizca para abrir")
 * - "error": Error en getUserMedia o inferencia ("Error en el controlador de gestos")
 */

import * as THREE from "three";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import { GESTURE_SETTINGS, createGestureState, smoothValue } from "./gesture-state.js";
import { createHandOverlay } from "./hand-overlay.js";

const BASE = import.meta.env?.BASE_URL ?? "./";
const WASM_PATH = `${BASE}mediapipe/wasm`;
const MODEL_PATH = `${BASE}mediapipe/hand_landmarker.task`;
export const DETECTION_INTERVAL_MS = 25;
export const ZOOM_MIN_RADIUS_FACTOR = 0.35;
export const ZOOM_MAX_RADIUS_FACTOR = 4.0;
export const PAN_BOUNDS_SCALE = 1.5;
const MIN_POLAR_ANGLE = 0.08;
const MAX_POLAR_ANGLE = Math.PI * 0.48;

/**
 * Calcula el punto de anclaje 3D para el zoom hacia el cursor/pellizco (estilo Google Maps).
 * Primero lanza un Raycaster desde las coordenadas NDC contra el modelo activo; si no hay
 * intersección, intersecta contra el plano perpendicular a la vista que pasa por target.
 * @param {Object} params
 * @param {{x: number, y: number}} params.ndc
 * @param {THREE.Camera} params.camera
 * @param {THREE.Vector3} params.target
 * @param {THREE.Object3D|null} [params.object]
 * @param {THREE.Raycaster} [params.raycaster]
 * @returns {{ point: THREE.Vector3, source: "model" | "plane" | "target" }}
 */
export function computeZoomAnchor({
    ndc,
    camera,
    target,
    object = null,
    raycaster = new THREE.Raycaster()
}) {
    const safeTarget = target ? target.clone() : new THREE.Vector3();
    if (!camera) {
        return { point: safeTarget, source: "target" };
    }

    const nx = Number.isFinite(ndc?.x) ? THREE.MathUtils.clamp(ndc.x, -1, 1) : 0;
    const ny = Number.isFinite(ndc?.y) ? THREE.MathUtils.clamp(ndc.y, -1, 1) : 0;

    camera.updateMatrixWorld();
    raycaster.setFromCamera(new THREE.Vector2(nx, ny), camera);

    if (object) {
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
 * con el mismo factor de escala (equivalente a zoomToCursor de OrbitControls), preservando
 * la distancia nextDistance y restringiendo target a la caja límite de pan (1,5×).
 * @param {Object} params
 * @param {THREE.Camera} params.camera
 * @param {THREE.Vector3} params.target
 * @param {THREE.Vector3|null} params.anchor
 * @param {number} params.nextDistance
 * @param {THREE.Vector3} params.minPan
 * @param {THREE.Vector3} params.maxPan
 * @returns {boolean}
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

    // Escalar cámara y target respecto al ancla con el mismo factor
    const rawTarget = anchor.clone().addScaledVector(target.clone().sub(anchor), scale);
    const rawCameraPos = anchor.clone().addScaledVector(camera.position.clone().sub(anchor), scale);

    // Restringir el target dentro de la caja límite de pan 1,5× conservando el vector de vista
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

/**
 * Calcula la siguiente distancia cámara-objetivo con embrague acumulativo, límites 0,35×..4×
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
    const brakeZone = Math.max(1, (maxDistance - minDistance) * 0.15);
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
    const maxDeltaPerFrame = Math.max(0.2, currentDistance * 4.0) * safeDt;
    const rawDelta = THREE.MathUtils.clamp(desiredDist - currentDistance, -maxDeltaPerFrame, maxDeltaPerFrame);
    const zoomSmooth = 1 - Math.exp(-Math.max(0, zoomSmoothing) * safeDt);

    return THREE.MathUtils.clamp(
        currentDistance + rawDelta * brakeFactor * zoomSmooth,
        minDistance,
        maxDistance
    );
}

export async function createHandController({
    video,
    camera,
    controls,
    onStatus = () => {},
    overlayCanvas = null,
    onGesture = () => {}
}) {
    const gesture = createGestureState({ mirrored: true, initialMode: "model" });
    const spherical = new THREE.Spherical();
    const raycaster = new THREE.Raycaster();
    const overlay = createHandOverlay(overlayCanvas, video);

    let visionInstance = null;
    let landmarker = null;
    let currentDelegate = "GPU";
    let isRecoveringDelegate = false;

    let stream = null;
    let running = false;
    let startingPromise = null;
    let disposed = false;

    let lastVideoTime = -1;
    let lastDetectionTime = -Infinity;
    let lastMonotonicTimestamp = 0;

    let hands = [];
    let object = null;
    let statusState = null;
    let autoRotateAmount = 0;

    // Estado del embrague de zoom con ancla 3D fija durante cada pellizco
    let zoomClutch = {
        active: false,
        refDistance: 0,
        anchor: null
    };

    function resetZoomClutch() {
        zoomClutch.active = false;
        zoomClutch.refDistance = 0;
        zoomClutch.anchor = null;
    }

    // Límites de navegación según el tamaño del modelo
    const modelBounds = {
        minPan: new THREE.Vector3(-60, -10, -60),
        maxPan: new THREE.Vector3(60, 60, 60),
        minDistance: 2,
        maxDistance: 400
    };

    function updateBounds(targetObject) {
        if (!targetObject) return;
        try {
            const box = new THREE.Box3().setFromObject(targetObject);
            if (box.isEmpty()) return;

            const center = box.getCenter(new THREE.Vector3());
            const size = box.getSize(new THREE.Vector3());
            const sphere = box.getBoundingSphere(new THREE.Sphere());
            const radius = Math.max(1, sphere.radius);

            // Caja límite de pan: 1,5× el tamaño del modelo (+/- 0.75 * size desde el centro)
            const halfPan = size.clone().multiplyScalar(PAN_BOUNDS_SCALE * 0.5);
            halfPan.x = Math.max(halfPan.x, 8);
            halfPan.y = Math.max(halfPan.y, 8);
            halfPan.z = Math.max(halfPan.z, 8);

            modelBounds.minPan = center.clone().sub(halfPan);
            modelBounds.maxPan = center.clone().add(halfPan);

            // Límites de zoom: 0,35× y 4× el radio de la esfera envolvente
            modelBounds.minDistance = Math.max(0.5, radius * ZOOM_MIN_RADIUS_FACTOR);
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

    async function ensureLandmarker() {
        if (landmarker) return landmarker;
        if (!visionInstance) {
            visionInstance = await FilesetResolver.forVisionTasks(WASM_PATH);
        }

        const options = {
            baseOptions: { modelAssetPath: MODEL_PATH, delegate: currentDelegate },
            runningMode: "VIDEO",
            numHands: 1
        };

        try {
            landmarker = await HandLandmarker.createFromOptions(visionInstance, options);
        } catch (gpuError) {
            console.warn("MediaPipe GPU no disponible, usando CPU:", gpuError);
            currentDelegate = "CPU";
            options.baseOptions.delegate = "CPU";
            landmarker = await HandLandmarker.createFromOptions(visionInstance, options);
        }
        return landmarker;
    }

    async function start() {
        if (disposed) return;
        if (running) return;
        if (startingPromise) return startingPromise;

        startingPromise = (async () => {
            report("loading", "Cargando detección de manos…");
            try {
                if (!stream || !stream.active) {
                    stream = await navigator.mediaDevices.getUserMedia({
                        audio: false,
                        video: { width: { ideal: 640 }, height: { ideal: 480 } }
                    });
                }
                if (video) {
                    video.srcObject = stream;
                    await video.play();
                }

                await ensureLandmarker();

                overlay.resize();
                overlay.clear();
                running = true;
                lastVideoTime = -1;
                lastDetectionTime = -Infinity;
                lastMonotonicTimestamp = Math.round(performance.now());
                hands = [];
                gesture.reset();
                resetZoomClutch();

                report("no-hand", "Sin mano detectada");
            } catch (error) {
                console.error("Error al iniciar controlador de manos:", error);
                stream?.getTracks().forEach((track) => track.stop());
                stream = null;
                if (video) video.srcObject = null;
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
        if (video) {
            video.srcObject = null;
        }

        overlay.clear();
        hands = [];
        gesture.reset();
        resetZoomClutch();
        autoRotateAmount = 0;

        if (controls) {
            controls.autoRotate = false;
            controls.autoRotateSpeed = 0;
            controls.enabled = true;
        }

        report("idle", "Detección de manos detenida");
    }

    function setMode(mode) {
        gesture.setMode(mode);
        resetZoomClutch();
        if (mode === "carousel" && controls) {
            controls.autoRotate = false;
            autoRotateAmount = 0;
        }
    }

    function getMode() {
        return gesture.getMode();
    }

    function update(deltaSeconds) {
        if (disposed || !running) return;

        try {
            const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
            const now = performance.now();
            let didRunDetection = false;

            // Muestreo controlado a ~40 FPS (25 ms) con timestamps estrictamente monótonos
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
                } catch (detectError) {
                    console.warn("Fallo detectForVideo con delegado", currentDelegate, detectError);
                    if (currentDelegate === "GPU" && visionInstance) {
                        isRecoveringDelegate = true;
                        hands = [];
                        (async () => {
                            try {
                                landmarker?.close();
                                currentDelegate = "CPU";
                                landmarker = await HandLandmarker.createFromOptions(visionInstance, {
                                    baseOptions: { modelAssetPath: MODEL_PATH, delegate: "CPU" },
                                    runningMode: "VIDEO",
                                    numHands: 1
                                });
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
                        report("error", detectError?.message || "Falló la detección de manos");
                        stop();
                        return;
                    }
                }

                overlay.resize();
            }

            const state = gesture.update({
                hands,
                deltaSeconds: dt,
                hasFreshFrame: didRunDetection
            });

            // Dibujar overlay con esqueleto, línea de pellizco y etiqueta de estado
            overlay.draw({
                hands,
                mode: state.mode,
                pinchRatio: state.pinchRatio,
                fistRatio: state.fistRatio
            });

            // Emitir eventos de gestos para el carrusel
            if (typeof onGesture === "function" && Array.isArray(state.gestures) && state.gestures.length > 0) {
                for (const g of state.gestures) {
                    onGesture(g);
                }
            }

            // Notificar estado a la UI (evitando parpadeo durante el periodo de gracia de 300 ms)
            const statusMap = {
                "no-hand": ["no-hand", "Sin mano detectada"],
                rotating: ["rotating", "Una mano: mueve para rotar el modelo"],
                panning: ["panning", "Puño cerrado: mueve para desplazar"],
                zooming: ["zooming", "Pellizco: junta dedos para alejar, separa para acercar"],
                carousel: ["carousel", "Modo carrusel: desliza para navegar o pellizca para abrir"]
            };

            if (landmarker && statusState !== "error") {
                if (!(state.mode === "no-hand" && state.inGracePeriod)) {
                    const reportData = statusMap[state.mode] || ["no-hand", "Sin mano detectada"];
                    report(reportData[0], reportData[1]);
                }
            }

            // En modo carrusel no se mueven la cámara ni el modelo
            if (gesture.getMode() === "carousel") {
                if (controls) {
                    controls.autoRotate = false;
                }
                resetZoomClutch();
                return;
            }

            // MODO MODELO: Aplicar transformaciones 3D
            if (camera && controls && controls.target) {
                controls.enabled = true;
                const currentDistance = camera.position.distanceTo(controls.target);

                // 1. Rotación orbital con mano abierta
                if (state.mode === "rotating" && !state.changed && !state.reentryStabilizing) {
                    resetZoomClutch();
                    const factor = 1 - Math.exp(-GESTURE_SETTINGS.ROTATION_SMOOTHING * dt);
                    if (Number.isFinite(factor) && factor > 0 && (state.rotationX !== 0 || state.rotationY !== 0)) {
                        const offset = camera.position.clone().sub(controls.target);
                        if (offset.lengthSq() > 0.0001) {
                            spherical.setFromVector3(offset);
                            const nextTheta = spherical.theta - state.rotationY * factor;
                            const minPolar = Number.isFinite(controls.minPolarAngle) ? controls.minPolarAngle : MIN_POLAR_ANGLE;
                            const maxPolar = Number.isFinite(controls.maxPolarAngle) ? controls.maxPolarAngle : MAX_POLAR_ANGLE;
                            const nextPhi = THREE.MathUtils.clamp(spherical.phi + state.rotationX * factor, minPolar, maxPolar);

                            if (Number.isFinite(nextTheta) && Number.isFinite(nextPhi)) {
                                spherical.theta = nextTheta;
                                spherical.phi = nextPhi;
                                const newPos = controls.target.clone().add(new THREE.Vector3().setFromSpherical(spherical));
                                if (Number.isFinite(newPos.x) && Number.isFinite(newPos.y) && Number.isFinite(newPos.z)) {
                                    camera.position.copy(newPos);
                                    controls.update();
                                }
                            }
                        }
                    }
                }

                // 2. Desplazamiento (Pan) con puño cerrado
                if (state.mode === "panning" && !state.changed && !state.reentryStabilizing) {
                    resetZoomClutch();
                    const factor = 1 - Math.exp(-GESTURE_SETTINGS.PAN_SMOOTHING * dt);
                    if (Number.isFinite(factor) && factor > 0 && (state.panDeltaX !== 0 || state.panDeltaY !== 0)) {
                        const panSpeed = currentDistance * factor;
                        const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
                        const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).normalize();

                        const deltaWorld = new THREE.Vector3()
                            .addScaledVector(camRight, -state.panDeltaX * panSpeed)
                            .addScaledVector(camUp, state.panDeltaY * panSpeed);

                        if (Number.isFinite(deltaWorld.x) && Number.isFinite(deltaWorld.y) && Number.isFinite(deltaWorld.z)) {
                            const oldTarget = controls.target.clone();
                            const newTarget = oldTarget.clone().add(deltaWorld).clamp(modelBounds.minPan, modelBounds.maxPan);
                            const actualDelta = newTarget.clone().sub(oldTarget);

                            camera.position.add(actualDelta);
                            controls.target.copy(newTarget);
                            controls.update();
                        }
                    }
                }

                // 3. Zoom hacia el punto apuntado con embrague acumulativo y ancla fija por pellizco
                if (state.mode === "zooming") {
                    if ((state.changed || !zoomClutch.active) && !state.reentryStabilizing) {
                        const anchorResult = computeZoomAnchor({
                            ndc: state.pinchNdc || { x: 0, y: 0 },
                            camera,
                            target: controls.target,
                            object,
                            raycaster
                        });
                        zoomClutch.active = true;
                        zoomClutch.refDistance = currentDistance;
                        zoomClutch.anchor = anchorResult.point;
                    }

                    if (state.zoomIgnored || state.reentryStabilizing) {
                        zoomClutch.refDistance = currentDistance;
                    } else if (zoomClutch.active && Number.isFinite(state.zoomFactor) && state.zoomFactor > 0) {
                        const nextDistance = computeZoomStepDistance({
                            currentDistance,
                            refDistance: zoomClutch.refDistance,
                            zoomFactor: state.zoomFactor,
                            minDistance: modelBounds.minDistance,
                            maxDistance: modelBounds.maxDistance,
                            dt,
                            zoomSmoothing: GESTURE_SETTINGS.ZOOM_SMOOTHING
                        });

                        if (
                            applyAnchoredZoomStep({
                                camera,
                                target: controls.target,
                                anchor: zoomClutch.anchor,
                                nextDistance,
                                minPan: modelBounds.minPan,
                                maxPan: modelBounds.maxPan
                            })
                        ) {
                            controls.update();
                        }
                    }
                } else {
                    resetZoomClutch();

                    // Si la cámara quedó fuera de rango por otra interacción, regresa con suavidad
                    if (currentDistance < modelBounds.minDistance || currentDistance > modelBounds.maxDistance) {
                        const targetDist = THREE.MathUtils.clamp(currentDistance, modelBounds.minDistance, modelBounds.maxDistance);
                        const returnFactor = 1 - Math.exp(-4 * dt);
                        const returnDist = THREE.MathUtils.lerp(currentDistance, targetDist, returnFactor);
                        const dir = camera.position.clone().sub(controls.target);
                        if (dir.lengthSq() > 0.0001 && Number.isFinite(returnDist)) {
                            dir.normalize();
                            camera.position.copy(controls.target.clone().addScaledVector(dir, returnDist));
                            controls.update();
                        }
                    }
                }

                // 4. Autorrotación tras 5 s sin manos (inhibida durante el periodo de gracia)
                const shouldAutoRotate = Boolean(state.autoRotate) && !state.inGracePeriod;
                autoRotateAmount = smoothValue(
                    autoRotateAmount,
                    shouldAutoRotate ? 1 : 0,
                    GESTURE_SETTINGS.AUTO_ROTATE_RAMP,
                    dt
                );

                if (Number.isFinite(autoRotateAmount)) {
                    controls.autoRotate = autoRotateAmount > 0.001;
                    controls.autoRotateSpeed = GESTURE_SETTINGS.AUTO_ROTATE_SPEED * autoRotateAmount;
                }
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
        setObject(nextObject) {
            object = nextObject;
            resetZoomClutch();
            updateBounds(nextObject);
        },
        isHandDetected() {
            return running && hands.length > 0;
        },
        setMode,
        getMode,
        dispatchGesture: onGesture,
        dispose
    };
}
