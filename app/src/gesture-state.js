/**
 * @file gesture-state.js
 * Máquina de estados de gestos para navegación 3D y control de carrusel con una sola mano.
 * Modos 3D:
 * - Rotación orbital: mano abierta + mover.
 * - Desplazamiento (pan): puño cerrado + mover.
 * - Zoom: pellizco índice-pulgar con lógica de embrague/trinquete y escala exponencial.
 * - Autorrotación: giro suave tras 5 s de inactividad sin mano.
 * Modo Carrusel:
 * - Deslizamiento rápido (swipe) y pellizco breve (pinch-tap).
 * Histéresis robusta entre modos y protección estricta contra NaN.
 */

export const GESTURE_SETTINGS = Object.freeze({
    ROTATION_SENSITIVITY: 5.2,
    ROTATION_DEAD_ZONE: 0.004,
    ROTATION_SMOOTHING: 12,
    PINCH_ENTER_THRESHOLD: 0.42,
    PINCH_EXIT_THRESHOLD: 0.62,
    FIST_ENTER_THRESHOLD: 0.55,
    FIST_EXIT_THRESHOLD: 0.72,
    PAN_DEAD_ZONE: 0.004,
    PAN_SMOOTHING: 12,
    PAN_SENSITIVITY: 1.8,
    ZOOM_SENSITIVITY: 2.2,
    ZOOM_DEAD_ZONE: 0.015,
    ZOOM_SMOOTHING: 10,
    PINCH_IGNORING_DELAY: 0.12,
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
 * Calcula la relación de cierre del puño midiendo la distancia de las puntas
 * de los dedos índice (8), medio (12), anular (16) y meñique (20) a la palma,
 * normalizado por el tamaño de la palma (muñeca 0 a MCP medio 9).
 * @param {Array<{x: number, y: number}>} landmarks
 * @returns {number}
 */
export function fistRatio(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 21) return 1.0;
    const size = palmSize(landmarks);
    if (!Number.isFinite(size) || size < 0.005) {
        return 1.0;
    }
    const center = palmCenter(landmarks);
    const tips = [8, 12, 16, 20];
    let maxDist = 0;
    let sumDist = 0;
    for (const idx of tips) {
        const pt = landmarks[idx];
        const px = Number.isFinite(pt?.x) ? pt.x : center.x;
        const py = Number.isFinite(pt?.y) ? pt.y : center.y;
        const d = Math.hypot(px - center.x, py - center.y);
        if (d > maxDist) maxDist = d;
        sumDist += d;
    }
    const maxRatio = maxDist / size;
    const avgRatio = (sumDist / tips.length) / size;
    const ratio = 0.6 * maxRatio + 0.4 * avgRatio;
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
    let rotationX = 0;
    let rotationY = 0;
    let panDeltaX = 0;
    let panDeltaY = 0;
    let zoomFactor = 1;

    let currentTime = 0;
    let isPinching = false;
    let pinchStartTime = 0;
    let initialPinchRatio = 1.0;
    let swipeCooldownTimer = 0;

    function reset() {
        stateMode = "no-hand";
        noHandSeconds = 0;
        autoRotateAmount = 0;
        previousPalm = null;
        rotationX = 0;
        rotationY = 0;
        panDeltaX = 0;
        panDeltaY = 0;
        zoomFactor = 1;
        isPinching = false;
        pinchStartTime = 0;
        initialPinchRatio = 1.0;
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
            isPinching = false;
            zoomFactor = 1;
            panDeltaX = 0;
            panDeltaY = 0;

            if (controllerMode === "carousel") {
                noHandSeconds = 0;
                autoRotateAmount = 0;
                return {
                    mode: "no-hand",
                    changed,
                    rotationX: 0,
                    rotationY: 0,
                    panDeltaX: 0,
                    panDeltaY: 0,
                    zoomFactor: 1,
                    zoomRatio: 1,
                    zoomIgnored: false,
                    pinchRatio: 1.0,
                    fistRatio: 1.0,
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
                panDeltaX: 0,
                panDeltaY: 0,
                zoomFactor: 1,
                zoomRatio: 1,
                zoomIgnored: false,
                pinchRatio: 1.0,
                fistRatio: 1.0,
                autoRotate,
                autoRotateAmount,
                gestures
            };
        }

        // Hay mano activa
        noHandSeconds = 0;
        autoRotateAmount = smoothValue(autoRotateAmount, 0, GESTURE_SETTINGS.AUTO_ROTATE_RAMP, dt);

        const currentPinch = pinchRatio(primaryHand);
        const currentFist = fistRatio(primaryHand);
        const nextPalm = palmCenter(primaryHand);

        // 2. MODO CARRUSEL
        if (controllerMode === "carousel") {
            const changed = stateMode !== "carousel";
            stateMode = "carousel";

            // A. Detección de Swipe (mano abierta con velocidad horizontal)
            if (previousPalm && currentPinch > GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD && currentFist > GESTURE_SETTINGS.FIST_ENTER_THRESHOLD && swipeCooldownTimer <= 0) {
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
                panDeltaX: 0,
                panDeltaY: 0,
                zoomFactor: 1,
                zoomRatio: 1,
                zoomIgnored: false,
                pinchRatio: currentPinch,
                fistRatio: currentFist,
                autoRotate: false,
                autoRotateAmount: 0,
                gestures
            };
        }

        // 3. MODO MODELO: Máquina de estados con histéresis (Rotating, Panning, Zooming)
        let nextMode = stateMode;

        if (stateMode === "zooming") {
            // Histéresis de zoom: solo sale de zoom si supera el umbral de salida
            if (currentPinch >= GESTURE_SETTINGS.PINCH_EXIT_THRESHOLD) {
                if (currentFist <= GESTURE_SETTINGS.FIST_ENTER_THRESHOLD) {
                    nextMode = "panning";
                } else {
                    nextMode = "rotating";
                }
            }
        } else if (stateMode === "panning") {
            // Histéresis de puño: solo sale de pan si supera el umbral de salida
            if (currentFist >= GESTURE_SETTINGS.FIST_EXIT_THRESHOLD) {
                if (currentPinch <= GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD) {
                    nextMode = "zooming";
                } else {
                    nextMode = "rotating";
                }
            }
        } else {
            // Estado rotating / inicial
            if (currentFist <= GESTURE_SETTINGS.FIST_ENTER_THRESHOLD) {
                nextMode = "panning";
            } else if (currentPinch <= GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD) {
                nextMode = "zooming";
            } else {
                nextMode = "rotating";
            }
        }

        const changed = nextMode !== stateMode;
        stateMode = nextMode;

        let zoomIgnored = false;

        if (stateMode === "rotating") {
            zoomFactor = 1;
            panDeltaX = 0;
            panDeltaY = 0;
            isPinching = false;

            let dx = 0;
            let dy = 0;

            if (!changed && previousPalm) {
                dx = applyDeadZone(nextPalm.x - previousPalm.x, GESTURE_SETTINGS.ROTATION_DEAD_ZONE);
                dy = applyDeadZone(nextPalm.y - previousPalm.y, GESTURE_SETTINGS.ROTATION_DEAD_ZONE);
            }

            previousPalm = nextPalm;

            rotationY = dx === 0 ? 0 : -dx * GESTURE_SETTINGS.ROTATION_SENSITIVITY;
            rotationX = dy === 0 ? 0 : dy * GESTURE_SETTINGS.ROTATION_SENSITIVITY;
        } else if (stateMode === "panning") {
            rotationX = 0;
            rotationY = 0;
            zoomFactor = 1;
            isPinching = false;

            let dx = 0;
            let dy = 0;

            if (!changed && previousPalm) {
                dx = applyDeadZone(nextPalm.x - previousPalm.x, GESTURE_SETTINGS.PAN_DEAD_ZONE);
                dy = applyDeadZone(nextPalm.y - previousPalm.y, GESTURE_SETTINGS.PAN_DEAD_ZONE);
            }

            previousPalm = nextPalm;

            // Reflejo horizontal según webcam espejo
            const screenDx = (mirrored ? -1 : 1) * dx;
            const screenDy = dy;

            panDeltaX = screenDx * GESTURE_SETTINGS.PAN_SENSITIVITY;
            panDeltaY = screenDy * GESTURE_SETTINGS.PAN_SENSITIVITY;
        } else {
            // Modo zooming: no rotar ni desplazar
            rotationX = 0;
            rotationY = 0;
            panDeltaX = 0;
            panDeltaY = 0;
            previousPalm = null;

            if (changed || !isPinching) {
                isPinching = true;
                pinchStartTime = currentTime;
                initialPinchRatio = currentPinch;
            }

            const elapsedPinch = currentTime - pinchStartTime;
            if (elapsedPinch < GESTURE_SETTINGS.PINCH_IGNORING_DELAY) {
                // Durante los primeros ~120 ms se ignora el cambio para evitar saltos y se sincroniza la referencia
                initialPinchRatio = currentPinch;
                zoomFactor = 1;
                zoomIgnored = true;
            } else {
                const deltaPinch = currentPinch - initialPinchRatio;
                const deadZone = GESTURE_SETTINGS.ZOOM_DEAD_ZONE;
                let effectiveDelta = 0;
                if (Math.abs(deltaPinch) > deadZone) {
                    effectiveDelta = deltaPinch - Math.sign(deltaPinch) * deadZone;
                }
                // Separar dedos (effectiveDelta > 0) -> factor < 1 (acercar)
                // Juntar dedos (effectiveDelta < 0) -> factor > 1 (alejar)
                zoomFactor = Math.exp(-effectiveDelta * GESTURE_SETTINGS.ZOOM_SENSITIVITY);
            }
        }

        return {
            mode: stateMode,
            changed,
            rotationX,
            rotationY,
            panDeltaX,
            panDeltaY,
            zoomFactor,
            zoomRatio: zoomFactor,
            zoomIgnored,
            pinchRatio: currentPinch,
            fistRatio: currentFist,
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
