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
    overlayCanvas = null
}) {
    const gesture = createGestureState();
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
            numHands: 2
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

                // 2. Inicializar o reutilizar HandLandmarker (se crea una sola vez)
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

                report("no-hand", "Muestra una o dos manos");
            } catch (error) {
                console.error("Error al iniciar controlador de manos:", error);
                // Limpieza ante fallo
                stream?.getTracks().forEach((track) => track.stop());
                stream = null;
                if (video) video.srcObject = null;
                running = false;
                overlay.clear();
                report("error", error?.message || "No se pudo iniciar la cámara o MediaPipe");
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
                // Timestamp estrictamente creciente para MediaPipe VIDEO mode
                lastMonotonicTimestamp = Math.max(lastMonotonicTimestamp + 1, Math.round(now));

                try {
                    const result = landmarker.detectForVideo(video, lastMonotonicTimestamp);
                    hands = result?.landmarks || [];
                } catch (detectError) {
                    console.warn("Fallo detectForVideo con delegado", currentDelegate, detectError);
                    if (currentDelegate === "GPU" && visionInstance) {
                        // Cambiar a CPU de fondo sin bloquear el render loop
                        isRecoveringDelegate = true;
                        hands = [];
                        (async () => {
                            try {
                                landmarker?.close();
                                currentDelegate = "CPU";
                                landmarker = await HandLandmarker.createFromOptions(visionInstance, {
                                    baseOptions: { modelAssetPath: MODEL_PATH, delegate: "CPU" },
                                    runningMode: "VIDEO",
                                    numHands: 2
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

            // Dibujar overlay con esqueletos y etiqueta activa ("Rotar", "Zoom")
            overlay.draw({ hands, mode: state.mode });

            const statusByMode = {
                "no-hand": ["no-hand", "Sin mano detectada"],
                "one-hand": ["one-hand", "Una mano: mueve la palma para rotar"],
                "two-hands": ["two-hands", "Dos manos: separa o junta para zoom"]
            };
            if (landmarker && statusState !== "error") {
                report(...(statusByMode[state.mode] || ["no-hand", "Sin mano detectada"]));
            }

            // Aplicar transformaciones a la cámara garantizando ausencia de NaN y protección de mouse
            if (camera && controls && controls.target) {
                // Asegurar que OrbitControls siempre conserve el control del mouse
                controls.enabled = true;

                const factor = 1 - Math.exp(-GESTURE_SETTINGS.ROTATION_SMOOTHING * dt);

                if (state.mode === "one-hand" && !state.changed && Number.isFinite(factor)) {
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
                } else if (state.mode === "two-hands" && Number.isFinite(state.zoomRatio) && state.zoomRatio > 0) {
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
        dispose
    };
}
