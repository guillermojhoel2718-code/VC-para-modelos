/**
 * @file gesture-state.js
 * Máquina de estados de gestos para navegación 3D y control de carrusel con una sola mano.
 * Incluye histéresis entre rotación y zoom por pellizco, detección de swipe y pinch-tap,
 * temporizador de autorrotación y protección estricta contra NaN.
 */

export const GESTURE_SETTINGS = Object.freeze({
    ROTATION_SENSITIVITY: 5.2,
    ROTATION_DEAD_ZONE: 0.004,
    ROTATION_SMOOTHING: 12,
    PINCH_ENTER_THRESHOLD: 0.42,
    PINCH_EXIT_THRESHOLD: 0.62,
    ZOOM_SENSITIVITY: 2.4,
    ZOOM_DEAD_ZONE: 0.01,
    ZOOM_SMOOTHING: 10,
    AUTO_ROTATE_DELAY: 5,
    AUTO_ROTATE_SPEED: 0.6,
    AUTO_ROTATE_RAMP: 2.5,
    SWIPE_VELOCITY_THRESHOLD: 1.2,
    SWIPE_MIN_DISPLACEMENT: 0.08,
    SWIPE_COOLDOWN: 0.6,
    PINCH_TAP_MAX_DURATION: 0.5
});

/**
 * Calcula el centro geométrico de la palma ponderando puntos clave.
 * @param {Array<{x: number, y: number}>} landmarks
 * @returns {{x: number, y: number}}
 */
export function palmCenter(landmarks) {
    const indices = [0, 5, 9, 13, 17];
    if (!Array.isArray(landmarks) || landmarks.length === 0) {
        return { x: 0, y: 0 };
    }
    return indices.reduce(
        (center, index) => {
            const pt = landmarks?.[index];
            const px = Number.isFinite(pt?.x) ? pt.x : 0;
            const py = Number.isFinite(pt?.y) ? pt.y : 0;
            return {
                x: center.x + px / indices.length,
                y: center.y + py / indices.length
            };
        },
        { x: 0, y: 0 }
    );
}

/**
 * Calcula el tamaño anatómico de la palma (distancia muñeca 0 a base dedo medio 9).
 * @param {Array<{x: number, y: number}>} landmarks
 * @returns {number}
 */
export function palmSize(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 10) return 0;
    const wrist = landmarks[0];
    const middleMcp = landmarks[9];
    const wx = Number.isFinite(wrist?.x) ? wrist.x : 0;
    const wy = Number.isFinite(wrist?.y) ? wrist.y : 0;
    const mx = Number.isFinite(middleMcp?.x) ? middleMcp.x : 0;
    const my = Number.isFinite(middleMcp?.y) ? middleMcp.y : 0;
    return Math.hypot(mx - wx, my - wy);
}

/**
 * Calcula la distancia normalizada entre pulgar (4) e índice (8) dividida por el tamaño de la palma.
 * @param {Array<{x: number, y: number}>} landmarks
 * @returns {number}
 */
export function pinchRatio(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 9) return 1.0;
    const size = palmSize(landmarks);
    if (!Number.isFinite(size) || size < 0.005) {
        // Mano degenerada o sin escala válida: asumir mano abierta
        return 1.0;
    }
    const thumb = landmarks[4];
    const index = landmarks[8];
    const tx = Number.isFinite(thumb?.x) ? thumb.x : 0;
    const ty = Number.isFinite(thumb?.y) ? thumb.y : 0;
    const ix = Number.isFinite(index?.x) ? index.x : 0;
    const iy = Number.isFinite(index?.y) ? index.y : 0;
    const dist = Math.hypot(ix - tx, iy - ty);
    const ratio = dist / size;
    return Number.isFinite(ratio) ? ratio : 1.0;
}

/**
 * Selecciona la mano principal (si hay varias, escoge la más grande/cercana a la cámara).
 * @param {Array<Array<{x: number, y: number}>>} hands
 * @returns {Array<{x: number, y: number}>|null}
 */
export function selectPrimaryHand(hands) {
    if (!Array.isArray(hands) || hands.length === 0) return null;
    const valid = hands.filter((h) => Array.isArray(h) && h.length >= 21);
    if (valid.length === 0) return null;
    if (valid.length === 1) return valid[0];

    let bestHand = valid[0];
    let bestSize = palmSize(bestHand);
    for (let i = 1; i < valid.length; i++) {
        const size = palmSize(valid[i]);
        if (size > bestSize) {
            bestSize = size;
            bestHand = valid[i];
        }
    }
    return bestHand;
}

