/**
 * @file gesture-state.js
 * Máquina de estados de gestos para navegación 3D (1 y 2 manos) y control de carrusel (1 mano).
 *
 * Modos 3D ("model"):
 * - 1 mano + mover -> Rotación orbital ("rotating") con filtro One Euro, gracia de 300 ms,
 *   descarte de 2 frames al reaparecer y atenuación progresiva cerca de los bordes.
 * - 2 manos separándose / juntándose -> Zoom ("zooming") normalizado por tamaño de mano,
 *   dirigido hacia el punto medio entre ambas manos (separar = acercar, juntar = alejar).
 * - 2 manos moviéndose juntas -> Desplazamiento ("panning") siguiendo el punto medio.
 * - Separación estricta zoom vs. pan mediante bloqueo por gesto dominante al iniciar el
 *   movimiento a dos manos + histéresis fuerte para evitar mezclar zoom y desplazamiento.
 * - Confirmación de segunda mano (~3 frames consecutivos) para descartar falsos positivos,
 *   y reinicio limpio de referencias en transiciones 1 <-> 2 manos sin saltos.
 * - Autorrotación tras 5 s sin manos detectadas (respetando el periodo de gracia de 300 ms).
 *
 * Modo Carrusel ("carousel"):
 * - 1 mano principal: deslizamiento horizontal rápido (swipe left/right) y pellizco breve (pinch-tap).
 */

