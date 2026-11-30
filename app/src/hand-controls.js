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
 *     - dispose(): void - Libera recursos, detiene el stream y cierra MediaPipe
 *
 * ESTADOS DE onStatus:
 * - "idle": Controlador detenido ("Detección de manos detenida")
 * - "loading": Inicializando cámara y modelo WASM ("Cargando detección de manos…")
 * - "no-hand": Cámara activa pero no se detecta ninguna mano ("Sin mano detectada")
 * - "rotating": Mano abierta detectada en modo modelo ("Una mano: mueve para rotar el modelo")
 * - "zooming": Pellizco detectado en modo modelo ("Pellizco: junta dedos para alejar, separa para acercar")
 * - "carousel": Mano activa en modo carrusel ("Modo carrusel: desliza para navegar o pellizca para abrir")
 * - "error": Error en getUserMedia o inferencia ("Error en el controlador de gestos")
 *
 * EVENTOS DE onGesture:
 * - { type: "swipe", direction: "left" | "right" }: Deslizamiento horizontal rápido de mano abierta en modo carrusel
 * - { type: "pinch-tap" }: Pellizco breve (<= 500 ms) en modo carrusel para abrir/seleccionar
 */

import * as THREE from "three";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import { GESTURE_SETTINGS, createGestureState, smoothValue } from "./gesture-state.js";
import { createHandOverlay } from "./hand-overlay.js";

const BASE = import.meta.env.BASE_URL;
const WASM_PATH = `${BASE}mediapipe/wasm`;
const MODEL_PATH = `${BASE}mediapipe/hand_landmarker.task`;
const DETECTION_INTERVAL_MS = 40;
const MIN_POLAR_ANGLE = 0.08;
const MAX_POLAR_ANGLE = Math.PI * 0.48;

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
                // 1. Obtener stream de webcam si no está activo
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

                // 2. Inicializar o reutilizar HandLandmarker con numHands: 1
                await ensureLandmarker();

                // 3. Ajustar tamaño de overlay y activar estado de ejecución
                overlay.resize();
                overlay.clear();
                running = true;
                lastVideoTime = -1;
                lastDetectionTime = -Infinity;
                lastMonotonicTimestamp = Math.round(performance.now());
                hands = [];
                gesture.reset();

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

            // Muestreo controlado a ~25 FPS
            if (
                landmarker &&
                !isRecoveringDelegate &&
                video &&
                video.readyState >= 2 &&
                video.currentTime !== lastVideoTime &&
                now - lastDetectionTime >= DETECTION_INTERVAL_MS
            ) {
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

            const state = gesture.update({ hands, deltaSeconds: dt });

            // Dibujar overlay con esqueleto, línea de pellizco y badge del gesto activo
            overlay.draw({ hands, mode: state.mode, pinchRatio: state.pinchRatio });

            // Emitir eventos de gestos para el carrusel
            if (typeof onGesture === "function" && Array.isArray(state.gestures) && state.gestures.length > 0) {
                for (const g of state.gestures) {
                    onGesture(g);
                }
            }

            // Notificar estado a la UI
            const statusMap = {
                "no-hand": ["no-hand", "Sin mano detectada"],
                rotating: ["rotating", "Una mano: mueve para rotar el modelo"],
                zooming: ["zooming", "Pellizco: junta dedos para alejar, separa para acercar"],
                carousel: ["carousel", "Modo carrusel: desliza para navegar o pellizca para abrir"]
            };

            if (landmarker && statusState !== "error") {
                const reportData = statusMap[state.mode] || ["no-hand", "Sin mano detectada"];
                report(reportData[0], reportData[1]);
            }

            // En modo carrusel no se mueven ni la cámara ni el modelo
            if (gesture.getMode() === "carousel") {
                if (controls) {
                    controls.autoRotate = false;
                }
                return;
            }

            // MODO MODELO: Aplicar transformaciones 3D
            if (camera && controls && controls.target) {
                controls.enabled = true;

                // 1. Rotación orbital con mano abierta
                if (state.mode === "rotating" && !state.changed) {
                    const factor = 1 - Math.exp(-GESTURE_SETTINGS.ROTATION_SMOOTHING * dt);
                    if (Number.isFinite(factor) && factor > 0) {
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

                // 2. Zoom con pellizco índice-pulgar
                if (state.mode === "zooming" && Number.isFinite(state.zoomRatio) && state.zoomRatio > 0 && state.zoomRatio !== 1) {
                    const distance = camera.position.distanceTo(controls.target);
                    const minDist = Number.isFinite(controls.minDistance) ? controls.minDistance : 2;
                    const maxDist = Number.isFinite(controls.maxDistance) ? controls.maxDistance : 400;
                    const nextDistance = THREE.MathUtils.clamp(distance * state.zoomRatio, minDist, maxDist);
                    const dir = camera.position.clone().sub(controls.target);

                    if (dir.lengthSq() > 0.0001 && Number.isFinite(nextDistance)) {
                        dir.normalize();
                        const desired = controls.target.clone().addScaledVector(dir, nextDistance);
                        const zoomFactor = 1 - Math.exp(-GESTURE_SETTINGS.ZOOM_SMOOTHING * dt);
                        if (
                            Number.isFinite(desired.x) &&
                            Number.isFinite(desired.y) &&
                            Number.isFinite(desired.z) &&
                            Number.isFinite(zoomFactor)
                        ) {
                            camera.position.lerp(desired, zoomFactor);
                            controls.update();
                        }
                    }
                }

                // 3. Autorrotación tras 5 s sin manos
                autoRotateAmount = smoothValue(
                    autoRotateAmount,
                    state.autoRotate ? 1 : 0,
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
