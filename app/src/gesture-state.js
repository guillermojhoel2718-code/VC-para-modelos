/**
 * @file gesture-state.js
 * Máquina de estados de gestos para navegación 3D (1 y 2 manos) y control de carrusel (1 mano).
 *
 * Modos 3D ("model"):
 * - 1 mano ABIERTA + mover -> Rotación orbital ("rotating") con filtro One Euro, gracia de 300 ms,
 *   descarte de 2 frames al reaparecer y atenuación progresiva cerca de los bordes.
 * - 1 mano CERRADA (puño) + mover -> Desplazamiento ("panning") dentro de la caja 1,5×.
 *   Detección robusta de curvatura en índice, medio, anular y meñique (ignorando el pulgar),
 *   comparando distancia punta→muñeca vs MCP→muñeca normalizada por palma y ángulo PIP,
 *   con histéresis en zona intermedia (~3 frames para conmutar) y reinicio limpio de palma sin saltos.
 * - 2 puños cerrados -> Zoom y 2 palmas abiertas -> pausa ("zoom-paused"); la distancia entre muñecas/bases de palma
 *   rige el zoom (separar acerca, juntar aleja; manos quietas detienen el zoom de inmediato),
 *   filtrado con One Euro, zona muerta pequeña y factor exponencial exp(-delta * ZOOM_SENSITIVITY),
 *   normalizado por tamaño medio de palma suavizado sin que cambios de tamaño de palma anulen el zoom.
 * - Conteo robusto 1 <-> 2 manos: filtrado de manos duplicadas (palmas a < 0,08) y bajo score de
 *   handedness, más histéresis bidireccional (~3 frames para entrar a 2 manos, ~4 frames para salir a 1).
 * - Autorrotación tras 2 s (AUTO_ROTATE_DELAY_MS = 2000) sin manos o con manos quietas bajo zona muerta;
 *   cualquier gesto la detiene al instante con rampa suave.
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
    PAN_GAIN: 6.75, // 2.5x pan respecto al valor base; escala mundial por distancia cámara-objetivo.
    PAN_DISTANCE_REFERENCE: 40,
    ZOOM_SENSITIVITY: 0.65,
    ZOOM_OUT_GAIN: 1.5, // 2.3x el acercamiento para facilitar la salida desde zoom profundo.
    ZOOM_DEAD_ZONE: 0.004,
    ZOOM_SMOOTHING: 18,
    TWO_HAND_CONFIRM_FRAMES: 3,
    TWO_HAND_EXIT_FRAMES: 4,
    DUPLICATE_PALM_DISTANCE: 0.08,
    MIN_HANDEDNESS_SCORE: 0.60,
    MIN_PALM_SIZE: 0.055,
    PAIR_MIN_SIZE_RATIO: 0.65,
    PAIR_MAX_DISTANCE_PALM_MULT: 7.5,
    PAIR_MAX_DISTANCE_MIN: 0.75,
    PAIR_MAX_VERTICAL_PALM_MULT: 3.8,
    PAIR_MAX_VERTICAL_MIN: 0.35,
    OPERATOR_LOCK_GRACE_SECONDS: 1.0,
    OPERATOR_MATCH_MAX_DIST: 0.32,
    OPERATOR_SIZE_MIN_RATIO: 0.55,
    POSE_CONFIRM_FRAMES: 3,
    FINGER_FLEX_EXT_MAX: 0.22,
    FINGER_EXTEND_EXT_MIN: 0.38,
    FIST_MIN_FLEXED_FINGERS: 3,
    OPEN_MIN_EXTENDED_FINGERS: 3,
    HAND_LOSS_GRACE_PERIOD: 0.30,
    REENTRY_SKIP_FRAMES: 2,
    MAX_PALM_JUMP: 0.16,
    EDGE_MARGIN: 0.03,
    ONE_EURO_MIN_CUTOFF: 1.6,
    ONE_EURO_BETA: 28,
    ONE_EURO_D_CUTOFF: 1.0,
    PAIR_DIST_MIN_CUTOFF: 2.2,
    PAIR_DIST_BETA: 24,
    PINCH_ENTER_THRESHOLD: 0.42,
    PINCH_EXIT_THRESHOLD: 0.62,
    FIST_ENTER_THRESHOLD: 0.22,
    FIST_EXIT_THRESHOLD: 0.36,
    AUTO_ROTATE_DELAY_MS: 2000,
    AUTO_ROTATE_DELAY: 2.0,
    AUTO_ROTATE_SPEED: 0.6,
    AUTO_ROTATE_RAMP: 2.5,
    AUTO_ROTATE_STOP_RAMP: 12.0,
    SWIPE_VELOCITY_THRESHOLD: 1.2,
    SWIPE_MIN_DISPLACEMENT: 0.08,
    SWIPE_COOLDOWN: 0.6,
    SWIPE_REARM_SPEED: 0.22,
    SWIPE_REARM_CENTER_RADIUS: 0.22,
    SWIPE_MAX_DURATION: 0.45,
    CLUTCH_CONFIRM_FRAMES: 3,
    CLUTCH_MAX_DELTA_PER_FRAME: 0.12,
    DETAIL_PAN_SMOOTHING: 16,
    DETAIL_CLOSE_COOLDOWN: 0.6,
    DETAIL_CLOSE_MIN_DISPLACEMENT: 0.18,
    DETAIL_PAGE_HORIZONTAL_RATIO: 1.25,
    DETAIL_CLOSE_VERTICAL_RATIO: 1.4,
    PINCH_TAP_MAX_DURATION: 0.5
});

// Cadenas articulares [MCP, PIP, DIP, TIP] de índice, medio, anular y meñique (pulgar excluido)
const NON_THUMB_FINGER_CHAINS = Object.freeze([
    Object.freeze([5, 6, 7, 8]),
    Object.freeze([9, 10, 11, 12]),
    Object.freeze([13, 14, 15, 16]),
    Object.freeze([17, 18, 19, 20])
]);

function stableFistCenter(landmarks) {
    const indices = [0, 5, 9, 17];
    const points = indices.map((i) => landmarks?.[i]).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
    if (!points.length) return palmCenter(landmarks);
    return points.reduce((sum, p) => ({ x: sum.x + p.x / points.length, y: sum.y + p.y / points.length }), { x: 0, y: 0 });
}

function twoHandStableDistance(handA, handB) {
    const a = stableFistCenter(handA), b = stableFistCenter(handB);
    return Math.hypot(a.x - b.x, a.y - b.y);
}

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
    const rawDist = twoHandStableDistance(handA, handB);

    const avgSize = Number.isFinite(referencePalmSize) && referencePalmSize >= 0.01
        ? referencePalmSize
        : (palmSize(handA) + palmSize(handB)) * 0.5;

    const safeSize = Number.isFinite(avgSize) && avgSize >= 0.01 ? avgSize : 0.12;
    const ratio = rawDist / safeSize;
    return Number.isFinite(ratio) ? ratio : 1.0;
}

/**
 * Punto medio entre pulgar (4) e índice (8) (usado en modo carrusel).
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
 * Evalúa la curvatura de índice, medio, anular y meñique (ignorando por completo el pulgar)
 * comparando la extensión radial (distancia punta→muñeca menos MCP→muñeca) normalizada por
 * el tamaño de palma y el coseno articular en PIP cuando los segmentos son no degenerados.
 *
 * - Puño ("fist"): al menos 3 de 4 dedos flexionados.
 * - Abierta ("open"): al menos 3 de 4 dedos extendidos.
 * - Zona intermedia ("intermediate"): cualquier otro caso (mantiene estado previo por histéresis).
 */