/**
 * Suavizado exponencial amortiguado contra saltos temporales.
 */
export function smoothValue(current, target, rate, deltaSeconds) {
    const c = Number.isFinite(current) ? current : 0;
    const t = Number.isFinite(target) ? target : 0;
    const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
    const factor = 1 - Math.exp(-Math.max(0, rate) * dt);
    return c + (t - c) * factor;
}

/**
 * Aplica zona muerta a una magnitud.
 */
export function applyDeadZone(value, deadZone = GESTURE_SETTINGS.ROTATION_DEAD_ZONE) {
    if (!Number.isFinite(value)) return 0;
    return Math.abs(value) <= deadZone ? 0 : value;
}

/**
 * Crea una instancia de la máquina de estados de gestos.
 * @param {Object} [options]
 * @param {boolean} [options.mirrored=true] - Reflejo horizontal según webcam espejo
 * @param {"model"|"carousel"} [options.initialMode="model"]
 */
export function createGestureState({ mirrored = true, initialMode = "model" } = {}) {
    let controllerMode = initialMode === "carousel" ? "carousel" : "model";
    let stateMode = "no-hand";

    let noHandSeconds = GESTURE_SETTINGS.AUTO_ROTATE_DELAY;
    let autoRotateAmount = 1;

    let previousPalm = null;
    let previousPinchRatio = null;
    let rotationX = 0;
    let rotationY = 0;
    let zoomRatio = 1;

    let currentTime = 0;
    let isPinching = false;
    let pinchStartTime = 0;
    let swipeCooldownTimer = 0;

    function reset() {
        stateMode = "no-hand";
        noHandSeconds = 0;
        autoRotateAmount = 0;
        previousPalm = null;
        previousPinchRatio = null;
        rotationX = 0;
        rotationY = 0;
        zoomRatio = 1;
        isPinching = false;
        pinchStartTime = 0;
        swipeCooldownTimer = 0;
    }

    function setMode(mode) {
        controllerMode = mode === "carousel" ? "carousel" : "model";
        reset();
    }

    function getMode() {
        return controllerMode;
    }

    function update({
        hands = [],
        deltaSeconds = 0,
        currentRotationX = rotationX,
        currentRotationY = rotationY,
        mode: requestedMode = null
    } = {}) {
        const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
        currentTime += dt;

        if (requestedMode === "carousel" || requestedMode === "model") {
            controllerMode = requestedMode;
        }

        if (swipeCooldownTimer > 0) {
            swipeCooldownTimer = Math.max(0, swipeCooldownTimer - dt);
        }

        rotationX = Number.isFinite(currentRotationX) ? currentRotationX : 0;
        rotationY = Number.isFinite(currentRotationY) ? currentRotationY : 0;

        const primaryHand = selectPrimaryHand(hands);
        const gestures = [];

        // 1. Caso sin mano
        if (!primaryHand) {
            const changed = stateMode !== "no-hand";
            stateMode = "no-hand";
            previousPalm = null;
            previousPinchRatio = null;
            isPinching = false;
            zoomRatio = 1;

            if (controllerMode === "carousel") {
                noHandSeconds = 0;
                autoRotateAmount = 0;
                return {
                    mode: "no-hand",
                    changed,
                    rotationX: 0,
                    rotationY: 0,
                    zoomRatio: 1,
                    pinchRatio: 1.0,
                    autoRotate: false,
                    autoRotateAmount: 0,
                    gestures
                };
            }

            noHandSeconds += dt;
            const autoRotate = noHandSeconds >= GESTURE_SETTINGS.AUTO_ROTATE_DELAY;
            autoRotateAmount = smoothValue(
                autoRotateAmount,
                autoRotate ? 1 : 0,
                GESTURE_SETTINGS.AUTO_ROTATE_RAMP,
                dt
            );

            return {
                mode: "no-hand",
                changed,
                rotationX: 0,
                rotationY: 0,
                zoomRatio: 1,
                pinchRatio: 1.0,
                autoRotate,
                autoRotateAmount,
                gestures
            };
        }

        // Hay mano activa
        noHandSeconds = 0;
        autoRotateAmount = smoothValue(autoRotateAmount, 0, GESTURE_SETTINGS.AUTO_ROTATE_RAMP, dt);

        const currentPinch = pinchRatio(primaryHand);
        const nextPalm = palmCenter(primaryHand);

        // 2. MODO CARRUSEL
        if (controllerMode === "carousel") {
            const changed = stateMode !== "carousel";
            stateMode = "carousel";

            // A. Detección de Swipe (mano abierta con velocidad horizontal)
            if (previousPalm && currentPinch > GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD && swipeCooldownTimer <= 0) {
                const rawDx = nextPalm.x - previousPalm.x;
                const screenDx = (mirrored ? -1 : 1) * rawDx;
                const vx = dt > 0.0001 ? screenDx / dt : 0;

                if (
                    Math.abs(vx) >= GESTURE_SETTINGS.SWIPE_VELOCITY_THRESHOLD &&
                    Math.abs(screenDx) >= GESTURE_SETTINGS.SWIPE_MIN_DISPLACEMENT
                ) {
                    const direction = screenDx > 0 ? "right" : "left";
                    gestures.push({ type: "swipe", direction });
                    swipeCooldownTimer = GESTURE_SETTINGS.SWIPE_COOLDOWN;
                }
            }

            // B. Detección de Pinch-Tap (pellizco corto <= 500 ms)
            if (currentPinch <= GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD) {
                if (!isPinching) {
                    isPinching = true;
                    pinchStartTime = currentTime;
                }
            } else if (isPinching && currentPinch >= GESTURE_SETTINGS.PINCH_EXIT_THRESHOLD) {
                const duration = currentTime - pinchStartTime;
                isPinching = false;
                if (duration <= GESTURE_SETTINGS.PINCH_TAP_MAX_DURATION) {
                    gestures.push({ type: "pinch-tap" });
                }
            }

            previousPalm = nextPalm;

            return {
                mode: "carousel",
                changed,
                rotationX: 0,
                rotationY: 0,
                zoomRatio: 1,
                pinchRatio: currentPinch,
                autoRotate: false,
                autoRotateAmount: 0,
                gestures
            };
        }

        // 3. MODO MODELO (Rotación con mano abierta / Zoom con pellizco)
        let nextMode = stateMode;
        if (stateMode === "zooming") {
            // Histéresis: solo sale de zoom si supera el umbral de salida
            if (currentPinch >= GESTURE_SETTINGS.PINCH_EXIT_THRESHOLD) {
                nextMode = "rotating";
                previousPalm = null;
                previousPinchRatio = null;
            }
        } else {
            // Solo entra a zoom si la distancia es menor o igual al umbral de entrada
            if (currentPinch <= GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD) {
                nextMode = "zooming";
                previousPinchRatio = currentPinch;
                previousPalm = null;
            } else {
                nextMode = "rotating";
            }
        }

        const changed = nextMode !== stateMode;
        stateMode = nextMode;

        if (stateMode === "rotating") {
            zoomRatio = 1;
            let dx = 0;
            let dy = 0;

            if (!changed && previousPalm) {
                dx = applyDeadZone(nextPalm.x - previousPalm.x, GESTURE_SETTINGS.ROTATION_DEAD_ZONE);
                dy = applyDeadZone(nextPalm.y - previousPalm.y, GESTURE_SETTINGS.ROTATION_DEAD_ZONE);
            }

            previousPalm = nextPalm;
            previousPinchRatio = null;

            rotationY = dx === 0 ? 0 : -dx * GESTURE_SETTINGS.ROTATION_SENSITIVITY;
            rotationX = dy === 0 ? 0 : dy * GESTURE_SETTINGS.ROTATION_SENSITIVITY;
        } else {
            // Modo zooming: no rotar el modelo
            rotationX = 0;
            rotationY = 0;
            previousPalm = null;

            if (Number.isFinite(previousPinchRatio)) {
                const deltaRatio = currentPinch - previousPinchRatio;
                if (Math.abs(deltaRatio) >= GESTURE_SETTINGS.ZOOM_DEAD_ZONE) {
                    // Juntar dedos (deltaRatio < 0) => zoomRatio > 1 => cámara se aleja (modelo más pequeño)
                    // Separar dedos (deltaRatio > 0) => zoomRatio < 1 => cámara se acerca (modelo más grande)
                    const rawRatio = 1 - deltaRatio * GESTURE_SETTINGS.ZOOM_SENSITIVITY;
                    zoomRatio = Math.max(0.5, Math.min(2.0, rawRatio));
                    previousPinchRatio = currentPinch;
                } else {
                    zoomRatio = 1;
                }
            } else {
                zoomRatio = 1;
                previousPinchRatio = currentPinch;
            }
        }

        return {
            mode: stateMode,
            changed,
            rotationX,
            rotationY,
            zoomRatio,
            pinchRatio: currentPinch,
            autoRotate: false,
            autoRotateAmount: 0,
            gestures
        };
    }

    return {
        update,
        setMode,
        getMode,
        reset,
        get mode() {
            return stateMode;
        }
    };
}
