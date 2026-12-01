/**
 * @file gesture-state.js
 * Máquina de estados de gestos para navegación 3D y control de carrusel con una sola mano.
 * Modos 3D:
 * - Rotación orbital: mano abierta + mover (con filtro One Euro en la palma).
 * - Desplazamiento (pan): puño cerrado + mover.
 * - Zoom: pellizco índice-pulgar hacia el punto apuntado con lógica de embrague/trinquete.
 * - Autorrotación: giro suave tras 5 s de inactividad sin mano (respetando periodo de gracia).
 * Modo Carrusel:
 * - Deslizamiento rápido (swipe) y pellizco breve (pinch-tap).
 * Incluye periodo de gracia de ~300 ms al perder la mano, descarte de frames iniciales
 * al reaparecer, atenuación cerca del borde del cuadro y protección estricta contra NaN.
 */

export const GESTURE_SETTINGS = Object.freeze({
    ROTATION_SENSITIVITY: 7.8,
    ROTATION_DEAD_ZONE: 0.0035,
    ROTATION_SMOOTHING: 18,
    PINCH_ENTER_THRESHOLD: 0.42,
    PINCH_EXIT_THRESHOLD: 0.62,
    FIST_ENTER_THRESHOLD: 0.55,
    FIST_EXIT_THRESHOLD: 0.72,
    PAN_DEAD_ZONE: 0.0035,
    PAN_SMOOTHING: 18,
    PAN_SENSITIVITY: 2.7,
    ZOOM_SENSITIVITY: 3.3,
    ZOOM_DEAD_ZONE: 0.012,
    ZOOM_SMOOTHING: 16,
    PINCH_IGNORING_DELAY: 0.10,
    HAND_LOSS_GRACE_PERIOD: 0.30,
    REENTRY_SKIP_FRAMES: 2,
    MAX_PALM_JUMP: 0.16,
    EDGE_MARGIN: 0.03,
    ONE_EURO_MIN_CUTOFF: 1.6,
    ONE_EURO_BETA: 28,
    ONE_EURO_D_CUTOFF: 1.0,
    PINCH_MIN_CUTOFF: 1.8,
    PINCH_BETA: 22,
    AUTO_ROTATE_DELAY: 5,
    AUTO_ROTATE_SPEED: 0.6,
    AUTO_ROTATE_RAMP: 2.5,
    SWIPE_VELOCITY_THRESHOLD: 1.2,
    SWIPE_MIN_DISPLACEMENT: 0.08,
    SWIPE_COOLDOWN: 0.6,
    PINCH_TAP_MAX_DURATION: 0.5
});

function oneEuroAlpha(dt, cutoff) {
    if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(cutoff) || cutoff <= 0) {
        return 1;
    }
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
}

/**
 * Filtro One Euro adaptativo: elimina temblor a baja velocidad y minimiza latencia al mover rápido.
 * @param {Object} [options]
 * @param {number} [options.minCutoff]
 * @param {number} [options.beta]
 * @param {number} [options.dCutoff]
 */
