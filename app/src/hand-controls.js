import * as THREE from "three";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import { GESTURE_SETTINGS, createGestureState, smoothValue } from "./gesture-state.js";

const BASE = import.meta.env.BASE_URL;
const WASM_PATH = `${BASE}mediapipe/wasm`;
const MODEL_PATH = `${BASE}mediapipe/hand_landmarker.task`;
const DETECTION_INTERVAL_MS = 40;
const MIN_POLAR_ANGLE = 0.08;
const MAX_POLAR_ANGLE = Math.PI * 0.48;

export async function createHandController({ video, camera, controls, onStatus = () => {} }) {
    const gesture = createGestureState();
    const spherical = new THREE.Spherical();
    let landmarker = null;
    let stream = null;
    let lastVideoTime = -1;
    let lastDetectionTime = -Infinity;
    let hands = [];
    let object = null;
    let disposed = false;
    let statusState = null;
    let autoRotateAmount = 0;

    function report(state, message) {
        if (state === statusState) return;
        statusState = state;
        onStatus({ state, message });
    }

    async function start() {
        if (disposed) return;
        report("loading", "Cargando detección de manos…");
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: { width: { ideal: 640 }, height: { ideal: 480 } }
            });
            video.srcObject = stream;
            await video.play();

            const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
            const options = {
                baseOptions: { modelAssetPath: MODEL_PATH, delegate: "GPU" },
                runningMode: "VIDEO",
                numHands: 2
            };
            try {
                landmarker = await HandLandmarker.createFromOptions(vision, options);
            } catch {
                options.baseOptions.delegate = "CPU";
                landmarker = await HandLandmarker.createFromOptions(vision, options);
            }
            report("no-hand", "Muestra una o dos manos");
        } catch (error) {
            stream?.getTracks().forEach(track => track.stop());
            stream = null;
            video.srcObject = null;
            report("error", error?.message || "No se pudo iniciar la cámara o MediaPipe");
        }
    }

    function update(deltaSeconds) {
        if (disposed) return;
        const now = performance.now();
        if (landmarker && video.readyState >= 2 && video.currentTime !== lastVideoTime && now - lastDetectionTime >= DETECTION_INTERVAL_MS) {
            lastVideoTime = video.currentTime;
            lastDetectionTime = now;
            try {
                hands = landmarker.detectForVideo(video, now).landmarks || [];
            } catch (error) {
                hands = [];
                report("error", error?.message || "Falló la detección de manos");
            }
        }

        const state = gesture.update({ hands, deltaSeconds });
        const statusByMode = {
            "no-hand": ["no-hand", "Sin mano detectada"],
            "one-hand": ["one-hand", "Una mano: mueve la palma para rotar"],
            "two-hands": ["two-hands", "Dos manos: separa o junta para zoom"]
        };
        if (landmarker && statusState !== "error") report(...statusByMode[state.mode]);

        const factor = 1 - Math.exp(-GESTURE_SETTINGS.ROTATION_SMOOTHING * Math.max(0, deltaSeconds));
        if (state.mode === "one-hand" && !state.changed) {
            spherical.setFromVector3(camera.position.clone().sub(controls.target));
            spherical.theta -= state.rotationY * factor;
            spherical.phi = THREE.MathUtils.clamp(spherical.phi + state.rotationX * factor, controls.minPolarAngle ?? MIN_POLAR_ANGLE, controls.maxPolarAngle ?? MAX_POLAR_ANGLE);
            camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
            controls.update();
        } else if (state.mode === "two-hands") {
            const distance = camera.position.distanceTo(controls.target);
            const nextDistance = THREE.MathUtils.clamp(distance * state.zoomRatio, controls.minDistance, controls.maxDistance);
            const direction = camera.position.clone().sub(controls.target).normalize();
            const desired = controls.target.clone().addScaledVector(direction, nextDistance);
            camera.position.lerp(desired, 1 - Math.exp(-GESTURE_SETTINGS.ZOOM_SMOOTHING * Math.max(0, deltaSeconds)));
            controls.update();
        }

        autoRotateAmount = smoothValue(autoRotateAmount, state.autoRotate ? 1 : 0, GESTURE_SETTINGS.AUTO_ROTATE_RAMP, deltaSeconds);
        controls.autoRotate = autoRotateAmount > 0.001;
        controls.autoRotateSpeed = GESTURE_SETTINGS.AUTO_ROTATE_SPEED * autoRotateAmount;
    }

    function stop() {
        stream?.getTracks().forEach(track => track.stop());
        stream = null;
        if (video) video.srcObject = null;
        hands = [];
        gesture.reset();
        report("idle", "Detección de manos detenida");
    }

    function dispose() {
        stop();
        disposed = true;
        landmarker?.close();
        landmarker = null;
        controls.autoRotate = false;
    }

    return {
        start,
        stop,
        update,
        setObject(nextObject) { object = nextObject; },
        isHandDetected() { return hands.length > 0; },
        dispose
    };
}