export function classifyHandPose(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 21) {
        return {
            pose: "intermediate",
            flexedCount: 0,
            extendedCount: 0,
            avgRadialExtension: 0.5
        };
    }

    const size = palmSize(landmarks);
    if (!Number.isFinite(size) || size < 0.005) {
        return {
            pose: "intermediate",
            flexedCount: 0,
            extendedCount: 0,
            avgRadialExtension: 0.5
        };
    }

    const wrist = landmarks[0];
    const wx = Number.isFinite(wrist?.x) ? wrist.x : 0;
    const wy = Number.isFinite(wrist?.y) ? wrist.y : 0;

    let flexedCount = 0;
    let extendedCount = 0;
    let extSum = 0;

    for (const [mcpIdx, pipIdx, , tipIdx] of NON_THUMB_FINGER_CHAINS) {
        const mcp = landmarks[mcpIdx];
        const pip = landmarks[pipIdx];
        const tip = landmarks[tipIdx];

        const mx = Number.isFinite(mcp?.x) ? mcp.x : wx;
        const my = Number.isFinite(mcp?.y) ? mcp.y : wy;
        const px = Number.isFinite(pip?.x) ? pip.x : mx;
        const py = Number.isFinite(pip?.y) ? pip.y : my;
        const tx = Number.isFinite(tip?.x) ? tip.x : px;
        const ty = Number.isFinite(tip?.y) ? tip.y : py;

        const dMcp = Math.hypot(mx - wx, my - wy);
        const dPip = Math.hypot(px - wx, py - wy);
        const dTip = Math.hypot(tx - wx, ty - wy);

        // Extensión radial punta→muñeca contra MCP→muñeca normalizada por tamaño de palma
        const radialExt = (dTip - dMcp) / size;
        extSum += radialExt;

        // Ángulo de flexión en PIP (segmentos MCP->PIP y PIP->TIP) para resistir escorzo hacia cámara
        const v1x = px - mx;
        const v1y = py - my;
        const v2x = tx - px;
        const v2y = ty - py;
        const seg1 = Math.hypot(v1x, v1y);
        const seg2 = Math.hypot(v2x, v2y);
        const hasPipSegments = seg1 > 0.03 * size && seg2 > 0.03 * size;
        const cosPip = hasPipSegments ? (v1x * v2x + v1y * v2y) / (seg1 * seg2) : 1.0;

        const isFlexed =
            radialExt <= GESTURE_SETTINGS.FINGER_FLEX_EXT_MAX ||
            (hasPipSegments && (cosPip < 0.05 || dTip < dPip * 0.96) && radialExt < GESTURE_SETTINGS.FINGER_EXTEND_EXT_MIN);

        const isExtended =
            !isFlexed &&
            radialExt >= GESTURE_SETTINGS.FINGER_EXTEND_EXT_MIN &&
            (!hasPipSegments || (cosPip > 0.30 && dTip > dPip));

        if (isFlexed) {
            flexedCount += 1;
        } else if (isExtended) {
            extendedCount += 1;
        }
    }

    let pose = "intermediate";
    if (flexedCount >= GESTURE_SETTINGS.FIST_MIN_FLEXED_FINGERS) {
        pose = "fist";
    } else if (extendedCount >= GESTURE_SETTINGS.OPEN_MIN_EXTENDED_FINGERS) {
        pose = "open";
    }

    const avgRadialExtension = extSum / NON_THUMB_FINGER_CHAINS.length;
    return {
        pose,
        flexedCount,
        extendedCount,
        avgRadialExtension: Number.isFinite(avgRadialExtension) ? avgRadialExtension : 0.5
    };
}

/**
 * Métrica escalar continua de apertura de los 4 dedos no pulgares (baja en puño, alta en abierta).
 */
export function fistRatio(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 21) return 1.0;
    const { avgRadialExtension } = classifyHandPose(landmarks);
    const normalized = Math.max(0, avgRadialExtension);
    return Number.isFinite(normalized) ? normalized : 1.0;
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

function extractHandednessScore(hand, handednesses, index) {
    if (Number.isFinite(hand?.handednessScore)) {
        return hand.handednessScore;
    }
    const entry = Array.isArray(handednesses) ? handednesses[index] : null;
    if (Array.isArray(entry) && Number.isFinite(entry[0]?.score)) {
        return entry[0].score;
    }
    if (entry && typeof entry === "object" && Number.isFinite(entry.score)) {
        return entry.score;
    }
    return 1.0;
}

function extractHandednessCategory(hand, handednesses, index) {
    const entry = Array.isArray(handednesses) ? handednesses[index] : null;
    const item = Array.isArray(entry) ? entry[0] : entry;
    const category = hand?.categoryName ?? item?.categoryName ?? item?.category_name;
    return category === "Left" || category === "Right" ? category : null;
}

/**
 * Filtra manos válidas (>=21 landmarks finitos), descarta detecciones con bajo score de handedness,
 * elimina manos duplicadas sobre la misma palma (centros de palma a < DUPLICATE_PALM_DISTANCE)
 * y retorna hasta 2 manos ordenadas por confianza y tamaño.
 */
export function selectValidHands(
    hands,
    {
        handednesses = null,
        minHandednessScore = GESTURE_SETTINGS.MIN_HANDEDNESS_SCORE,
        duplicatePalmDistance = GESTURE_SETTINGS.DUPLICATE_PALM_DISTANCE,
        minPalmSize = GESTURE_SETTINGS.MIN_PALM_SIZE
    } = {}
) {
    if (!Array.isArray(hands) || hands.length === 0) return [];

    const minScore = Number.isFinite(minHandednessScore) ? minHandednessScore : 0;
    const minDupDist = Number.isFinite(duplicatePalmDistance) && duplicatePalmDistance >= 0
        ? duplicatePalmDistance
        : GESTURE_SETTINGS.DUPLICATE_PALM_DISTANCE;

    const candidates = [];
    for (let i = 0; i < hands.length; i++) {
        const lm = hands[i];
        if (!isValidHand(lm)) continue;

        const score = extractHandednessScore(lm, handednesses, i);
        if (score < minScore) continue;

        const size = palmSize(lm);
        if (size < minPalmSize) continue;
        candidates.push({
            landmarks: lm,
            score,
            size,
            center: palmCenter(lm),
            categoryName: extractHandednessCategory(lm, handednesses, i)
        });
    }

    if (candidates.length === 0) return [];

    candidates.sort((a, b) => b.size - a.size || b.score - a.score);

    const keptCandidates = [];
    for (const candidate of candidates) {
        const isDuplicate = keptCandidates.some((kept) => {
            const dist = Math.hypot(
                candidate.center.x - kept.center.x,
                candidate.center.y - kept.center.y
            );
            return dist < minDupDist;
        });

        if (!isDuplicate) {
            keptCandidates.push(candidate);
        }
    }
    const primary = keptCandidates[0];
    if (!primary) return [];
    const pair = keptCandidates.slice(1).find((candidate) => {
        const ratio = Math.min(primary.size, candidate.size) / Math.max(primary.size, candidate.size);
        const dx = Math.abs(primary.center.x - candidate.center.x);
        const dy = Math.abs(primary.center.y - candidate.center.y);
        const distance = Math.hypot(dx, dy);
        const maxDistance = Math.max(GESTURE_SETTINGS.PAIR_MAX_DISTANCE_MIN, Math.max(primary.size, candidate.size) * GESTURE_SETTINGS.PAIR_MAX_DISTANCE_PALM_MULT);
        const maxVertical = Math.max(GESTURE_SETTINGS.PAIR_MAX_VERTICAL_MIN, Math.max(primary.size, candidate.size) * GESTURE_SETTINGS.PAIR_MAX_VERTICAL_PALM_MULT);
        return ratio >= GESTURE_SETTINGS.PAIR_MIN_SIZE_RATIO && distance <= maxDistance && dy <= maxVertical &&
            (!primary.categoryName || !candidate.categoryName || primary.categoryName !== candidate.categoryName);
    });
    const selected = pair ? [primary, pair] : [primary];
    for (const candidate of selected) {
        Object.defineProperties(candidate.landmarks, {
            __operatorCategory: { configurable: true, value: candidate.categoryName },
            __operatorPalmSize: { configurable: true, value: candidate.size }
        });
    }
    return selected.map((item) => item.landmarks);
}