export function createOneEuroFilter({
    minCutoff = GESTURE_SETTINGS.ONE_EURO_MIN_CUTOFF,
    beta = GESTURE_SETTINGS.ONE_EURO_BETA,
    dCutoff = GESTURE_SETTINGS.ONE_EURO_D_CUTOFF
} = {}) {
    let initialized = false;
    let prevRaw = 0;
    let prevFiltered = 0;
    let prevDeriv = 0;

    function reset(seedValue = null) {
        if (seedValue !== null && Number.isFinite(seedValue)) {
            initialized = true;
            prevRaw = seedValue;
            prevFiltered = seedValue;
            prevDeriv = 0;
        } else {
            initialized = false;
            prevRaw = 0;
            prevFiltered = 0;
            prevDeriv = 0;
        }
    }

    function filter(rawValue, dt) {
        const x = Number.isFinite(rawValue) ? rawValue : prevFiltered;
        if (!initialized || !Number.isFinite(dt) || dt <= 1e-6) {
            initialized = true;
            prevRaw = x;
            prevFiltered = x;
            prevDeriv = 0;
            return x;
        }

        const rawDeriv = (x - prevRaw) / dt;
        const alphaD = oneEuroAlpha(dt, dCutoff);
        const edx = prevDeriv + alphaD * (rawDeriv - prevDeriv);

        const cutoff = minCutoff + beta * Math.abs(edx);
        const alpha = oneEuroAlpha(dt, cutoff);
        const filtered = prevFiltered + alpha * (x - prevFiltered);

        prevRaw = x;
        prevFiltered = Number.isFinite(filtered) ? filtered : x;
        prevDeriv = Number.isFinite(edx) ? edx : 0;
        return prevFiltered;
    }

    return {
        filter,
        reset,
        get value() {
            return prevFiltered;
        }
    };
}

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
 * Calcula el tamaño anatómico de la palma combinando referencias óseas para resistir
 * el escorzo cuando la mano gira al pellizcar.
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
    const baseDist = Math.hypot(mx - wx, my - wy);

    if (landmarks.length < 18) {
        return baseDist;
    }

    const indexMcp = landmarks[5];
    const pinkyMcp = landmarks[17];
    const ix = Number.isFinite(indexMcp?.x) ? indexMcp.x : mx;
    const iy = Number.isFinite(indexMcp?.y) ? indexMcp.y : my;
    const px = Number.isFinite(pinkyMcp?.x) ? pinkyMcp.x : mx;
    const py = Number.isFinite(pinkyMcp?.y) ? pinkyMcp.y : my;

    const wristToIndex = Math.hypot(ix - wx, iy - wy) * 0.96;
    const palmWidth = Math.hypot(px - ix, py - iy) * 1.35;
    return Math.max(baseDist, wristToIndex, palmWidth);
}

/**
 * Calcula el punto medio normalizado [0, 1] entre pulgar (4) e índice (8).
 * @param {Array<{x: number, y: number}>} landmarks
 * @returns {{x: number, y: number}}
 */
export function pinchMidpoint(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 9) {
        return { x: 0.5, y: 0.5 };
    }
    const thumb = landmarks[4];
    const index = landmarks[8];
    const tx = Number.isFinite(thumb?.x) ? thumb.x : 0.5;
    const ty = Number.isFinite(thumb?.y) ? thumb.y : 0.5;
    const ix = Number.isFinite(index?.x) ? index.x : 0.5;
    const iy = Number.isFinite(index?.y) ? index.y : 0.5;
    return {
        x: (tx + ix) * 0.5,
        y: (ty + iy) * 0.5
    };
}

/**
 * Convierte coordenadas de imagen normalizadas [0, 1] a coordenadas NDC [-1, 1] de Three.js,
 * corrigiendo la X cuando el video de la webcam está espejado horizontalmente por CSS.
 * @param {{x: number, y: number}} point
 * @param {Object} [options]
 * @param {boolean} [options.mirrored=true]
 * @returns {{x: number, y: number}}
 */
export function landmarkToNdc(point, { mirrored = true } = {}) {
    const rawX = Number.isFinite(point?.x) ? point.x : 0.5;
    const rawY = Number.isFinite(point?.y) ? point.y : 0.5;
    const screenX = mirrored ? 1 - rawX : rawX;
    const ndcX = Math.max(-1, Math.min(1, screenX * 2 - 1));
    const ndcY = Math.max(-1, Math.min(1, 1 - rawY * 2));
    return { x: ndcX, y: ndcY };
}

/**
 * Calcula un factor de atenuación [0, 1] cuando los landmarks se acercan o salen
 * del borde del cuadro (~[0.03, 0.97]), evitando saltos al salir de cámara.
 * @param {Array<{x: number, y: number}>} landmarks
 * @param {number} [margin]
 * @returns {number}
 */
export function edgeAttenuationFactor(landmarks, margin = GESTURE_SETTINGS.EDGE_MARGIN) {
    if (!Array.isArray(landmarks) || landmarks.length === 0) return 0;
    const safeMargin = Number.isFinite(margin) && margin > 0 ? margin : 0.03;
    let minBorderDist = Infinity;
    let validCount = 0;

    for (const pt of landmarks) {
        if (!Number.isFinite(pt?.x) || !Number.isFinite(pt?.y)) continue;
        validCount++;
        const d = Math.min(pt.x, 1 - pt.x, pt.y, 1 - pt.y);
        if (d < minBorderDist) {
            minBorderDist = d;
        }
    }

    if (validCount === 0 || !Number.isFinite(minBorderDist)) return 0;
    if (minBorderDist >= safeMargin) return 1;
    if (minBorderDist <= -0.01) return 0;

    const t = (minBorderDist + 0.01) / (safeMargin + 0.01);
    return Math.max(0, Math.min(1, t * t));
}