export const GESTURE_SETTINGS = Object.freeze({
    ROTATION_SENSITIVITY: 7.8,
    ROTATION_DEAD_ZONE: 0.0035,
    ROTATION_SMOOTHING: 18,
    PAN_DEAD_ZONE: 0.0035,
    PAN_SMOOTHING: 18,
    PAN_SENSITIVITY: 2.7,
    ZOOM_SENSITIVITY: 1.05,
    ZOOM_DEAD_ZONE: 0.035,
    ZOOM_SMOOTHING: 16,
    TWO_HAND_CONFIRM_FRAMES: 3,
    TWO_HAND_LOCK_THRESHOLD: 0.010,
    TWO_HAND_PAIR_SCALE: 0.75,
    TWO_HAND_SWITCH_HYSTERESIS: 2.6,
    TWO_HAND_SWITCH_MIN_STEP: 0.012,
    TWO_HAND_SWITCH_FRAMES: 3,
    HAND_LOSS_GRACE_PERIOD: 0.30,
    REENTRY_SKIP_FRAMES: 2,
    MAX_PALM_JUMP: 0.16,
    EDGE_MARGIN: 0.03,
    ONE_EURO_MIN_CUTOFF: 1.6,
    ONE_EURO_BETA: 28,
    ONE_EURO_D_CUTOFF: 1.0,
    PAIR_DIST_MIN_CUTOFF: 1.8,
    PAIR_DIST_BETA: 20,
    PINCH_ENTER_THRESHOLD: 0.42,
    PINCH_EXIT_THRESHOLD: 0.62,
    FIST_ENTER_THRESHOLD: 0.55,
    FIST_EXIT_THRESHOLD: 0.72,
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
 * Calcula el centro geométrico de la palma ponderando puntos clave (0, 5, 9, 13, 17).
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
 * Calcula el tamaño anatómico de la palma combinando referencias óseas para resistir escorzo.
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
 * Calcula el punto medio normalizado [0, 1] entre los centros de palma de dos manos.
 */
export function twoHandsMidpoint(handA, handB) {
    const c1 = palmCenter(handA);
    const c2 = palmCenter(handB);
    return {
        x: (c1.x + c2.x) * 0.5,
        y: (c1.y + c2.y) * 0.5
    };
}

/**
 * Calcula la distancia entre centros de palma de dos manos normalizada por el tamaño medio de mano.
 */
export function twoHandsNormalizedDistance(handA, handB, referencePalmSize = null) {
    if (!Array.isArray(handA) || !Array.isArray(handB)) return 1.0;
    const c1 = palmCenter(handA);
    const c2 = palmCenter(handB);
    const rawDist = Math.hypot(c1.x - c2.x, c1.y - c2.y);

    const avgSize = Number.isFinite(referencePalmSize) && referencePalmSize >= 0.01
        ? referencePalmSize
        : (palmSize(handA) + palmSize(handB)) * 0.5;

    const safeSize = Number.isFinite(avgSize) && avgSize >= 0.01 ? avgSize : 0.12;
    const ratio = rawDist / safeSize;
    return Number.isFinite(ratio) ? ratio : 1.0;
}

/**
 * Punto medio entre pulgar (4) e índice (8) (conservado para modo carrusel y compatibilidad).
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
 * Distancia normalizada entre pulgar (4) e índice (8) dividida por el tamaño de palma (usada en carrusel).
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
 * Relación de cierre de dedos respecto a la palma (conservada como utilidad pura).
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

function isValidHand(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 21) return false;
    const wrist = landmarks[0];
    const middle = landmarks[9];
    return (
        Number.isFinite(wrist?.x) &&
        Number.isFinite(wrist?.y) &&
        Number.isFinite(middle?.x) &&
        Number.isFinite(middle?.y)
    );
}

/**
 * Filtra manos válidas (>=21 landmarks finitos) y retorna hasta 2 ordenadas por tamaño.
 */
export function selectValidHands(hands) {
    if (!Array.isArray(hands) || hands.length === 0) return [];
    const valid = hands.filter(isValidHand);
    if (valid.length <= 2) return valid;
    return [...valid]
        .sort((a, b) => palmSize(b) - palmSize(a))
        .slice(0, 2);
}

/**
 * Selecciona la mano principal (la más grande/cercana a cámara), usada en modo carrusel.
 */
export function selectPrimaryHand(hands) {
    const valid = selectValidHands(hands);
    if (valid.length === 0) return null;
    if (valid.length === 1) return valid[0];
    return palmSize(valid[1]) > palmSize(valid[0]) ? valid[1] : valid[0];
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

    // Estado de 1 mano (rotación / carrusel)
    let previousPalm = null;
    let rotationX = 0;
    let rotationY = 0;
    let panDeltaX = 0;
    let panDeltaY = 0;
    let zoomFactor = 1;
    let smoothedPalmSize = 0;

    // Estado de carrusel
    let currentTime = 0;
    let sampleDtAccumulator = 0;
    let isPinching = false;
    let pinchStartTime = 0;
    let swipeCooldownTimer = 0;

    // Estado de pérdida y reentrada sin saltos
    let hadActiveHand = false;
    let wasHandLost = false;
    let handLossElapsed = 0;
    let reentryFramesRemaining = 0;

    // Estado de 2 manos: confirmación de segunda mano y bloqueo por gesto dominante con histéresis
    let confirmedTwoHands = false;
    let twoHandCandidateFrames = 0;
    let twoHandLock = null; // null | "zooming" | "panning"
    let switchCandidateCount = 0;
    let smoothedTwoHandPalmSize = 0;
    let decisionMid = null;
    let decisionRawPairDist = 0;
    let initialNormPairDist = 1.0;
    let previousMid = null;
    let previousRawPairDist = null;
    let lockedZoomAnchorNdc = null;

    // Filtros One Euro para 1 mano
    const palmFilterX = createOneEuroFilter();
    const palmFilterY = createOneEuroFilter();

    // Filtros One Euro para 2 manos (punto medio y distancia entre palmas)
    const midFilterX = createOneEuroFilter();
    const midFilterY = createOneEuroFilter();
    const normPairDistFilter = createOneEuroFilter({
        minCutoff: GESTURE_SETTINGS.PAIR_DIST_MIN_CUTOFF,
        beta: GESTURE_SETTINGS.PAIR_DIST_BETA,
        dCutoff: GESTURE_SETTINGS.ONE_EURO_D_CUTOFF
    });
    const rawPairDistFilter = createOneEuroFilter({
        minCutoff: GESTURE_SETTINGS.PAIR_DIST_MIN_CUTOFF,
        beta: GESTURE_SETTINGS.PAIR_DIST_BETA,
        dCutoff: GESTURE_SETTINGS.ONE_EURO_D_CUTOFF
    });

    function clearSingleHandReferences() {
        previousPalm = null;
        smoothedPalmSize = 0;
        isPinching = false;
        pinchStartTime = 0;
        palmFilterX.reset();
        palmFilterY.reset();
    }

    function clearTwoHandReferences() {
        twoHandLock = null;
        switchCandidateCount = 0;
        smoothedTwoHandPalmSize = 0;
        decisionMid = null;
        decisionRawPairDist = 0;
        initialNormPairDist = 1.0;
        previousMid = null;
        previousRawPairDist = null;
        lockedZoomAnchorNdc = null;
        midFilterX.reset();
        midFilterY.reset();
        normPairDistFilter.reset();
        rawPairDistFilter.reset();
    }

    function clearTrackingReferences() {
        rotationX = 0;
        rotationY = 0;
        panDeltaX = 0;
        panDeltaY = 0;
        zoomFactor = 1;
        sampleDtAccumulator = 0;
        swipeCooldownTimer = 0;
        confirmedTwoHands = false;
        twoHandCandidateFrames = 0;
        clearSingleHandReferences();
        clearTwoHandReferences();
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

    function buildIdleResponse({
        changed,
        inGracePeriod,
        autoRotate,
        autoRotateAmt,
        gestures
    }) {
        return {
            mode: "no-hand",
            changed,
            handCount: 0,
            activeHands: [],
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
            twoHandsMidpoint: null,
            zoomAnchorNdc: null,
            autoRotate,
            autoRotateAmount: autoRotateAmt,
            gestures
        };
    }

    function seedTwoHandSession(handA, handB) {
        const mid = twoHandsMidpoint(handA, handB);
        const c1 = palmCenter(handA);
        const c2 = palmCenter(handB);
        const rawDist = Math.hypot(c1.x - c2.x, c1.y - c2.y);
        const avgSize = Math.max(0.04, (palmSize(handA) + palmSize(handB)) * 0.5);
        const normDist = twoHandsNormalizedDistance(handA, handB, avgSize);

        smoothedTwoHandPalmSize = avgSize;
        midFilterX.reset(mid.x);
        midFilterY.reset(mid.y);
        normPairDistFilter.reset(normDist);
        rawPairDistFilter.reset(rawDist);

        decisionMid = { x: mid.x, y: mid.y };
        decisionRawPairDist = rawDist;
        initialNormPairDist = normDist;
        previousMid = { x: mid.x, y: mid.y };
        previousRawPairDist = rawDist;
        twoHandLock = null;
        switchCandidateCount = 0;
        lockedZoomAnchorNdc = landmarkToNdc(mid, { mirrored });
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

        const validHands = selectValidHands(hands);
        const gestures = [];

        // 1. Caso sin manos: limpiar referencias y aplicar periodo de gracia (~300 ms)
        if (validHands.length === 0) {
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
                return buildIdleResponse({
                    changed,
                    inGracePeriod,
                    autoRotate: false,
                    autoRotateAmt: 0,
                    gestures
                });
            }

            if (inGracePeriod) {
                noHandSeconds = 0;
                autoRotateAmount = smoothValue(autoRotateAmount, 0, GESTURE_SETTINGS.AUTO_ROTATE_RAMP, dt);
                return buildIdleResponse({
                    changed,
                    inGracePeriod: true,
                    autoRotate: false,
                    autoRotateAmt: 0,
                    gestures
                });
            }

            noHandSeconds += dt;
            const autoRotate = noHandSeconds >= GESTURE_SETTINGS.AUTO_ROTATE_DELAY;
            autoRotateAmount = smoothValue(
                autoRotateAmount,
                autoRotate ? 1 : 0,
                GESTURE_SETTINGS.AUTO_ROTATE_RAMP,
                dt
            );

            return buildIdleResponse({
                changed,
                inGracePeriod: false,
                autoRotate,
                autoRotateAmt: autoRotateAmount,
                gestures
            });
        }

        // Hay al menos una mano válida
        hadActiveHand = true;
        handLossElapsed = 0;
        noHandSeconds = 0;
        autoRotateAmount = smoothValue(autoRotateAmount, 0, GESTURE_SETTINGS.AUTO_ROTATE_RAMP, dt);

        const sampleDt = hasFreshFrame ? Math.max(dt, sampleDtAccumulator) : 0;
        if (hasFreshFrame) {
            sampleDtAccumulator = 0;
        }

        // 2. MODO CARRUSEL: usa siempre la mano principal (swipe + pinch-tap sin cambios)
        if (controllerMode === "carousel") {
            const primaryHand = selectPrimaryHand(validHands);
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
            const currentPinchMid = pinchMidpoint(primaryHand);
            const currentPinchNdc = landmarkToNdc(currentPinchMid, { mirrored });

            if (wasHandLost && reentryFramesRemaining > 0) {
                if (hasFreshFrame) {
                    reentryFramesRemaining -= 1;
                    if (reentryFramesRemaining <= 0) {
                        wasHandLost = false;
                    }
                }
                const changed = stateMode !== "carousel";
                stateMode = "carousel";
                previousPalm = { x: rawPalm.x, y: rawPalm.y };
                isPinching = currentPinch <= GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD;
                if (isPinching) pinchStartTime = currentTime;

                return {
                    mode: "carousel",
                    changed,
                    handCount: 1,
                    activeHands: [primaryHand],
                    inGracePeriod: false,
                    reentryStabilizing: true,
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
                    pinchMidpoint: currentPinchMid,
                    pinchNdc: currentPinchNdc,
                    twoHandsMidpoint: null,
                    zoomAnchorNdc: null,
                    autoRotate: false,
                    autoRotateAmount: 0,
                    gestures
                };
            }

            const changed = stateMode !== "carousel";
            stateMode = "carousel";

            if (hasFreshFrame) {
                if (
                    previousPalm &&
                    currentPinch > GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD &&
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
                handCount: 1,
                activeHands: [primaryHand],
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
                pinchMidpoint: currentPinchMid,
                pinchNdc: currentPinchNdc,
                twoHandsMidpoint: null,
                zoomAnchorNdc: null,
                autoRotate: false,
                autoRotateAmount: 0,
                gestures
            };
        }

        // 3. MODO MODELO: Gestión de conteo de manos (1 mano vs. 2 manos con filtro antifalsos positivos)
        let justTransitionedHandCount = false;

        if (validHands.length >= 2) {
            if (!confirmedTwoHands) {
                if (hasFreshFrame) {
                    twoHandCandidateFrames += 1;
                }
                // Exigir al menos TWO_HAND_CONFIRM_FRAMES (~3 frames) antes de entrar a 2 manos
                if (twoHandCandidateFrames >= GESTURE_SETTINGS.TWO_HAND_CONFIRM_FRAMES) {
                    confirmedTwoHands = true;
                    justTransitionedHandCount = true;
                    wasHandLost = false;
                    reentryFramesRemaining = 0;
                    clearSingleHandReferences();
                    seedTwoHandSession(validHands[0], validHands[1]);
                }
            }
        } else {
            // Solo 1 mano visible: descartar candidato de segunda mano o salir limpiamente de modo 2 manos
            twoHandCandidateFrames = 0;
            if (confirmedTwoHands) {
                confirmedTwoHands = false;
                justTransitionedHandCount = true;
                clearTwoHandReferences();
                clearSingleHandReferences();
            }
        }

        // 3A. MODO DOS MANOS CONFIRMADO (Zoom o Pan con bloqueo por eje dominante + histéresis)
        if (confirmedTwoHands && validHands.length >= 2) {
            const handA = validHands[0];
            const handB = validHands[1];
            const edgeFactor = Math.min(edgeAttenuationFactor(handA), edgeAttenuationFactor(handB));

            const rawMid = twoHandsMidpoint(handA, handB);
            const c1 = palmCenter(handA);
            const c2 = palmCenter(handB);
            const rawPairDist = Math.hypot(c1.x - c2.x, c1.y - c2.y);
            const rawAvgSize = Math.max(0.04, (palmSize(handA) + palmSize(handB)) * 0.5);

            if (justTransitionedHandCount) {
                const nextMode = "zooming";
                const changed = stateMode !== nextMode;
                stateMode = nextMode;
                return {
                    mode: stateMode,
                    changed: true,
                    prevModeChanged: changed,
                    handCount: 2,
                    activeHands: [handA, handB],
                    inGracePeriod: false,
                    reentryStabilizing: false,
                    edgeFactor,
                    rotationX: 0,
                    rotationY: 0,
                    panDeltaX: 0,
                    panDeltaY: 0,
                    zoomFactor: 1,
                    zoomRatio: 1,
                    zoomIgnored: true,
                    pinchRatio: 1.0,
                    fistRatio: 1.0,
                    pinchMidpoint: rawMid,
                    pinchNdc: lockedZoomAnchorNdc,
                    twoHandsMidpoint: rawMid,
                    zoomAnchorNdc: lockedZoomAnchorNdc,
                    autoRotate: false,
                    autoRotateAmount: 0,
                    gestures
                };
            }

            if (hasFreshFrame) {
                smoothedTwoHandPalmSize = smoothedTwoHandPalmSize > 0
                    ? smoothValue(smoothedTwoHandPalmSize, rawAvgSize, 2.5, sampleDt)
                    : rawAvgSize;
            }
            const rawNormDist = twoHandsNormalizedDistance(handA, handB, smoothedTwoHandPalmSize);

            let filteredMid = previousMid || rawMid;
            let filteredRawPairDist = previousRawPairDist ?? rawPairDist;
            let filteredNormDist = initialNormPairDist;
            let jumpRejected = false;

            if (hasFreshFrame) {
                if (previousMid) {
                    const midJump = Math.hypot(rawMid.x - previousMid.x, rawMid.y - previousMid.y);
                    if (midJump > GESTURE_SETTINGS.MAX_PALM_JUMP) {
                        jumpRejected = true;
                        midFilterX.reset(rawMid.x);
                        midFilterY.reset(rawMid.y);
                        rawPairDistFilter.reset(rawPairDist);
                        normPairDistFilter.reset(rawNormDist);
                        filteredMid = { x: rawMid.x, y: rawMid.y };
                        filteredRawPairDist = rawPairDist;
                        filteredNormDist = rawNormDist;
                        if (twoHandLock === "zooming") {
                            initialNormPairDist = rawNormDist;
                        }
                    } else {
                        filteredMid = {
                            x: midFilterX.filter(rawMid.x, sampleDt),
                            y: midFilterY.filter(rawMid.y, sampleDt)
                        };
                        filteredRawPairDist = rawPairDistFilter.filter(rawPairDist, sampleDt);
                        filteredNormDist = normPairDistFilter.filter(rawNormDist, sampleDt);
                    }
                } else {
                    midFilterX.reset(rawMid.x);
                    midFilterY.reset(rawMid.y);
                    rawPairDistFilter.reset(rawPairDist);
                    normPairDistFilter.reset(rawNormDist);
                    filteredMid = { x: rawMid.x, y: rawMid.y };
                    filteredRawPairDist = rawPairDist;
                    filteredNormDist = rawNormDist;
                }
            } else {
                filteredMid = { x: midFilterX.value, y: midFilterY.value };
                filteredRawPairDist = rawPairDistFilter.value;
                filteredNormDist = normPairDistFilter.value;
            }

            const currentMidNdc = landmarkToNdc(filteredMid, { mirrored });

            // Decisión de bloqueo por gesto dominante e histéresis entre zoom y pan
            let lockJustSwitched = false;
            if (hasFreshFrame && !jumpRejected) {
                if (twoHandLock === null) {
                    const refMid = decisionMid || filteredMid;
                    const zoomDisp = GESTURE_SETTINGS.TWO_HAND_PAIR_SCALE * Math.abs(filteredRawPairDist - decisionRawPairDist);
                    const panDisp = Math.hypot(filteredMid.x - refMid.x, filteredMid.y - refMid.y);
                    const dominantDisp = Math.max(zoomDisp, panDisp);

                    if (dominantDisp >= GESTURE_SETTINGS.TWO_HAND_LOCK_THRESHOLD) {
                        if (zoomDisp >= panDisp) {
                            twoHandLock = "zooming";
                            // Mantener ancla capturada al iniciar el gesto a dos manos y referencia suave
                            if (!lockedZoomAnchorNdc) {
                                lockedZoomAnchorNdc = currentMidNdc;
                            }
                        } else {
                            twoHandLock = "panning";
                            lockJustSwitched = true;
                        }
                        switchCandidateCount = 0;
                    }
                } else {
                    const stepZoom = previousRawPairDist !== null
                        ? GESTURE_SETTINGS.TWO_HAND_PAIR_SCALE * Math.abs(filteredRawPairDist - previousRawPairDist)
                        : 0;
                    const stepPan = previousMid
                        ? Math.hypot(filteredMid.x - previousMid.x, filteredMid.y - previousMid.y)
                        : 0;

                    if (twoHandLock === "zooming") {
                        if (
                            stepPan >= GESTURE_SETTINGS.TWO_HAND_SWITCH_MIN_STEP &&
                            stepPan > stepZoom * GESTURE_SETTINGS.TWO_HAND_SWITCH_HYSTERESIS
                        ) {
                            switchCandidateCount += 1;
                            if (switchCandidateCount >= GESTURE_SETTINGS.TWO_HAND_SWITCH_FRAMES) {
                                twoHandLock = "panning";
                                switchCandidateCount = 0;
                                lockJustSwitched = true;
                            }
                        } else {
                            switchCandidateCount = 0;
                        }
                    } else if (twoHandLock === "panning") {
                        if (
                            stepZoom >= GESTURE_SETTINGS.TWO_HAND_SWITCH_MIN_STEP &&
                            stepZoom > stepPan * GESTURE_SETTINGS.TWO_HAND_SWITCH_HYSTERESIS
                        ) {
                            switchCandidateCount += 1;
                            if (switchCandidateCount >= GESTURE_SETTINGS.TWO_HAND_SWITCH_FRAMES) {
                                twoHandLock = "zooming";
                                switchCandidateCount = 0;
                                initialNormPairDist = filteredNormDist;
                                lockedZoomAnchorNdc = currentMidNdc;
                                lockJustSwitched = true;
                            }
                        } else {
                            switchCandidateCount = 0;
                        }
                    }
                }
            }

            const nextMode = twoHandLock === "panning" ? "panning" : "zooming";
            const changed = nextMode !== stateMode || lockJustSwitched;
            stateMode = nextMode;

            rotationX = 0;
            rotationY = 0;
            let zoomIgnored = false;

            if (stateMode === "panning") {
                zoomFactor = 1;
                let dx = 0;
                let dy = 0;

                if (hasFreshFrame && !changed && !jumpRejected && previousMid) {
                    dx = applyDeadZone(filteredMid.x - previousMid.x, GESTURE_SETTINGS.PAN_DEAD_ZONE);
                    dy = applyDeadZone(filteredMid.y - previousMid.y, GESTURE_SETTINGS.PAN_DEAD_ZONE);
                }

                const screenDx = (mirrored ? -1 : 1) * dx;
                const screenDy = dy;
                panDeltaX = screenDx * GESTURE_SETTINGS.PAN_SENSITIVITY * edgeFactor;
                panDeltaY = screenDy * GESTURE_SETTINGS.PAN_SENSITIVITY * edgeFactor;
            } else {
                // Modo zooming (o ventana inicial neutra antes de superar el umbral de bloqueo)
                panDeltaX = 0;
                panDeltaY = 0;

                if (twoHandLock === null || lockJustSwitched) {
                    zoomFactor = 1;
                    zoomIgnored = true;
                } else {
                    const deltaNorm = filteredNormDist - initialNormPairDist;
                    const deadZone = GESTURE_SETTINGS.ZOOM_DEAD_ZONE;
                    let effectiveDelta = 0;
                    if (Math.abs(deltaNorm) > deadZone) {
                        effectiveDelta = (deltaNorm - Math.sign(deltaNorm) * deadZone) * edgeFactor;
                    }
                    // Separar manos (effectiveDelta > 0) -> zoomFactor < 1 (acercar)
                    // Juntar manos (effectiveDelta < 0) -> zoomFactor > 1 (alejar)
                    zoomFactor = Math.exp(-effectiveDelta * GESTURE_SETTINGS.ZOOM_SENSITIVITY);
                }
            }

            if (hasFreshFrame) {
                previousMid = filteredMid;
                previousRawPairDist = filteredRawPairDist;
            }

            return {
                mode: stateMode,
                changed,
                handCount: 2,
                activeHands: [handA, handB],
                inGracePeriod: false,
                reentryStabilizing: false,
                edgeFactor,
                rotationX: 0,
                rotationY: 0,
                panDeltaX,
                panDeltaY,
                zoomFactor,
                zoomRatio: zoomFactor,
                zoomIgnored,
                pinchRatio: 1.0,
                fistRatio: 1.0,
                pinchMidpoint: filteredMid,
                pinchNdc: lockedZoomAnchorNdc || currentMidNdc,
                twoHandsMidpoint: filteredMid,
                zoomAnchorNdc: lockedZoomAnchorNdc || currentMidNdc,
                autoRotate: false,
                autoRotateAmount: 0,
                gestures
            };
        }

        // 3B. MODO UNA MANO EN MODELO: siempre rotar (sin puño ni pellizco)
        // Si hay una 2da mano espuria aún no confirmada (<3 frames), seguir la mano más cercana a previousPalm
        let trackedHand = validHands[0];
        if (validHands.length > 1) {
            if (previousPalm) {
                const c0 = palmCenter(validHands[0]);
                const c1 = palmCenter(validHands[1]);
                const d0 = Math.hypot(c0.x - previousPalm.x, c0.y - previousPalm.y);
                const d1 = Math.hypot(c1.x - previousPalm.x, c1.y - previousPalm.y);
                trackedHand = d1 < d0 ? validHands[1] : validHands[0];
            } else {
                trackedHand = selectPrimaryHand(validHands);
            }
        }

        const rawPalm = palmCenter(trackedHand);
        const edgeFactor = edgeAttenuationFactor(trackedHand);

        // Descartar los primeros REENTRY_SKIP_FRAMES frames tras recuperar una mano perdida
        if (wasHandLost && reentryFramesRemaining > 0) {
            if (hasFreshFrame) {
                reentryFramesRemaining -= 1;
                if (reentryFramesRemaining <= 0) {
                    wasHandLost = false;
                }
            }

            const changed = stateMode !== "rotating";
            stateMode = "rotating";
            palmFilterX.reset(rawPalm.x);
            palmFilterY.reset(rawPalm.y);
            previousPalm = { x: rawPalm.x, y: rawPalm.y };

            return {
                mode: "rotating",
                changed,
                handCount: 1,
                activeHands: [trackedHand],
                inGracePeriod: false,
                reentryStabilizing: true,
                edgeFactor,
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
                twoHandsMidpoint: null,
                zoomAnchorNdc: null,
                autoRotate: false,
                autoRotateAmount: 0,
                gestures
            };
        }

        const changed = stateMode !== "rotating" || justTransitionedHandCount;
        stateMode = "rotating";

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

        panDeltaX = 0;
        panDeltaY = 0;
        zoomFactor = 1;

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

        return {
            mode: "rotating",
            changed,
            handCount: 1,
            activeHands: [trackedHand],
            inGracePeriod: false,
            reentryStabilizing: false,
            edgeFactor,
            rotationX,
            rotationY,
            panDeltaX: 0,
            panDeltaY: 0,
            zoomFactor: 1,
            zoomRatio: 1,
            zoomIgnored: false,
            pinchRatio: 1.0,
            fistRatio: 1.0,
            pinchMidpoint: null,
            pinchNdc: null,
            twoHandsMidpoint: null,
            zoomAnchorNdc: null,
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