/**
 * Selecciona la mano principal (la más grande/cercana a cámara), usada en modo carrusel.
 */
export function selectPrimaryHand(hands, options = {}) {
    const valid = selectValidHands(hands, options);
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
export function createGestureState({ mirrored = true, initialMode = "model", sensitivity = null } = {}) {
    const autoRotateDelaySec = GESTURE_SETTINGS.AUTO_ROTATE_DELAY_MS / 1000;
    const sensitivityState = { zoom: 1, pan: 1, rotation: 1 };
    function setSensitivity(next = {}) {
        for (const key of ["zoom", "pan", "rotation"]) {
            const raw = next?.[key] ?? 1;
            const value = Number(typeof raw === "string" ? raw.replace(",", ".") : raw);
            sensitivityState[key] = Number.isFinite(value) ? Math.max(0.2, Math.min(3, value)) : 1;
        }
        return getSensitivity();
    }
    function getSensitivity() { return { ...sensitivityState }; }
    if (sensitivity) setSensitivity(sensitivity);

    let controllerMode = ["carousel", "detail"].includes(initialMode) ? initialMode : "model";
    let stateMode = "no-hand";

    let noHandSeconds = 0;
    let stillHandSeconds = 0;
    let lastSampleHadMotion = false;
    let autoRotateAmount = 1;

    // Estado de 1 mano (rotación con mano abierta / pan con puño / carrusel)
    let previousPalm = null;
    let rotationX = 0;
    let rotationY = 0;
    let panDeltaX = 0;
    let panDeltaY = 0;
    let zoomFactor = 1;
    let smoothedPalmSize = 0;
    let confirmedHandPose = null; // null | "open" | "fist"
    let poseCandidate = null;
    let poseCandidateFrames = 0;

    // Estado de carrusel
    let currentTime = 0;
    let sampleDtAccumulator = 0;
    let isPinching = false;
    let pinchStartTime = 0;
    let swipeCooldownTimer = 0;
    let swipeArmed = true;
    let swipeStartPalm = null;
    let swipeStartTime = 0;
    let swipeLastPalm = null;
    let swipeQuietFrames = 0;
    let twoHandPose = null;
    let twoHandPoseCandidate = null;
    let twoHandPoseFrames = 0;
    let previousDetailPalm = null;
    let detailCloseCooldown = 0;
    let detailSwipeCooldown = 0;
    let operatorLock = null;
    let operatorLostSeconds = 0;
    let clutchReanchor = false;

    // Estado de pérdida y reentrada sin saltos
    let hadActiveHand = false;
    let wasHandLost = false;
    let handLossElapsed = 0;
    let reentryFramesRemaining = 0;
    let graceJustEnded = false;

    // Estado de 2 manos: histéresis bidireccional (3 frames entrada, 4 frames salida) y zoom por movimiento
    let confirmedTwoHands = false;
    let twoHandCandidateFrames = 0;
    let twoHandExitFrames = 0;
    let sessionTwoHandPalmSize = 0;
    let smoothedTwoHandPalmSize = 0;
    let previousMid = null;
    let previousFilteredPairDist = null;
    let lockedZoomAnchorNdc = null;
    let lastActiveZoomHands = [];

    // Filtros One Euro para 1 mano
    const palmFilterX = createOneEuroFilter();
    const palmFilterY = createOneEuroFilter();

    // Filtros One Euro para 2 manos (punto medio y distancia cruda entre centros de palma)
    const midFilterX = createOneEuroFilter();
    const midFilterY = createOneEuroFilter();
    const pairDistFilter = createOneEuroFilter({
        minCutoff: GESTURE_SETTINGS.PAIR_DIST_MIN_CUTOFF,
        beta: GESTURE_SETTINGS.PAIR_DIST_BETA,
        dCutoff: GESTURE_SETTINGS.ONE_EURO_D_CUTOFF
    });

    function clearSingleHandReferences() {
        previousPalm = null;
        smoothedPalmSize = 0;
        confirmedHandPose = null;
        poseCandidate = null;
        poseCandidateFrames = 0;
        isPinching = false;
        pinchStartTime = 0;
        palmFilterX.reset();
        palmFilterY.reset();
    }

    function clearTwoHandReferences() {
        twoHandExitFrames = 0;
        sessionTwoHandPalmSize = 0;
        smoothedTwoHandPalmSize = 0;
        previousMid = null;
        previousFilteredPairDist = null;
        lockedZoomAnchorNdc = null;
        lastActiveZoomHands = [];
        midFilterX.reset();
        midFilterY.reset();
        pairDistFilter.reset();
    }

    function clearTrackingReferences() {
        rotationX = 0;
        rotationY = 0;
        panDeltaX = 0;
        panDeltaY = 0;
        zoomFactor = 1;
        sampleDtAccumulator = 0;
        swipeCooldownTimer = 0;
        swipeArmed = true;
        swipeStartPalm = null;
        swipeStartTime = 0;
        swipeLastPalm = null;
        swipeQuietFrames = 0;
        twoHandPose = null;
        twoHandPoseCandidate = null;
        twoHandPoseFrames = 0;
        previousDetailPalm = null;
        detailCloseCooldown = 0;
        detailSwipeCooldown = 0;
        clutchReanchor = false;
        confirmedTwoHands = false;
        twoHandCandidateFrames = 0;
        stillHandSeconds = 0;
        lastSampleHadMotion = false;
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
        operatorLock = null;
        operatorLostSeconds = 0;
    }

    function setMode(mode) {
        controllerMode = ["carousel", "detail"].includes(mode) ? mode : "model";
        reset();
    }

    function getMode() {
        return controllerMode;
    }

    function updateAutoRotateRamp(shouldAutoRotate, dt) {
        const rampRate = shouldAutoRotate
            ? GESTURE_SETTINGS.AUTO_ROTATE_RAMP
            : GESTURE_SETTINGS.AUTO_ROTATE_STOP_RAMP;
        autoRotateAmount = smoothValue(
            autoRotateAmount,
            shouldAutoRotate ? 1 : 0,
            rampRate,
            dt
        );
        return autoRotateAmount;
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
            handPose: null,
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
        const rawDist = twoHandStableDistance(handA, handB);
        const avgSize = Math.max(0.04, (palmSize(handA) + palmSize(handB)) * 0.5);

        sessionTwoHandPalmSize = avgSize;
        smoothedTwoHandPalmSize = avgSize;
        midFilterX.reset(mid.x);
        midFilterY.reset(mid.y);
        pairDistFilter.reset(rawDist);

        previousMid = { x: mid.x, y: mid.y };
        previousFilteredPairDist = rawDist;
        lockedZoomAnchorNdc = landmarkToNdc(mid, { mirrored });
        lastActiveZoomHands = [handA, handB];
    }

    function resyncTwoHandPairAfterFlicker(handA, handB) {
        const mid = twoHandsMidpoint(handA, handB);
        const c1 = palmCenter(handA);
        const c2 = palmCenter(handB);
        const rawDist = twoHandStableDistance(handA, handB);

        midFilterX.reset(mid.x);
        midFilterY.reset(mid.y);
        pairDistFilter.reset(rawDist);
        previousMid = { x: mid.x, y: mid.y };
        previousFilteredPairDist = rawDist;
        lastActiveZoomHands = [handA, handB];
    }

    function updateSingleHandPose(hand, hasFreshFrame) {
        const poseInfo = classifyHandPose(hand);
        const detectedPose = poseInfo.pose; // "fist" | "open" | "intermediate"

        if (confirmedHandPose === null) {
            confirmedHandPose = detectedPose === "fist" ? "fist" : "open";
            poseCandidate = null;
            poseCandidateFrames = 0;
            return {
                pose: confirmedHandPose,
                poseChanged: false,
                poseInfo
            };
        }

        if (!hasFreshFrame) {
            return {
                pose: confirmedHandPose,
                poseChanged: false,
                poseInfo
            };
        }

        if (detectedPose === "intermediate" || detectedPose === confirmedHandPose) {
            poseCandidate = null;
            poseCandidateFrames = 0;
            return {
                pose: confirmedHandPose,
                poseChanged: false,
                poseInfo
            };
        }

        if (poseCandidate === detectedPose) {
            poseCandidateFrames += 1;
        } else {
            poseCandidate = detectedPose;
            poseCandidateFrames = 1;
        }

        if (poseCandidateFrames >= GESTURE_SETTINGS.POSE_CONFIRM_FRAMES) {
            confirmedHandPose = detectedPose;
            poseCandidate = null;
            poseCandidateFrames = 0;
            return {
                pose: confirmedHandPose,
                poseChanged: true,
                poseInfo
            };
        }

        return {
            pose: confirmedHandPose,
            poseChanged: false,
            poseInfo
        };
    }

    function update({
        hands = [],
        handednesses = null,
        deltaSeconds = 0,
        currentRotationX = rotationX,
        currentRotationY = rotationY,
        cameraDistance = null,
        mode: requestedMode = null,
        hasFreshFrame = true
    } = {}) {
        const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
        currentTime += dt;
        sampleDtAccumulator += dt;

        if (["carousel", "model", "detail"].includes(requestedMode)) {
            controllerMode = requestedMode;
        }
        detailCloseCooldown = Math.max(0, detailCloseCooldown - dt);
        detailSwipeCooldown = Math.max(0, detailSwipeCooldown - dt);

        if (swipeCooldownTimer > 0) {
            swipeCooldownTimer = Math.max(0, swipeCooldownTimer - dt);
        }

        rotationX = Number.isFinite(currentRotationX) ? currentRotationX : 0;
        rotationY = Number.isFinite(currentRotationY) ? currentRotationY : 0;

        let validHands = selectValidHands(hands, { handednesses });
        if (operatorLock) {
            const matches = validHands.filter((hand) => {
                const center = palmCenter(hand);
                const size = palmSize(hand);
                const ratio = Math.min(size, operatorLock.size) / Math.max(size, operatorLock.size);
                const anchors = operatorLock.centers?.length ? operatorLock.centers : [operatorLock.center];
                return anchors.some((anchor) => Math.hypot(center.x - anchor.x, center.y - anchor.y) <= GESTURE_SETTINGS.OPERATOR_MATCH_MAX_DIST) && ratio >= GESTURE_SETTINGS.OPERATOR_SIZE_MIN_RATIO;
            });
            if (matches.length) {
                // Una segunda mano puede estar lejos del centro medio anterior; selectValidHands
                // ya la validó como pareja coherente de la mano bloqueada.
                validHands = validHands.length === 2 && matches.length === 1 ? validHands : matches;
                operatorLostSeconds = 0;
                const centers = validHands.map(palmCenter);
                operatorLock.centers = centers.map((point) => ({ ...point }));
                operatorLock.center = { x: centers.reduce((sum, point) => sum + point.x, 0) / centers.length, y: centers.reduce((sum, point) => sum + point.y, 0) / centers.length };
                const size = validHands.reduce((sum, hand) => sum + palmSize(hand), 0) / validHands.length;
                operatorLock.size = smoothValue(operatorLock.size, size, 8, dt);
            } else {
                operatorLostSeconds += dt;
                validHands = [];
                if (operatorLostSeconds >= GESTURE_SETTINGS.OPERATOR_LOCK_GRACE_SECONDS) {
                    operatorLock = null;
                    operatorLostSeconds = 0;
                    validHands = selectValidHands(hands, { handednesses });
                }
            }
        }
        if (!operatorLock && validHands.length) {
            const centers = validHands.map(palmCenter);
            operatorLock = {
                center: { x: centers.reduce((sum, point) => sum + point.x, 0) / centers.length, y: centers.reduce((sum, point) => sum + point.y, 0) / centers.length },
                centers: centers.map((point) => ({ ...point })),
                size: validHands.reduce((sum, hand) => sum + palmSize(hand), 0) / validHands.length
            };
            operatorLostSeconds = 0;
        }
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
            if (confirmedTwoHands && handLossElapsed <= GESTURE_SETTINGS.HAND_LOSS_GRACE_PERIOD) {
                stateMode = twoHandPose === "fist" ? "zooming" : "zoom-paused";
                return { mode: stateMode, changed: false, handCount: 2, activeHands: [], inGracePeriod: true, reentryStabilizing: false, edgeFactor: 0, rotationX: 0, rotationY: 0, panDeltaX: 0, panDeltaY: 0, zoomFactor: 1, zoomRatio: 1, zoomIgnored: true, pinchRatio: 1, fistRatio: 1, handPose: twoHandPose, pinchMidpoint: previousMid, pinchNdc: lockedZoomAnchorNdc, twoHandsMidpoint: previousMid, zoomAnchorNdc: lockedZoomAnchorNdc, autoRotate: false, autoRotateAmount: 0, gestures };
            }
            graceJustEnded = wasHandLost && !inGracePeriod && handLossElapsed - dt <= GESTURE_SETTINGS.HAND_LOSS_GRACE_PERIOD;


            if (controllerMode === "carousel" || controllerMode === "detail") {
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
                updateAutoRotateRamp(false, dt);
                return buildIdleResponse({
                    changed,
                    inGracePeriod: true,
                    autoRotate: false,
                    autoRotateAmt: 0,
                    gestures
                });
            }

            if (!graceJustEnded) noHandSeconds += dt;
            const autoRotate = noHandSeconds >= autoRotateDelaySec - 1e-9;
            const amt = updateAutoRotateRamp(autoRotate, dt);

            return buildIdleResponse({
                changed,
                inGracePeriod: false,
                autoRotate,
                autoRotateAmt: amt,
                gestures
            });
        }

        // Hay al menos una mano válida
        hadActiveHand = true;
        handLossElapsed = 0;
        graceJustEnded = false;
        noHandSeconds = 0;

        const sampleDt = hasFreshFrame ? Math.max(dt, sampleDtAccumulator) : 0;
        if (hasFreshFrame) {
            sampleDtAccumulator = 0;
        }

        // 2. MODO CARRUSEL: usa siempre la mano principal (swipe + pinch-tap sin cambios)
        if (controllerMode === "carousel") {
            stillHandSeconds = 0;
            lastSampleHadMotion = false;
            autoRotateAmount = 0;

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
                    handPose: null,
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
                if (previousPalm) {
                    const screenDx = (mirrored ? -1 : 1) * (rawPalm.x - previousPalm.x) * edgeFactor;
                    const vx = sampleDt > 0.0001 ? screenDx / sampleDt : 0;
                    const screenX = mirrored ? 1 - rawPalm.x : rawPalm.x;
                    if (!swipeArmed) {
                        swipeQuietFrames = Math.abs(vx) < GESTURE_SETTINGS.SWIPE_REARM_SPEED && Math.abs(screenX - 0.5) < GESTURE_SETTINGS.SWIPE_REARM_CENTER_RADIUS ? swipeQuietFrames + 1 : 0;
                        if (swipeCooldownTimer <= 0 && swipeQuietFrames >= 3) { swipeArmed = true; swipeQuietFrames = 0; swipeLastPalm = { ...rawPalm }; }
                    } else if (currentPinch > GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD && Math.abs(vx) >= GESTURE_SETTINGS.SWIPE_VELOCITY_THRESHOLD) {
                        if (!swipeStartPalm) { swipeStartPalm = swipeLastPalm ? { ...swipeLastPalm } : (previousPalm ? { ...previousPalm } : { ...rawPalm }); swipeStartTime = currentTime - sampleDt; }
                        const displacement = (mirrored ? -1 : 1) * (rawPalm.x - swipeStartPalm.x);
                        if (Math.abs(displacement) >= GESTURE_SETTINGS.SWIPE_MIN_DISPLACEMENT && currentTime - swipeStartTime <= GESTURE_SETTINGS.SWIPE_MAX_DURATION) {
                            gestures.push({ type: "swipe", direction: displacement > 0 ? "right" : "left" });
                            swipeCooldownTimer = GESTURE_SETTINGS.SWIPE_COOLDOWN;
                            swipeArmed = false;
                            swipeStartPalm = null;
                            swipeStartTime = 0;
                            swipeLastPalm = { ...rawPalm };
                            swipeQuietFrames = 0;
                        }
                    } else if (swipeStartPalm && currentTime - swipeStartTime > GESTURE_SETTINGS.SWIPE_MAX_DURATION) swipeStartPalm = null;
                    if (swipeArmed && !swipeStartPalm) swipeLastPalm = { ...rawPalm };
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
                handPose: null,
                pinchMidpoint: currentPinchMid,
                pinchNdc: currentPinchNdc,
                twoHandsMidpoint: null,
                zoomAnchorNdc: null,
                autoRotate: false,
                autoRotateAmount: 0,
                gestures
            };
        }

        if (controllerMode === "detail") {
            const primaryHand = selectPrimaryHand(validHands);
            const palm = palmCenter(primaryHand);
            const pose = classifyHandPose(primaryHand).pose;
            if (validHands.length >= 2) {
                const a = classifyHandPose(validHands[0]).pose;
                const b = classifyHandPose(validHands[1]).pose;
                const nextPose = a === "open" && b === "open" ? "open" : a === "fist" && b === "fist" ? "fist" : null;
                if (hasFreshFrame && nextPose && nextPose !== twoHandPose) {
                    if (twoHandPoseCandidate === nextPose) twoHandPoseFrames++; else { twoHandPoseCandidate = nextPose; twoHandPoseFrames = 1; }
                    if (twoHandPoseFrames >= GESTURE_SETTINGS.CLUTCH_CONFIRM_FRAMES) { twoHandPose = nextPose; twoHandPoseCandidate = null; twoHandPoseFrames = 0; clutchReanchor = true; }
                } else if (!nextPose) { twoHandPoseCandidate = null; twoHandPoseFrames = 0; }
                if (!nextPose) {
                    twoHandPose = null;
                    previousFilteredPairDist = null;
                }
                const ca = palmCenter(validHands[0]), cb = palmCenter(validHands[1]);
                const midpoint = { x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2 };
                if (twoHandPose === "fist") {
                    const distance = twoHandStableDistance(validHands[0], validHands[1]);
                    if (clutchReanchor || previousFilteredPairDist === null) { pairDistFilter.reset(distance); previousFilteredPairDist = distance; clutchReanchor = false; }
                    else if (hasFreshFrame) {
                        const filtered = pairDistFilter.filter(distance, sampleDt);
                        const rawDelta = Math.max(-GESTURE_SETTINGS.CLUTCH_MAX_DELTA_PER_FRAME, Math.min(GESTURE_SETTINGS.CLUTCH_MAX_DELTA_PER_FRAME, filtered - previousFilteredPairDist));
                        const delta = rawDelta * sensitivityState.zoom;
                        const exponent = Math.max(-0.35, Math.min(0.35, delta * GESTURE_SETTINGS.ZOOM_SENSITIVITY));
                        if (Math.abs(delta) > GESTURE_SETTINGS.ZOOM_DEAD_ZONE) gestures.push({ type: "detail-zoom", factor: Math.exp(exponent), centerX: midpoint.x, centerY: midpoint.y });
                        previousFilteredPairDist = filtered;
                    }
                }
                previousDetailPalm = null;
                const mode = twoHandPose === "fist" ? "zooming" : "zoom-paused";
                stateMode = mode;
                return { mode, changed: false, handCount: 2, activeHands: validHands, inGracePeriod: false, gestures, zoomFactor: 1, zoomIgnored: true, pinchRatio: 1, fistRatio: 1, handPose: twoHandPose, twoHandsMidpoint: midpoint, autoRotate: false, autoRotateAmount: 0 };
            }
            twoHandPose = null; twoHandPoseCandidate = null; twoHandPoseFrames = 0; previousFilteredPairDist = null;
            if (hasFreshFrame && pose === "fist" && previousDetailPalm) {
                const dx = Math.max(-0.12, Math.min(0.12, (previousDetailPalm.x - palm.x) * GESTURE_SETTINGS.DETAIL_PAN_SMOOTHING * sampleDt * sensitivityState.pan));
                const dy = Math.max(-0.12, Math.min(0.12, (previousDetailPalm.y - palm.y) * GESTURE_SETTINGS.DETAIL_PAN_SMOOTHING * sampleDt * sensitivityState.pan));
                if (dx || dy) gestures.push({ type: "detail-pan", dx, dy });
            } else if (hasFreshFrame && pose === "open" && previousDetailPalm) {
                const dx = (mirrored ? -1 : 1) * (palm.x - previousDetailPalm.x);
                const dy = palm.y - previousDetailPalm.y;
                const vx = sampleDt > 0.0001 ? dx / sampleDt : 0;
                const screenX = mirrored ? 1 - palm.x : palm.x;
                if (!swipeArmed) {
                    swipeQuietFrames = Math.abs(vx) < GESTURE_SETTINGS.SWIPE_REARM_SPEED && Math.abs(screenX - 0.5) < GESTURE_SETTINGS.SWIPE_REARM_CENTER_RADIUS ? swipeQuietFrames + 1 : 0;
                    if (detailSwipeCooldown <= 0 && swipeQuietFrames >= 3) { swipeArmed = true; swipeQuietFrames = 0; }
                } else if (detailSwipeCooldown <= 0 && Math.abs(vx) >= GESTURE_SETTINGS.SWIPE_VELOCITY_THRESHOLD && Math.abs(dx) > Math.abs(dy) * GESTURE_SETTINGS.DETAIL_PAGE_HORIZONTAL_RATIO) {
                    if (!swipeStartPalm) { swipeStartPalm = { ...previousDetailPalm }; swipeStartTime = currentTime - sampleDt; }
                    const displacement = (mirrored ? -1 : 1) * (palm.x - swipeStartPalm.x);
                    if (Math.abs(displacement) >= GESTURE_SETTINGS.SWIPE_MIN_DISPLACEMENT && currentTime - swipeStartTime <= GESTURE_SETTINGS.SWIPE_MAX_DURATION) {
                        gestures.push({ type: "detail-page", direction: displacement < 0 ? "next" : "prev" });
                        detailSwipeCooldown = GESTURE_SETTINGS.SWIPE_COOLDOWN;
                        swipeArmed = false;
                        swipeQuietFrames = 0;
                        swipeStartPalm = null;
                        detailCloseCooldown = GESTURE_SETTINGS.DETAIL_CLOSE_COOLDOWN;
                    }
                } else if (swipeStartPalm && currentTime - swipeStartTime > GESTURE_SETTINGS.SWIPE_MAX_DURATION) swipeStartPalm = null;
                if (detailCloseCooldown <= 0 && dy >= GESTURE_SETTINGS.DETAIL_CLOSE_MIN_DISPLACEMENT && dy > Math.abs(dx) * GESTURE_SETTINGS.DETAIL_CLOSE_VERTICAL_RATIO) {
                    gestures.push({ type: "detail-close" });
                    detailCloseCooldown = GESTURE_SETTINGS.DETAIL_CLOSE_COOLDOWN;
                }
            }
            if (hasFreshFrame) previousDetailPalm = palm;
            stateMode = pose === "fist" ? "panning" : "rotating";
            return { mode: stateMode, changed: false, handCount: 1, activeHands: [primaryHand], inGracePeriod: false, gestures, zoomFactor: 1, zoomIgnored: true, pinchRatio: 1, fistRatio: fistRatio(primaryHand), handPose: pose, autoRotate: false, autoRotateAmount: 0 };
        }

        // 3. MODO MODELO: Histéresis bidireccional en conteo 1 <-> 2 manos
        // - Entrar a "2 manos" exige TWO_HAND_CONFIRM_FRAMES (~3) frames consecutivos.
        // - Salir de "2 manos" a "1 mano" exige TWO_HAND_EXIT_FRAMES (~4) frames consecutivos.
        let justTransitionedHandCount = false;
        let recoveringFromTwoHandFlicker = false;

        if (validHands.length >= 2) {
            if (!confirmedTwoHands) {
                if (hasFreshFrame) {
                    twoHandCandidateFrames += 1;
                }
                if (twoHandCandidateFrames >= GESTURE_SETTINGS.TWO_HAND_CONFIRM_FRAMES) {
                    confirmedTwoHands = true;
                    justTransitionedHandCount = true;
                    twoHandExitFrames = 0;
                    wasHandLost = false;
                    reentryFramesRemaining = 0;
                    stillHandSeconds = 0;
                    lastSampleHadMotion = true;
                    clearSingleHandReferences();
                    seedTwoHandSession(validHands[0], validHands[1]);
                }
            } else {
                if (twoHandExitFrames > 0) {
                    recoveringFromTwoHandFlicker = true;
                    twoHandExitFrames = 0;
                    resyncTwoHandPairAfterFlicker(validHands[0], validHands[1]);
                }
            }
        } else {
            // Solo 1 mano detectada en este frame
            twoHandCandidateFrames = 0;
            if (confirmedTwoHands) {
                if (hasFreshFrame) {
                    twoHandExitFrames += 1;
                }
                if (twoHandExitFrames >= GESTURE_SETTINGS.TWO_HAND_EXIT_FRAMES) {
                    confirmedTwoHands = false;
                    twoHandExitFrames = 0;
                    justTransitionedHandCount = true;
                    stillHandSeconds = 0;
                    lastSampleHadMotion = true;
                    clearTwoHandReferences();
                    clearSingleHandReferences();
                }
            }
        }

        // 3A. MODO DOS MANOS CONFIRMADO: únicamente ZOOM por movimiento de distancia entre manos
        if (confirmedTwoHands) {
            // Si una mano parpadeó brevemente (< 4 frames), sostener zooming sin salto ni zoom espurio
            if (validHands.length < 2) {
                const changed = stateMode !== "zooming";
                stateMode = twoHandPose === "fist" ? "zooming" : "zoom-paused";
                if (!lastSampleHadMotion) {
                    stillHandSeconds += dt;
                }
                const autoRotate = stillHandSeconds >= autoRotateDelaySec - 1e-9;
                const amt = updateAutoRotateRamp(autoRotate, dt);

                return {
                    mode: stateMode,
                    changed,
                    handCount: 2,
                    activeHands: validHands,
                    inGracePeriod: handLossElapsed <= GESTURE_SETTINGS.HAND_LOSS_GRACE_PERIOD,
                    reentryStabilizing: false,
                    edgeFactor: edgeAttenuationFactor(validHands[0]),
                    rotationX: 0,
                    rotationY: 0,
                    panDeltaX: 0,
                    panDeltaY: 0,
                    zoomFactor: 1,
                    zoomRatio: 1,
                    zoomIgnored: true,
                    pinchRatio: 1.0,
                    fistRatio: 1.0,
                    handPose: twoHandPose,
                    pinchMidpoint: previousMid,
                    pinchNdc: lockedZoomAnchorNdc,
                    twoHandsMidpoint: previousMid,
                    zoomAnchorNdc: lockedZoomAnchorNdc,
                    autoRotate,
                    autoRotateAmount: amt,
                    gestures
                };
            }

            const handA = validHands[0];
            const handB = validHands[1];
            const poseA = classifyHandPose(handA).pose;
            const poseB = classifyHandPose(handB).pose;
            const detectedPairPose = poseA === "open" && poseB === "open" ? "open" : poseA === "fist" && poseB === "fist" ? "fist" : null;
            if (hasFreshFrame && detectedPairPose && detectedPairPose !== twoHandPose) {
                if (twoHandPoseCandidate === detectedPairPose) twoHandPoseFrames++; else { twoHandPoseCandidate = detectedPairPose; twoHandPoseFrames = 1; }
                if (twoHandPoseFrames >= GESTURE_SETTINGS.CLUTCH_CONFIRM_FRAMES) { twoHandPose = detectedPairPose; twoHandPoseCandidate = null; twoHandPoseFrames = 0; clutchReanchor = true; }
            } else if (!detectedPairPose) { twoHandPoseCandidate = null; twoHandPoseFrames = 0; }
            lastActiveZoomHands = [handA, handB];
            const edgeFactor = Math.min(edgeAttenuationFactor(handA), edgeAttenuationFactor(handB));

            const rawMid = twoHandsMidpoint(handA, handB);
            const c1 = palmCenter(handA);
            const c2 = palmCenter(handB);
            const rawPairDist = twoHandStableDistance(handA, handB);
            const rawAvgSize = Math.max(0.04, (palmSize(handA) + palmSize(handB)) * 0.5);

            if (!previousFilteredPairDist) {
                pairDistFilter.reset(rawPairDist);
                previousFilteredPairDist = rawPairDist;
                previousMid = rawMid;
                midFilterX.reset(rawMid.x);
                midFilterY.reset(rawMid.y);
                lockedZoomAnchorNdc = landmarkToNdc(rawMid, { mirrored });
            }

            if (justTransitionedHandCount || recoveringFromTwoHandFlicker || clutchReanchor) {
                if (clutchReanchor) {
                    const d = twoHandStableDistance(handA, handB);
                    pairDistFilter.reset(d); previousFilteredPairDist = d; clutchReanchor = false;
                }
                const mode = twoHandPose === "fist" ? "zooming" : "zoom-paused";
                const changed = stateMode !== mode || justTransitionedHandCount;
                stateMode = mode;
                const amt = updateAutoRotateRamp(false, dt);
                if (justTransitionedHandCount) {
                    seedTwoHandSession(handA, handB);
                    if (twoHandPose === "fist") clutchReanchor = false;
                }
                return {
                    mode: twoHandPose === "fist" ? "zooming" : "zoom-paused",
                    changed,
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
                    handPose: null,
                    pinchMidpoint: rawMid,
                    pinchNdc: lockedZoomAnchorNdc,
                    twoHandsMidpoint: rawMid,
                    zoomAnchorNdc: lockedZoomAnchorNdc,
                    autoRotate: false,
                    autoRotateAmount: amt,
                    gestures
                };
            }

            if (twoHandPose !== "fist") {
                const changed = stateMode !== "zoom-paused";
                stateMode = "zoom-paused";
                resyncTwoHandPairAfterFlicker(handA, handB);
                return { mode: "zoom-paused", changed, handCount: 2, activeHands: [handA, handB], inGracePeriod: false, reentryStabilizing: false, edgeFactor, rotationX: 0, rotationY: 0, panDeltaX: 0, panDeltaY: 0, zoomFactor: 1, zoomRatio: 1, zoomIgnored: true, pinchRatio: 1, fistRatio: 1, handPose: "open", pinchMidpoint: rawMid, pinchNdc: lockedZoomAnchorNdc, twoHandsMidpoint: rawMid, zoomAnchorNdc: lockedZoomAnchorNdc, autoRotate: false, autoRotateAmount: 0, gestures };
            }

            // Suavizar tamaño medio de palma de referencia acotado respecto al tamaño inicial de la sesión;
            // al dividir únicamente el delta de distancia cruda (ΔD / S_suave), cambios en S jamás anulan el zoom.
            if (hasFreshFrame) {
                const baseRef = sessionTwoHandPalmSize > 0 ? sessionTwoHandPalmSize : rawAvgSize;
                const clampedAvgSize = Math.max(baseRef * 0.70, Math.min(baseRef * 1.40, rawAvgSize));
                smoothedTwoHandPalmSize = smoothedTwoHandPalmSize > 0
                    ? smoothValue(smoothedTwoHandPalmSize, clampedAvgSize, 1.5, sampleDt)
                    : rawAvgSize;
            }

            const safePalmRef = Math.max(0.04, smoothedTwoHandPalmSize || rawAvgSize);

            let filteredMid = previousMid || rawMid;
            let filteredPairDist = previousFilteredPairDist ?? rawPairDist;
            let jumpRejected = false;

            if (hasFreshFrame) {
                if (previousMid) {
                    const midJump = Math.hypot(rawMid.x - previousMid.x, rawMid.y - previousMid.y);
                    const distJump = previousFilteredPairDist !== null
                        ? Math.abs(rawPairDist - previousFilteredPairDist)
                        : 0;
                    if (midJump > GESTURE_SETTINGS.MAX_PALM_JUMP * 1.5 || distJump > GESTURE_SETTINGS.MAX_PALM_JUMP * 2.0) {
                        jumpRejected = true;
                        midFilterX.reset(rawMid.x);
                        midFilterY.reset(rawMid.y);
                        pairDistFilter.reset(rawPairDist);
                        filteredMid = { x: rawMid.x, y: rawMid.y };
                        filteredPairDist = rawPairDist;
                    } else {
                        filteredMid = {
                            x: midFilterX.filter(rawMid.x, sampleDt),
                            y: midFilterY.filter(rawMid.y, sampleDt)
                        };
                        filteredPairDist = pairDistFilter.filter(rawPairDist, sampleDt);
                    }
                } else {
                    midFilterX.reset(rawMid.x);
                    midFilterY.reset(rawMid.y);
                    pairDistFilter.reset(rawPairDist);
                    filteredMid = { x: rawMid.x, y: rawMid.y };
                    filteredPairDist = rawPairDist;
                }
            } else {
                filteredMid = { x: midFilterX.value, y: midFilterY.value };
                filteredPairDist = pairDistFilter.value;
            }

            const currentMidNdc = landmarkToNdc(filteredMid, { mirrored });
            if (!lockedZoomAnchorNdc) {
                lockedZoomAnchorNdc = currentMidNdc;
            }

            const changed = stateMode !== "zooming";
            stateMode = "zooming";
            rotationX = 0;
            rotationY = 0;
            panDeltaX = 0;
            panDeltaY = 0;

            let effectiveDelta = 0;
            if (hasFreshFrame && !changed && !jumpRejected && previousFilteredPairDist !== null) {
                // Usa diferencias de la misma señal filtrada; la escala de palma queda fijada
                // al iniciar la sesión para que acercar manos a cámara no cancele el gesto.
                const rawStep = filteredPairDist - previousFilteredPairDist;
                const deltaNorm = Math.max(-GESTURE_SETTINGS.CLUTCH_MAX_DELTA_PER_FRAME, Math.min(GESTURE_SETTINGS.CLUTCH_MAX_DELTA_PER_FRAME, rawStep / safePalmRef));
                const deadZone = GESTURE_SETTINGS.ZOOM_DEAD_ZONE;
                if (Math.abs(deltaNorm) > deadZone) {
                    // Compensación moderada de la latencia del filtro One Euro a 40 Hz.
                    effectiveDelta = (deltaNorm - Math.sign(deltaNorm) * deadZone) * edgeFactor;
                }
            }

            if (hasFreshFrame) {
                previousMid = filteredMid;
                previousFilteredPairDist = filteredPairDist;

                if (effectiveDelta !== 0) {
                    // Actualizar ancla al punto medio actual si veníamos de estar quietos
                    if (!lastSampleHadMotion) {
                        lockedZoomAnchorNdc = currentMidNdc;
                    }
                    stillHandSeconds = 0;
                    lastSampleHadMotion = true;
                } else {
                    lastSampleHadMotion = false;
                }
            }

            if (!lastSampleHadMotion) {
                stillHandSeconds += dt;
            }

            // Separar manos (effectiveDelta > 0) -> zoomFactor < 1 (acercar)
            // Juntar manos (effectiveDelta < 0) -> zoomFactor > 1 (alejar)
            // Manos quietas (effectiveDelta === 0) -> zoomFactor === 1 (zoom detenido)
            const zoomGain = (effectiveDelta < 0
                ? GESTURE_SETTINGS.ZOOM_SENSITIVITY * GESTURE_SETTINGS.ZOOM_OUT_GAIN
                : GESTURE_SETTINGS.ZOOM_SENSITIVITY) * sensitivityState.zoom;
            const zoomExponent = Math.max(-0.35, Math.min(0.35, -effectiveDelta * zoomGain));
            zoomFactor = effectiveDelta === 0 ? 1 : Math.exp(Number.isFinite(zoomExponent) ? zoomExponent : 0);

            const autoRotate = stillHandSeconds >= autoRotateDelaySec - 1e-9;
            const amt = updateAutoRotateRamp(autoRotate, dt);

            return {
                mode: "zooming",
                changed,
                handCount: 2,
                activeHands: [handA, handB],
                inGracePeriod: false,
                reentryStabilizing: false,
                edgeFactor,
                rotationX: 0,
                rotationY: 0,
                panDeltaX: 0,
                panDeltaY: 0,
                zoomFactor,
                zoomRatio: zoomFactor,
                zoomIgnored: effectiveDelta === 0,
                pinchRatio: 1.0,
                fistRatio: 1.0,
                handPose: null,
                pinchMidpoint: filteredMid,
                pinchNdc: lockedZoomAnchorNdc || currentMidNdc,
                twoHandsMidpoint: filteredMid,
                zoomAnchorNdc: lockedZoomAnchorNdc || currentMidNdc,
                autoRotate,
                autoRotateAmount: amt,
                gestures
            };
        }

        // 3B. MODO UNA MANO EN MODELO: Mano abierta -> "rotating", Puño cerrado -> "panning"
        // Si hay una 2da mano aún no confirmada (< 3 frames), seguir la mano más cercana a previousPalm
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
        const currentFistMetric = fistRatio(trackedHand);
        const { pose: activePose, poseChanged } = updateSingleHandPose(trackedHand, hasFreshFrame);
        const targetSingleMode = activePose === "fist" ? "panning" : "rotating";

        // Descartar los primeros REENTRY_SKIP_FRAMES frames tras recuperar una mano perdida
        if (wasHandLost && reentryFramesRemaining > 0) {
            if (hasFreshFrame) {
                reentryFramesRemaining -= 1;
                if (reentryFramesRemaining <= 0) {
                    wasHandLost = false;
                }
            }

            const changed = stateMode !== targetSingleMode;
            stateMode = targetSingleMode;
            palmFilterX.reset(rawPalm.x);
            palmFilterY.reset(rawPalm.y);
            previousPalm = { x: rawPalm.x, y: rawPalm.y };
            stillHandSeconds = 0;
            lastSampleHadMotion = false;
            const amt = updateAutoRotateRamp(false, dt);

            return {
                mode: targetSingleMode,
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
                fistRatio: currentFistMetric,
                handPose: activePose,
                pinchMidpoint: null,
                pinchNdc: null,
                twoHandsMidpoint: null,
                zoomAnchorNdc: null,
                autoRotate: false,
                autoRotateAmount: amt,
                gestures
            };
        }

        // Al cambiar entre puño y mano abierta (o al transicionar desde otro conteo), reiniciar palma sin salto
        const changed = stateMode !== targetSingleMode || justTransitionedHandCount || poseChanged;
        stateMode = targetSingleMode;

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

        zoomFactor = 1;
        rotationX = 0;
        rotationY = 0;
        panDeltaX = 0;
        panDeltaY = 0;

        const activeDeadZone = stateMode === "panning"
            ? GESTURE_SETTINGS.PAN_DEAD_ZONE
            : GESTURE_SETTINGS.ROTATION_DEAD_ZONE;

        let dx = 0;
        let dy = 0;
        if (hasFreshFrame && !changed && !jumpRejected && previousPalm) {
            dx = applyDeadZone(nextPalm.x - previousPalm.x, activeDeadZone);
            dy = applyDeadZone(nextPalm.y - previousPalm.y, activeDeadZone);
        }

        if (hasFreshFrame) {
            previousPalm = nextPalm;
            const hasMotion = dx !== 0 || dy !== 0 || poseChanged;
            if (hasMotion) {
                stillHandSeconds = 0;
                lastSampleHadMotion = true;
            } else {
                lastSampleHadMotion = false;
            }
        }

        if (!lastSampleHadMotion) {
            stillHandSeconds += dt;
        }

        if (stateMode === "panning") {
            const screenDx = (mirrored ? -1 : 1) * dx;
            const screenDy = dy;
            const distanceScale = Number.isFinite(cameraDistance) && cameraDistance > 0
                ? Math.max(0.25, Math.min(4, cameraDistance / GESTURE_SETTINGS.PAN_DISTANCE_REFERENCE))
                : 1;
            panDeltaX = screenDx === 0 ? 0 : screenDx * GESTURE_SETTINGS.PAN_GAIN * sensitivityState.pan * distanceScale * edgeFactor;
            panDeltaY = screenDy === 0 ? 0 : screenDy * GESTURE_SETTINGS.PAN_GAIN * sensitivityState.pan * distanceScale * edgeFactor;
        } else {
            rotationY = dx === 0 ? 0 : -dx * GESTURE_SETTINGS.ROTATION_SENSITIVITY * sensitivityState.rotation * edgeFactor;
            rotationX = dy === 0 ? 0 : dy * GESTURE_SETTINGS.ROTATION_SENSITIVITY * sensitivityState.rotation * edgeFactor;
        }

        const autoRotate = stillHandSeconds >= autoRotateDelaySec - 1e-9;
        const amt = updateAutoRotateRamp(autoRotate, dt);

        return {
            mode: stateMode,
            changed,
            handCount: 1,
            activeHands: [trackedHand],
            inGracePeriod: false,
            reentryStabilizing: false,
            edgeFactor,
            rotationX,
            rotationY,
            panDeltaX,
            panDeltaY,
            zoomFactor: 1,
            zoomRatio: 1,
            zoomIgnored: false,
            pinchRatio: 1.0,
            fistRatio: currentFistMetric,
            handPose: activePose,
            pinchMidpoint: null,
            pinchNdc: null,
            twoHandsMidpoint: null,
            zoomAnchorNdc: null,
            autoRotate,
            autoRotateAmount: amt,
            gestures
        };
    }

    return {
        update,
        setSensitivity,
        getSensitivity,
        setMode,
        getMode,
        reset,
        get mode() {
            return stateMode;
        }
    };
}