/**
 * Calcula la distancia normalizada entre pulgar (4) e índice (8) dividida por el tamaño de la palma.
 * @param {Array<{x: number, y: number}>} landmarks
 * @param {number} [referencePalmSize]
 * @returns {number}
 */
export function pinchRatio(landmarks, referencePalmSize = null) {
    if (!Array.isArray(landmarks) || landmarks.length < 9) return 1.0;
    const size = Number.isFinite(referencePalmSize) && referencePalmSize >= 0.005
        ? referencePalmSize
        : palmSize(landmarks);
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
 * normalizado por el tamaño de la palma.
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
    let sampleDtAccumulator = 0;
    let isPinching = false;
    let pinchStartTime = 0;
    let initialPinchRatio = 1.0;
    let smoothedPalmSize = 0;
    let swipeCooldownTimer = 0;

    let hadActiveHand = false;
    let wasHandLost = false;
    let handLossElapsed = 0;
    let reentryFramesRemaining = 0;

    const palmFilterX = createOneEuroFilter({
        minCutoff: GESTURE_SETTINGS.ONE_EURO_MIN_CUTOFF,
        beta: GESTURE_SETTINGS.ONE_EURO_BETA,
        dCutoff: GESTURE_SETTINGS.ONE_EURO_D_CUTOFF
    });
    const palmFilterY = createOneEuroFilter({
        minCutoff: GESTURE_SETTINGS.ONE_EURO_MIN_CUTOFF,
        beta: GESTURE_SETTINGS.ONE_EURO_BETA,
        dCutoff: GESTURE_SETTINGS.ONE_EURO_D_CUTOFF
    });
    const pinchFilter = createOneEuroFilter({
        minCutoff: GESTURE_SETTINGS.PINCH_MIN_CUTOFF,
        beta: GESTURE_SETTINGS.PINCH_BETA,
        dCutoff: GESTURE_SETTINGS.ONE_EURO_D_CUTOFF
    });

    // Reinicia todas las referencias de seguimiento para evitar saltos al recuperar la mano
    function clearTrackingReferences() {
        previousPalm = null;
        rotationX = 0;
        rotationY = 0;
        panDeltaX = 0;
        panDeltaY = 0;
        zoomFactor = 1;
        sampleDtAccumulator = 0;
        isPinching = false;
        pinchStartTime = 0;
        initialPinchRatio = 1.0;
        smoothedPalmSize = 0;
        swipeCooldownTimer = 0;
        palmFilterX.reset();
        palmFilterY.reset();
        pinchFilter.reset();
    }

    function reset() {
        stateMode = "no-hand";
        noHandSeconds = 0;
        autoRotateAmount = 0;
        hadActiveHand = false;
        wasHandLost = false;
        handLossElapsed = 0;
        reentryFramesRemaining = 0;
        clearTrackingReferences();
    }

    function setMode(mode) {
        controllerMode = mode === "carousel" ? "carousel" : "model";
        reset();
    }

    function getMode() {
        return controllerMode;
    }

    function computeNextModelState(prevMode, currentPinch, currentFist) {
        if (prevMode === "zooming") {
            if (currentPinch >= GESTURE_SETTINGS.PINCH_EXIT_THRESHOLD) {
                return currentFist <= GESTURE_SETTINGS.FIST_ENTER_THRESHOLD ? "panning" : "rotating";
            }
            return "zooming";
        }
        if (prevMode === "panning") {
            if (currentFist >= GESTURE_SETTINGS.FIST_EXIT_THRESHOLD) {
                return currentPinch <= GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD ? "zooming" : "rotating";
            }
            return "panning";
        }
        if (currentFist <= GESTURE_SETTINGS.FIST_ENTER_THRESHOLD) {
            return "panning";
        }
        if (currentPinch <= GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD) {
            return "zooming";
        }
        return "rotating";
    }

    function update({
        hands = [],
        deltaSeconds = 0,
        currentRotationX = rotationX,
        currentRotationY = rotationY,
        mode: requestedMode = null,
        hasFreshFrame = true
    } = {}) {
        const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
        currentTime += dt;
        sampleDtAccumulator += dt;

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

        // 1. Caso sin mano: limpiar referencias y aplicar periodo de gracia (~300 ms)
        if (!primaryHand) {
            const changed = stateMode !== "no-hand";
            stateMode = "no-hand";
            clearTrackingReferences();

            if (hadActiveHand) {
                wasHandLost = true;
                reentryFramesRemaining = GESTURE_SETTINGS.REENTRY_SKIP_FRAMES;
                handLossElapsed += dt;
            }

            const inGracePeriod = wasHandLost && handLossElapsed <= GESTURE_SETTINGS.HAND_LOSS_GRACE_PERIOD;

            if (controllerMode === "carousel") {
                noHandSeconds = 0;
                autoRotateAmount = 0;
                return {
                    mode: "no-hand",
                    changed,
                    inGracePeriod,
                    reentryStabilizing: false,
                    edgeFactor: 0,
                    rotationX: 0,
                    rotationY: 0,
                    panDeltaX: 0,
                    panDeltaY: 0,
                    zoomFactor: 1,
                    zoomRatio: 1,
                    zoomIgnored: false,
                    pinchRatio: 1.0,
                    fistRatio: 1.0,
                    pinchMidpoint: null,
                    pinchNdc: null,
                    autoRotate: false,
                    autoRotateAmount: 0,
                    gestures
                };
            }

            // La autorrotación de 5 s NO cuenta ni arranca durante el periodo de gracia
            if (inGracePeriod) {
                noHandSeconds = 0;
                autoRotateAmount = smoothValue(autoRotateAmount, 0, GESTURE_SETTINGS.AUTO_ROTATE_RAMP, dt);
                return {
                    mode: "no-hand",
                    changed,
                    inGracePeriod: true,
                    reentryStabilizing: false,
                    edgeFactor: 0,
                    rotationX: 0,
                    rotationY: 0,
                    panDeltaX: 0,
                    panDeltaY: 0,
                    zoomFactor: 1,
                    zoomRatio: 1,
                    zoomIgnored: false,
                    pinchRatio: 1.0,
                    fistRatio: 1.0,
                    pinchMidpoint: null,
                    pinchNdc: null,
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
                inGracePeriod: false,
                reentryStabilizing: false,
                edgeFactor: 0,
                rotationX: 0,
                rotationY: 0,
                panDeltaX: 0,
                panDeltaY: 0,
                zoomFactor: 1,
                zoomRatio: 1,
                zoomIgnored: false,
                pinchRatio: 1.0,
                fistRatio: 1.0,
                pinchMidpoint: null,
                pinchNdc: null,
                autoRotate,
                autoRotateAmount,
                gestures
            };
        }

        // Hay mano activa
        hadActiveHand = true;
        handLossElapsed = 0;
        noHandSeconds = 0;
        autoRotateAmount = smoothValue(autoRotateAmount, 0, GESTURE_SETTINGS.AUTO_ROTATE_RAMP, dt);

        const sampleDt = hasFreshFrame ? Math.max(dt, sampleDtAccumulator) : 0;
        if (hasFreshFrame) {
            sampleDtAccumulator = 0;
        }

        const rawSize = palmSize(primaryHand);
        if (smoothedPalmSize <= 0 || !Number.isFinite(smoothedPalmSize)) {
            smoothedPalmSize = rawSize;
        } else if (hasFreshFrame && rawSize > 0) {
            smoothedPalmSize = smoothValue(smoothedPalmSize, rawSize, 8, sampleDt);
        }

        const currentPinch = pinchRatio(primaryHand, smoothedPalmSize);
        const currentFist = fistRatio(primaryHand);
        const rawPalm = palmCenter(primaryHand);
        const edgeFactor = edgeAttenuationFactor(primaryHand);
        const currentPinchMidpoint = pinchMidpoint(primaryHand);
        const currentPinchNdc = landmarkToNdc(currentPinchMidpoint, { mirrored });

        // Descartar los primeros REENTRY_SKIP_FRAMES frames tras recuperar una mano perdida
        if (wasHandLost && reentryFramesRemaining > 0) {
            if (hasFreshFrame) {
                reentryFramesRemaining -= 1;
                if (reentryFramesRemaining <= 0) {
                    wasHandLost = false;
                }
            }

            const targetMode = controllerMode === "carousel"
                ? "carousel"
                : computeNextModelState(stateMode, currentPinch, currentFist);
            const changed = targetMode !== stateMode;
            stateMode = targetMode;

            palmFilterX.reset(rawPalm.x);
            palmFilterY.reset(rawPalm.y);
            pinchFilter.reset(currentPinch);
            previousPalm = { x: rawPalm.x, y: rawPalm.y };
            rotationX = 0;
            rotationY = 0;
            panDeltaX = 0;
            panDeltaY = 0;
            zoomFactor = 1;

            if (stateMode === "zooming") {
                isPinching = true;
                pinchStartTime = currentTime;
                initialPinchRatio = currentPinch;
            } else {
                isPinching = false;
            }

            return {
                mode: stateMode,
                changed,
                inGracePeriod: false,
                reentryStabilizing: true,
                edgeFactor,
                rotationX: 0,
                rotationY: 0,
                panDeltaX: 0,
                panDeltaY: 0,
                zoomFactor: 1,
                zoomRatio: 1,
                zoomIgnored: stateMode === "zooming",
                pinchRatio: currentPinch,
                fistRatio: currentFist,
                pinchMidpoint: currentPinchMidpoint,
                pinchNdc: currentPinchNdc,
                autoRotate: false,
                autoRotateAmount: 0,
                gestures
            };
        }

        // 2. MODO CARRUSEL
        if (controllerMode === "carousel") {
            const changed = stateMode !== "carousel";
            stateMode = "carousel";

            if (hasFreshFrame) {
                if (
                    previousPalm &&
                    currentPinch > GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD &&
                    currentFist > GESTURE_SETTINGS.FIST_ENTER_THRESHOLD &&
                    swipeCooldownTimer <= 0
                ) {
                    const rawDx = rawPalm.x - previousPalm.x;
                    const screenDx = (mirrored ? -1 : 1) * rawDx * edgeFactor;
                    const vx = sampleDt > 0.0001 ? screenDx / sampleDt : 0;

                    if (
                        Math.abs(vx) >= GESTURE_SETTINGS.SWIPE_VELOCITY_THRESHOLD &&
                        Math.abs(screenDx) >= GESTURE_SETTINGS.SWIPE_MIN_DISPLACEMENT
                    ) {
                        const direction = screenDx > 0 ? "right" : "left";
                        gestures.push({ type: "swipe", direction });
                        swipeCooldownTimer = GESTURE_SETTINGS.SWIPE_COOLDOWN;
                    }
                }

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

                previousPalm = rawPalm;
            }

            return {
                mode: "carousel",
                changed,
                inGracePeriod: false,
                reentryStabilizing: false,
                edgeFactor,
                rotationX: 0,
                rotationY: 0,
                panDeltaX: 0,
                panDeltaY: 0,
                zoomFactor: 1,
                zoomRatio: 1,
                zoomIgnored: false,
                pinchRatio: currentPinch,
                fistRatio: currentFist,
                pinchMidpoint: currentPinchMidpoint,
                pinchNdc: currentPinchNdc,
                autoRotate: false,
                autoRotateAmount: 0,
                gestures
            };
        }

        // 3. MODO MODELO: Máquina de estados con histéresis (Rotating, Panning, Zooming)
        const nextMode = computeNextModelState(stateMode, currentPinch, currentFist);
        const changed = nextMode !== stateMode;
        stateMode = nextMode;

        // Filtro One Euro sobre la palma; si hay un salto espurio mayor al umbral razonable se reengancha sin delta
        let nextPalm = previousPalm || rawPalm;
        let jumpRejected = false;
        if (hasFreshFrame) {
            if (previousPalm && !changed) {
                const rawJump = Math.hypot(rawPalm.x - previousPalm.x, rawPalm.y - previousPalm.y);
                if (rawJump > GESTURE_SETTINGS.MAX_PALM_JUMP) {
                    jumpRejected = true;
                    palmFilterX.reset(rawPalm.x);
                    palmFilterY.reset(rawPalm.y);
                    nextPalm = { x: rawPalm.x, y: rawPalm.y };
                } else {
                    nextPalm = {
                        x: palmFilterX.filter(rawPalm.x, sampleDt),
                        y: palmFilterY.filter(rawPalm.y, sampleDt)
                    };
                }
            } else {
                palmFilterX.reset(rawPalm.x);
                palmFilterY.reset(rawPalm.y);
                nextPalm = { x: rawPalm.x, y: rawPalm.y };
            }
        }

        let zoomIgnored = false;

        if (stateMode === "rotating") {
            zoomFactor = 1;
            panDeltaX = 0;
            panDeltaY = 0;
            isPinching = false;
            pinchFilter.reset();

            let dx = 0;
            let dy = 0;

            if (hasFreshFrame && !changed && !jumpRejected && previousPalm) {
                dx = applyDeadZone(nextPalm.x - previousPalm.x, GESTURE_SETTINGS.ROTATION_DEAD_ZONE);
                dy = applyDeadZone(nextPalm.y - previousPalm.y, GESTURE_SETTINGS.ROTATION_DEAD_ZONE);
            }

            if (hasFreshFrame) {
                previousPalm = nextPalm;
            }

            rotationY = dx === 0 ? 0 : -dx * GESTURE_SETTINGS.ROTATION_SENSITIVITY * edgeFactor;
            rotationX = dy === 0 ? 0 : dy * GESTURE_SETTINGS.ROTATION_SENSITIVITY * edgeFactor;
        } else if (stateMode === "panning") {
            rotationX = 0;
            rotationY = 0;
            zoomFactor = 1;
            isPinching = false;
            pinchFilter.reset();

            let dx = 0;
            let dy = 0;

            if (hasFreshFrame && !changed && !jumpRejected && previousPalm) {
                dx = applyDeadZone(nextPalm.x - previousPalm.x, GESTURE_SETTINGS.PAN_DEAD_ZONE);
                dy = applyDeadZone(nextPalm.y - previousPalm.y, GESTURE_SETTINGS.PAN_DEAD_ZONE);
            }

            if (hasFreshFrame) {
                previousPalm = nextPalm;
            }

            const screenDx = (mirrored ? -1 : 1) * dx;
            const screenDy = dy;

            panDeltaX = screenDx * GESTURE_SETTINGS.PAN_SENSITIVITY * edgeFactor;
            panDeltaY = screenDy * GESTURE_SETTINGS.PAN_SENSITIVITY * edgeFactor;
        } else {
            // Modo zooming: no rotar ni desplazar
            rotationX = 0;
            rotationY = 0;
            panDeltaX = 0;
            panDeltaY = 0;
            previousPalm = null;
            palmFilterX.reset();
            palmFilterY.reset();

            if (changed || !isPinching) {
                isPinching = true;
                pinchStartTime = currentTime;
                pinchFilter.reset(currentPinch);
                initialPinchRatio = currentPinch;
            }

            const filteredPinch = hasFreshFrame
                ? pinchFilter.filter(currentPinch, sampleDt)
                : pinchFilter.value;

            const elapsedPinch = currentTime - pinchStartTime;
            if (elapsedPinch < GESTURE_SETTINGS.PINCH_IGNORING_DELAY) {
                initialPinchRatio = filteredPinch;
                zoomFactor = 1;
                zoomIgnored = true;
            } else {
                const deltaPinch = filteredPinch - initialPinchRatio;
                const deadZone = GESTURE_SETTINGS.ZOOM_DEAD_ZONE;
                let effectiveDelta = 0;
                if (Math.abs(deltaPinch) > deadZone) {
                    effectiveDelta = (deltaPinch - Math.sign(deltaPinch) * deadZone) * edgeFactor;
                }
                // Separar dedos (effectiveDelta > 0) -> factor < 1 (acercar)
                // Juntar dedos (effectiveDelta < 0) -> factor > 1 (alejar)
                zoomFactor = Math.exp(-effectiveDelta * GESTURE_SETTINGS.ZOOM_SENSITIVITY);
            }
        }

        return {
            mode: stateMode,
            changed,
            inGracePeriod: false,
            reentryStabilizing: false,
            edgeFactor,
            rotationX,
            rotationY,
            panDeltaX,
            panDeltaY,
            zoomFactor,
            zoomRatio: zoomFactor,
            zoomIgnored,
            pinchRatio: currentPinch,
            fistRatio: currentFist,
            pinchMidpoint: currentPinchMidpoint,
            pinchNdc: currentPinchNdc,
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
