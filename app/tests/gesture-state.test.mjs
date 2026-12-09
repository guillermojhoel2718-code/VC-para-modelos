import assert from "node:assert/strict";
import * as THREE from "three";
import {
    createGestureState,
    createOneEuroFilter,
    palmCenter,
    palmSize,
    twoHandsMidpoint,
    twoHandsNormalizedDistance,
    pinchMidpoint,
    landmarkToNdc,
    edgeAttenuationFactor,
    pinchRatio,
    fistRatio,
    classifyHandPose,
    selectValidHands,
    selectPrimaryHand,
    smoothValue,
    applyDeadZone,
    GESTURE_SETTINGS
} from "../src/gesture-state.js";
import {
    NUM_HANDS,
    DETECTION_INTERVAL_MS,
    MIN_HAND_DETECTION_CONFIDENCE,
    MIN_HAND_PRESENCE_CONFIDENCE,
    MIN_TRACKING_CONFIDENCE,
    ZOOM_MIN_RADIUS_FACTOR,
    ZOOM_MAX_RADIUS_FACTOR,
    PAN_BOUNDS_SCALE,
    resolveMediaPipeAssetUrl,
    computeZoomAnchor,
    applyAnchoredZoomStep,
    applyIncrementalZoomTarget,
    computeZoomStepDistance
} from "../src/hand-controls.js";

/**
 * Helper para generar una mano anatómica configurable con 21 landmarks realistas
 * (incluyendo articulaciones MCP, PIP, DIP y TIP para los 4 dedos + pulgar independiente).
 */
function makeHand({
    wristX = null,
    wristY = null,
    palmX = 0.5,
    palmY = 0.5,
    scale = 1.0,
    pinch = 0.85,
    fist = false,
    fingerStates = null, // Array opcional de 4 elementos: "flexed" | "extended" | "intermediate"
    thumbPos = null,
    handednessScore = undefined,
    categoryName = null
} = {}) {
    const baseWristX = wristX ?? palmX;
    const baseWristY = wristY ?? (palmY + 0.22);
    const wy = palmY + (baseWristY - palmY) * scale;
    const wx = palmX + (baseWristX - palmX) * scale;
    const hand = Array.from({ length: 21 }, () => ({ x: palmX, y: palmY }));

    // Muñeca y nudillos MCP
    hand[0] = { x: wx, y: wy };
    const mcpOffsetsX = [-0.055, 0.0, 0.045, 0.085];
    const mcpOffsetsY = [0.0, 0.0, 0.005, 0.015];
    const chains = [
        [5, 6, 7, 8],
        [9, 10, 11, 12],
        [13, 14, 15, 16],
        [17, 18, 19, 20]
    ];

    const size = Math.hypot(palmX - wx, palmY - wy);

    chains.forEach(([mcpIdx, pipIdx, dipIdx, tipIdx], fIdx) => {
        const mx = palmX + mcpOffsetsX[fIdx] * scale;
        const my = palmY + mcpOffsetsY[fIdx] * scale;
        hand[mcpIdx] = { x: mx, y: my };

        const state = Array.isArray(fingerStates) && fingerStates[fIdx]
            ? fingerStates[fIdx]
            : (fist ? "flexed" : "extended");

        if (state === "flexed") {
            // Dedo doblado hacia la palma: PIP ligeramente arriba del MCP y punta plegada hacia muñeca
            hand[pipIdx] = { x: mx, y: my - size * 0.16 };
            hand[dipIdx] = { x: mx, y: my + size * 0.05 };
            hand[tipIdx] = { x: mx, y: my + size * 0.18 };
        } else if (state === "intermediate") {
            // Zona gris intermedia entre puño (<=0.22) y abierta (>=0.36): radialExt ~ 0.29
            hand[pipIdx] = { x: mx, y: my - size * 0.15 };
            hand[dipIdx] = { x: mx, y: my - size * 0.23 };
            hand[tipIdx] = { x: mx, y: my - size * 0.29 };
        } else {
            // Dedo extendido: falanges alineadas alejándose de la muñeca
            const lenFactor = 0.92 - fIdx * 0.04;
            hand[pipIdx] = { x: mx, y: my - size * 0.35 * lenFactor };
            hand[dipIdx] = { x: mx, y: my - size * 0.65 * lenFactor };
            hand[tipIdx] = { x: mx, y: my - size * 0.95 * lenFactor };
        }
    });

    // Pulgar (1..4) y ajuste de pinch cuando se solicita en modo carrusel
    if (thumbPos) {
        hand[1] = { x: wx - 0.03 * scale, y: wy - 0.05 * scale };
        hand[2] = { x: wx - 0.05 * scale, y: wy - 0.10 * scale };
        hand[3] = { x: (thumbPos.x + wx) * 0.5, y: (thumbPos.y + wy) * 0.5 };
        hand[4] = { x: thumbPos.x, y: thumbPos.y };
    } else if (!fist && !fingerStates && pinch < 0.75) {
        const targetPinchDist = size * pinch;
        const pinchY = palmY - size * 0.45;
        hand[4] = { x: palmX - targetPinchDist * 0.5, y: pinchY };
        hand[6] = { x: palmX - 0.03 * scale, y: palmY - size * 0.25 };
        hand[7] = { x: palmX + targetPinchDist * 0.25, y: palmY - size * 0.36 };
        hand[8] = { x: palmX + targetPinchDist * 0.5, y: pinchY };
    } else {
        hand[1] = { x: palmX - 0.07 * scale, y: palmY + size * 0.55 };
        hand[2] = { x: palmX - 0.10 * scale, y: palmY + size * 0.30 };
        hand[3] = { x: palmX - 0.12 * scale, y: palmY + size * 0.10 };
        hand[4] = fist
            ? { x: palmX - 0.03 * scale, y: palmY + size * 0.12 }
            : { x: palmX - 0.15 * scale, y: palmY - size * 0.15 };
    }

    if (handednessScore !== undefined) {
        hand.handednessScore = handednessScore;
    }
    if (categoryName) hand.categoryName = categoryName;

    return hand;
}

console.log("Iniciando pruebas exhaustivas de gesture-state (1 mano abierta=rotar, 1 mano puño=pan, 2 manos=zoom por movimiento, autorrotación 2s)...");

// -------------------------------------------------------------
// 0. Verificación de constantes expuestas y umbrales de MediaPipe
// -------------------------------------------------------------
assert.equal(NUM_HANDS, 4, "NUM_HANDS en MediaPipe debe permitir filtrar hasta 4 manos");
assert.equal(DETECTION_INTERVAL_MS, 25, "DETECTION_INTERVAL_MS debe ser 25 ms");
assert.ok(
    MIN_HAND_DETECTION_CONFIDENCE >= 0.6 && MIN_HAND_DETECTION_CONFIDENCE <= 0.7,
    "MIN_HAND_DETECTION_CONFIDENCE debe estar entre 0.6 y 0.7"
);
assert.ok(
    MIN_HAND_PRESENCE_CONFIDENCE >= 0.6 && MIN_HAND_PRESENCE_CONFIDENCE <= 0.7,
    "MIN_HAND_PRESENCE_CONFIDENCE debe estar entre 0.6 y 0.7"
);
assert.ok(
    MIN_TRACKING_CONFIDENCE >= 0.6 && MIN_TRACKING_CONFIDENCE <= 0.7,
    "MIN_TRACKING_CONFIDENCE debe estar entre 0.6 y 0.7"
);
assert.equal(GESTURE_SETTINGS.AUTO_ROTATE_DELAY_MS, 2000, "AUTO_ROTATE_DELAY_MS debe ser 2000 ms");
assert.equal(GESTURE_SETTINGS.AUTO_ROTATE_DELAY, 2.0, "AUTO_ROTATE_DELAY debe ser 2.0 s");
assert.equal(GESTURE_SETTINGS.AUTO_ROTATE_SPEED, 0.6, "AUTO_ROTATE_SPEED debe exponerse para AG-02");
assert.equal(GESTURE_SETTINGS.ROTATION_SENSITIVITY, 7.8);
assert.equal(GESTURE_SETTINGS.PAN_SENSITIVITY, 2.7);
assert.equal(GESTURE_SETTINGS.TWO_HAND_CONFIRM_FRAMES, 3, "Entrada a 2 manos requiere 3 frames");
assert.equal(GESTURE_SETTINGS.TWO_HAND_EXIT_FRAMES, 4, "Salida de 2 manos a 1 mano requiere 4 frames");
assert.equal(GESTURE_SETTINGS.DUPLICATE_PALM_DISTANCE, 0.08, "Umbral de palma duplicada debe ser 0.08");
assert.equal(ZOOM_MIN_RADIUS_FACTOR, 0.002);
assert.equal(ZOOM_MAX_RADIUS_FACTOR, 4.0);
assert.equal(PAN_BOUNDS_SCALE, 1.5);

// La sensibilidad dinámica escala rotación, pan y zoom manteniendo factores finitos.
const rotationBase = createGestureState();
const rotationScaled = createGestureState({ sensitivity: { rotation: 2, pan: 1, zoom: 1 } });
const rHands0 = [makeHand({ palmX: 0.50 })];
const rHands1 = [makeHand({ palmX: 0.60 })];
rotationBase.update({ hands: rHands0, deltaSeconds: 0.025 });
rotationScaled.update({ hands: rHands0, deltaSeconds: 0.025 });
const rBase = rotationBase.update({ hands: rHands1, deltaSeconds: 0.025 });
const rScaled = rotationScaled.update({ hands: rHands1, deltaSeconds: 0.025 });
assert.ok(Math.abs(rScaled.rotationY - rBase.rotationY * 2) < 1e-9);
assert.deepEqual(rotationScaled.setSensitivity({ rotation: 1, pan: 1, zoom: 1 }), { zoom: 1, pan: 1, rotation: 1 });
assert.deepEqual(rotationScaled.getSensitivity(), { zoom: 1, pan: 1, rotation: 1 });

const makeSingleMotion = (pose, scaleFactor) => {
    const g = createGestureState({ sensitivity: { pan: scaleFactor, rotation: scaleFactor, zoom: scaleFactor } });
    g.update({ hands: [makeHand({ palmX: 0.4, fist: pose === "fist" })], cameraDistance: 40, deltaSeconds: 0.025 });
    for (let i = 1; i <= 3; i++) g.update({ hands: [makeHand({ palmX: 0.4, fist: pose === "fist" })], cameraDistance: 40, deltaSeconds: 0.025 });
    return g.update({ hands: [makeHand({ palmX: 0.48, fist: pose === "fist" })], cameraDistance: 40, deltaSeconds: 0.025 });
};
const pBase = makeSingleMotion("fist", 1);
const pScaled = makeSingleMotion("fist", 2);
assert.ok(Math.abs(pScaled.panDeltaX - pBase.panDeltaX * 2) < 1e-9);
const rrBase = makeSingleMotion("open", 1);
const rrScaled = makeSingleMotion("open", 2);
assert.ok(Math.abs(rrScaled.rotationY - rrBase.rotationY * 2) < 1e-9);

function measureScaledZoom(zoom) {
    const g = createGestureState({ sensitivity: { zoom, pan: 1, rotation: 1 } });
    let output;
    for (let i = 0; i < 5; i++) output = g.update({ hands: [makeHand({ palmX: 0.41, fist: true }), makeHand({ palmX: 0.59, fist: true })], deltaSeconds: 0.025 });
    for (let i = 1; i <= 8; i++) {
        const spread = i * 0.012;
        output = g.update({ hands: [makeHand({ palmX: 0.41 - spread, fist: true }), makeHand({ palmX: 0.59 + spread, fist: true })], deltaSeconds: 0.025 });
    }
    return output.zoomFactor;
}
const zBase = measureScaledZoom(1);
const zScaled = measureScaledZoom(2);
assert.ok(zScaled < zBase && Number.isFinite(zScaled) && zScaled > 0.65, "Mayor sensibilidad debe escalar el zoom sin exceder el límite por frame");

const resolvedWasm = resolveMediaPipeAssetUrl("mediapipe/wasm", { stripTrailingSlash: true });
assert.ok(resolvedWasm.endsWith("mediapipe/wasm") && !resolvedWasm.endsWith("/"));

// -------------------------------------------------------------
// 1. Clasificación robusta puño vs abierta (3 de 4 dedos, ignora pulgar, zona intermedia e histéresis)
// -------------------------------------------------------------
console.log("1. Probando clasificación puño vs abierta (curvatura de 4 dedos, pulgar ignorado e histéresis)...");

// Pulgar en posiciones extremas NO altera la decisión
const openThumbCurled = makeHand({ fist: false, thumbPos: { x: 0.50, y: 0.55 } });
const fistThumbExtended = makeHand({ fist: true, thumbPos: { x: 0.25, y: 0.20 } });
assert.equal(classifyHandPose(openThumbCurled).pose, "open", "Mano abierta con pulgar doblado sigue siendo open");
assert.equal(classifyHandPose(fistThumbExtended).pose, "fist", "Puño con pulgar extendido sigue siendo fist (pulgar ignorado)");

// Regla 3 de 4 dedos
const threeFlexedOneOpen = makeHand({ fingerStates: ["flexed", "flexed", "flexed", "extended"] });
const threeOpenOneFlexed = makeHand({ fingerStates: ["extended", "extended", "extended", "flexed"] });
const twoAndTwo = makeHand({ fingerStates: ["flexed", "flexed", "extended", "extended"] });
const allIntermediate = makeHand({ fingerStates: ["intermediate", "intermediate", "intermediate", "intermediate"] });

assert.equal(classifyHandPose(threeFlexedOneOpen).pose, "fist", "3 de 4 dedos flexionados debe clasificarse como puño");
assert.equal(classifyHandPose(threeOpenOneFlexed).pose, "open", "3 de 4 dedos extendidos debe clasificarse como abierta");
assert.equal(classifyHandPose(twoAndTwo).pose, "intermediate", "2 flexionados y 2 extendidos debe ser zona intermedia");
assert.equal(classifyHandPose(allIntermediate).pose, "intermediate", "Curvatura intermedia debe mantenerse en zona intermedia");

// 1 mano abierta + mover -> rotar; zona intermedia mantiene estado; 3 frames para cambiar a puño -> pan sin salto
const poseGesture = createGestureState({ mirrored: true });
let state = poseGesture.update({ hands: [makeHand({ palmX: 0.50, fist: false })], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating", "1 mano abierta inicia en rotating");
assert.equal(state.rotationY, 0);

state = poseGesture.update({ hands: [makeHand({ palmX: 0.54, fist: false })], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating");
assert.ok(Math.abs(state.rotationY) > 0, "Mover 1 mano abierta debe rotar");
assert.equal(state.panDeltaX, 0);

// Zona intermedia durante varios frames -> mantiene rotating
for (let i = 1; i <= 5; i++) {
    state = poseGesture.update({
        hands: [makeHand({ palmX: 0.54 + i * 0.01, fingerStates: ["intermediate", "intermediate", "flexed", "extended"] })],
        deltaSeconds: 0.025
    });
    assert.equal(state.mode, "rotating", "Zona intermedia debe conservar el estado previo (rotating)");
}

// Cerrar a puño: requiere 3 frames consecutivos y reinicia referencia de palma sin salto
const f1 = poseGesture.update({ hands: [makeHand({ palmX: 0.60, fist: true })], deltaSeconds: 0.025 });
const f2 = poseGesture.update({ hands: [makeHand({ palmX: 0.61, fist: true })], deltaSeconds: 0.025 });
assert.equal(f1.mode, "rotating", "Frame 1 de puño aún no conmuta (histéresis 3 frames)");
assert.equal(f2.mode, "rotating", "Frame 2 de puño aún no conmuta");

// En el 3er frame conmuta a panning, incluso si la palma se desplazó al cerrar los dedos -> CERO salto
const f3 = poseGesture.update({ hands: [makeHand({ palmX: 0.68, palmY: 0.53, fist: true })], deltaSeconds: 0.025 });
assert.equal(f3.mode, "panning", "Frame 3 de puño debe conmutar a panning");
assert.equal(f3.changed, true);
assert.equal(f3.panDeltaX, 0, "Al conmutar abierta -> puño debe reiniciar referencia sin salto en panDeltaX");
assert.equal(f3.panDeltaY, 0, "Al conmutar abierta -> puño debe reiniciar referencia sin salto en panDeltaY");
assert.equal(f3.rotationY, 0);

// Mover el puño -> desplaza (pan) dentro de la caja 1.5x
const panMove = poseGesture.update({
    hands: [makeHand({ palmX: 0.72, palmY: 0.50, fist: true })],
    deltaSeconds: 0.025
});
assert.equal(panMove.mode, "panning");
assert.ok(Math.abs(panMove.panDeltaX) > 0, "Mover 1 mano cerrada (puño) en X genera panDeltaX");
assert.ok(Math.abs(panMove.panDeltaY) > 0, "Mover 1 mano cerrada (puño) en Y genera panDeltaY");
assert.equal(panMove.rotationX, 0);
assert.equal(panMove.rotationY, 0);
assert.equal(panMove.zoomFactor, 1);

// Zona intermedia estando en puño -> mantiene panning
for (let i = 1; i <= 4; i++) {
    state = poseGesture.update({
        hands: [makeHand({ palmX: 0.72 + i * 0.01, fingerStates: ["intermediate", "intermediate", "intermediate", "flexed"] })],
        deltaSeconds: 0.025
    });
    assert.equal(state.mode, "panning", "Zona intermedia desde puño debe conservar panning");
}

// Volver a abrir la mano: requiere 3 frames y reinicia palma sin salto
poseGesture.update({ hands: [makeHand({ palmX: 0.76, fist: false })], deltaSeconds: 0.025 });
poseGesture.update({ hands: [makeHand({ palmX: 0.76, fist: false })], deltaSeconds: 0.025 });
const backToOpen = poseGesture.update({ hands: [makeHand({ palmX: 0.65, fist: false })], deltaSeconds: 0.025 });
assert.equal(backToOpen.mode, "rotating", "Tras 3 frames abierta regresa a rotating");
assert.equal(backToOpen.rotationY, 0, "Sin salto en rotationY al cambiar puño -> abierta");
assert.equal(backToOpen.panDeltaX, 0);

// Verificar restricción 3D en caja límite 1.5x para pan con puño
const panCam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 1000);
panCam.position.set(0, 10, 50);
const panTarget = new THREE.Vector3(0, 10, 0);
panCam.lookAt(panTarget);
const minPan = new THREE.Vector3(-15, -5, -15);
const maxPan = new THREE.Vector3(15, 25, 15);
for (let i = 0; i < 30; i++) {
    const dist = panCam.position.distanceTo(panTarget);
    const factor = 1 - Math.exp(-GESTURE_SETTINGS.PAN_SMOOTHING * 0.05);
    const panSpeed = dist * factor;
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(panCam.quaternion).normalize();
    const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(panCam.quaternion).normalize();
    const deltaWorld = new THREE.Vector3()
        .addScaledVector(camRight, -3.5 * panSpeed)
        .addScaledVector(camUp, 3.5 * panSpeed);
    const oldT = panTarget.clone();
    const newT = oldT.clone().add(deltaWorld).clamp(minPan, maxPan);
    panCam.position.add(newT.clone().sub(oldT));
    panTarget.copy(newT);
}
assert.ok(panTarget.x >= minPan.x - 1e-5 && panTarget.x <= maxPan.x + 1e-5, "Pan restringido a caja 1.5x en X");
assert.ok(panTarget.y >= minPan.y - 1e-5 && panTarget.y <= maxPan.y + 1e-5, "Pan restringido a caja 1.5x en Y");

// -------------------------------------------------------------
// 2. Filtrado de manos duplicadas (< 0.08) y score de handedness bajo
// -------------------------------------------------------------
console.log("2. Probando filtrado de manos duplicadas (< 0.08) y bajo score de handedness...");

const realHandA = makeHand({ palmX: 0.45, palmY: 0.50 });
const duplicateOnSameHand = makeHand({ palmX: 0.49, palmY: 0.52 }); // Distancia ~0.045 < 0.08
const deduped = selectValidHands([realHandA, duplicateOnSameHand]);
assert.equal(deduped.length, 1, "Dos detecciones con palmas a < 0.08 deben filtrarse como la misma mano");

const lowConfidenceSecond = makeHand({ palmX: 0.78, palmY: 0.50 });
const filteredByHandedness = selectValidHands(
    [realHandA, lowConfidenceSecond],
    { handednesses: [[{ score: 0.92 }], [{ score: 0.42 }]] }
);
assert.equal(filteredByHandedness.length, 1, "Mano con score de handedness bajo (0.42 < 0.60) debe descartarse");

// Incluso si aparecen duplicados durante 10 frames seguidos, nunca entra a modo 2 manos
const dupGesture = createGestureState({ mirrored: true });
for (let i = 0; i < 8; i++) {
    state = dupGesture.update({
        hands: [
            makeHand({ palmX: 0.45 + i * 0.005, palmY: 0.50 }),
            makeHand({ palmX: 0.49 + i * 0.005, palmY: 0.51 })
        ],
        deltaSeconds: 0.025
    });
    assert.equal(state.handCount, 1, "Mano duplicada jamás debe activar conteo de 2 manos");
    assert.equal(state.mode, "rotating");
}

// -------------------------------------------------------------
// 3. Histéresis bidireccional en conteo 1 <-> 2 manos (3 frames entrar, 4 frames salir, sin saltos)
// -------------------------------------------------------------
console.log("3. Probando histéresis bidireccional 1 <-> 2 manos (3 entrada / 4 salida)...");
const countGesture = createGestureState({ mirrored: true });
countGesture.update({ hands: [makeHand({ palmX: 0.30 })], deltaSeconds: 0.025 });
countGesture.update({ hands: [makeHand({ palmX: 0.33 })], deltaSeconds: 0.025 });

const left2 = makeHand({ palmX: 0.33, palmY: 0.50, fist: true });
const right2 = makeHand({ palmX: 0.72, palmY: 0.50, fist: true });

// Frames 1 y 2 con segunda mano -> sigue en 1 mano
assert.equal(countGesture.update({ hands: [left2, right2], deltaSeconds: 0.025 }).handCount, 1);
assert.equal(countGesture.update({ hands: [left2, right2], deltaSeconds: 0.025 }).handCount, 1);

// Frame 3 -> entra a 2 manos sin salto
const enter2 = countGesture.update({ hands: [left2, right2], deltaSeconds: 0.025 });
assert.equal(enter2.handCount, 2, "Al 3er frame entra a 2 manos");
assert.equal(enter2.mode, "zoom-paused", "El zoom espera 3 frames de confirmaci?n de los dos pu?os");
assert.equal(countGesture.update({ hands: [left2, right2], deltaSeconds: 0.025 }).mode, "zoom-paused");
const fistEngaged = countGesture.update({ hands: [left2, right2], deltaSeconds: 0.025 });
assert.equal(fistEngaged.mode, "zooming");
assert.equal(fistEngaged.zoomFactor, 1, "El acople inicial no debe producir salto");
assert.equal(enter2.rotationY, 0);
assert.equal(enter2.panDeltaX, 0);

// Parpadeo breve perdiendo 1 mano durante 3 frames (< 4 frames requeridos para salir) -> se mantiene en zooming
for (let f = 1; f <= 3; f++) {
    const flickerState = countGesture.update({ hands: [right2], deltaSeconds: 0.025 });
    assert.equal(flickerState.mode, "zooming", `Frame ${f}/3 de parpadeo debe mantenerse en zooming sin caer a 1 mano`);
    assert.equal(flickerState.handCount, 2);
    assert.equal(flickerState.zoomFactor, 1, "Durante parpadeo el zoom se mantiene estable");
}

// Reaparece la 2da mano en una posición distinta tras el parpadeo -> resincroniza sin salto
const recover2 = countGesture.update({
    hands: [makeHand({ palmX: 0.25, palmY: 0.50, fist: true }), makeHand({ palmX: 0.78, palmY: 0.50, fist: true })],
    deltaSeconds: 0.025
});
assert.equal(recover2.mode, "zooming");
assert.equal(recover2.zoomFactor, 1, "Reaparición antes de 4 frames no debe provocar salto de zoom");

// Ahora sí: retirar 1 mano durante 4 frames consecutivos -> sale a 1 mano sin salto
assert.equal(countGesture.update({ hands: [right2], deltaSeconds: 0.025 }).mode, "zooming"); // 1
assert.equal(countGesture.update({ hands: [right2], deltaSeconds: 0.025 }).mode, "zooming"); // 2
assert.equal(countGesture.update({ hands: [right2], deltaSeconds: 0.025 }).mode, "zooming"); // 3
const exitTo1 = countGesture.update({ hands: [right2], deltaSeconds: 0.025 }); // 4 -> sale a 1 mano
assert.equal(exitTo1.handCount, 1, "Al 4to frame consecutivo con 1 mano debe transicionar a 1 mano");
assert.equal(exitTo1.mode, "panning", "El pu?o restante conserva el control de desplazamiento");
assert.equal(exitTo1.rotationX, 0, "Sin salto en rotationX al salir 2 -> 1");
assert.equal(exitTo1.rotationY, 0, "Sin salto en rotationY al salir 2 -> 1");
assert.equal(exitTo1.panDeltaX, 0);
assert.equal(exitTo1.zoomFactor, 1);

// -------------------------------------------------------------
// 4. Zoom a 2 manos por MOVIMIENTO: separar acerca (~2.5x juntas->hombros), juntar aleja, quieto se detiene, CERO pan a 2 manos
// -------------------------------------------------------------
console.log("4. Probando zoom por movimiento (separar acerca ~2.5x, juntar aleja, quieto se detiene, sin pan a 2 manos)...");
const zoomGesture = createGestureState({ mirrored: true });
const startL = makeHand({ palmX: 0.41, palmY: 0.50 , fist: true });
const startR = makeHand({ palmX: 0.59, palmY: 0.50 , fist: true }); // Juntas: dist = 0.18

zoomGesture.update({ hands: [startL, startR], deltaSeconds: 0.025 });
zoomGesture.update({ hands: [startL, startR], deltaSeconds: 0.025 });
zoomGesture.update({ hands: [startL, startR], deltaSeconds: 0.025 });
zoomGesture.update({ hands: [startL, startR], deltaSeconds: 0.025 });
zoomGesture.update({ hands: [startL, startR], deltaSeconds: 0.025 });

// Separar manos de juntas (0.18) a ~hombros (0.23..0.77 -> dist = 0.54) a lo largo de 16 frames
let cumulativeFactor = 1.0;
let virtualTargetDist = 40.0;
for (let i = 1; i <= 16; i++) {
    const t = i / 16;
    const spread = t * 0.18; // cada mano se abre 0.18 -> dist pasa de 0.18 a 0.54
    state = zoomGesture.update({
        hands: [
            makeHand({ palmX: 0.41 - spread, palmY: 0.50 , fist: true }),
            makeHand({ palmX: 0.59 + spread, palmY: 0.50 , fist: true })
        ],
        deltaSeconds: 0.025
    });
    assert.equal(state.mode, "zooming");
    assert.equal(state.panDeltaX, 0, "Nunca hay pan con 2 manos");
    assert.equal(state.panDeltaY, 0, "Nunca hay pan con 2 manos");
    cumulativeFactor *= state.zoomFactor;
    virtualTargetDist = applyIncrementalZoomTarget({
        targetDistance: virtualTargetDist,
        zoomFactor: state.zoomFactor,
        minDistance: 5,
        maxDistance: 200
    });
}
// Asentar 3 frames finales con manos quietas en hombros
for (let i = 0; i < 3; i++) {
    state = zoomGesture.update({
        hands: [
            makeHand({ palmX: 0.23, palmY: 0.50 , fist: true }),
            makeHand({ palmX: 0.77, palmY: 0.50 , fist: true })
        ],
        deltaSeconds: 0.025
    });
    cumulativeFactor *= state.zoomFactor;
    virtualTargetDist = applyIncrementalZoomTarget({
        targetDistance: virtualTargetDist,
        zoomFactor: state.zoomFactor,
        minDistance: 5,
        maxDistance: 200
    });
}

const approachRatio = 1 / cumulativeFactor;
assert.ok(
    approachRatio >= 1.9 && approachRatio <= 3.1,
    `Separar manos de juntas a ~hombros debe acercar ~2.5x (obtenido: ${approachRatio.toFixed(2)}x)`
);
assert.ok(virtualTargetDist < 22, "La distancia objetivo acumulada debe haberse acercado y conservarse");

// Manos quietas en la posición abierta -> el zoom se DETIENE (zoomFactor === 1) y NO regresa a 40
const distWhenStopped = virtualTargetDist;
for (let i = 0; i < 8; i++) {
    state = zoomGesture.update({
        hands: [
            makeHand({ palmX: 0.23, palmY: 0.50 , fist: true }),
            makeHand({ palmX: 0.77, palmY: 0.50 , fist: true })
        ],
        deltaSeconds: 0.025
    });
    assert.equal(state.zoomFactor, 1, "Con manos quietas el zoom debe detenerse por completo (zoomFactor = 1)");
    virtualTargetDist = applyIncrementalZoomTarget({
        targetDistance: virtualTargetDist,
        zoomFactor: state.zoomFactor,
        minDistance: 5,
        maxDistance: 200
    });
}
assert.equal(virtualTargetDist, distWhenStopped, "Al quedar las manos quietas la cámara mantiene el nivel de zoom alcanzado");

// Mover ambas manos juntas lateralmente manteniendo separación fija -> NO hay pan a 2 manos y zoom sigue quieto
for (let i = 1; i <= 6; i++) {
    const shiftX = i * 0.02;
    state = zoomGesture.update({
        hands: [
            makeHand({ palmX: 0.23 + shiftX, palmY: 0.50 + shiftX * 0.5 , fist: true }),
            makeHand({ palmX: 0.77 + shiftX, palmY: 0.50 + shiftX * 0.5 , fist: true })
        ],
        deltaSeconds: 0.025
    });
    assert.equal(state.mode, "zooming", "Mover 2 manos juntas ya NO cambia a panning");
    assert.equal(state.panDeltaX, 0, "panDeltaX debe ser 0 con 2 manos");
    assert.equal(state.panDeltaY, 0, "panDeltaY debe ser 0 con 2 manos");
    assert.equal(state.zoomFactor, 1, "Traslación paralela sin cambiar distancia entre palmas no debe hacer zoom");
}

// Juntar las manos -> aleja (zoomFactor > 1)
let zoomOutCumulative = 1.0;
for (let i = 1; i <= 12; i++) {
    const closeIn = (i / 12) * 0.16;
    state = zoomGesture.update({
        hands: [
            makeHand({ palmX: 0.35 + closeIn, palmY: 0.56 , fist: true }),
            makeHand({ palmX: 0.89 - closeIn, palmY: 0.56 , fist: true })
        ],
        deltaSeconds: 0.025
    });
    zoomOutCumulative *= state.zoomFactor;
}
assert.ok(zoomOutCumulative > 1.6, `Juntar las manos debe alejar con factor acumulado > 1 (obtenido: ${zoomOutCumulative.toFixed(2)})`);

// Dos palmas abiertas pausan; al cerrar ambos pu?os se reancla y el zoom retoma sin salto.
const clutchGesture = createGestureState();
const openPair = [makeHand({ palmX: 0.35 }), makeHand({ palmX: 0.65 })];
for (let i = 0; i < 3; i++) state = clutchGesture.update({ hands: openPair, deltaSeconds: 0.025 });
assert.equal(state.mode, "zoom-paused", "Dos palmas abiertas ponen el zoom en pausa");
const fistPair = [makeHand({ palmX: 0.35, fist: true }), makeHand({ palmX: 0.65, fist: true })];
for (let i = 0; i < 3; i++) state = clutchGesture.update({ hands: fistPair, deltaSeconds: 0.025 });
assert.equal(state.mode, "zooming", "Dos pu?os cierran el embrague del zoom");
assert.equal(state.zoomFactor, 1, "El reanclaje al cerrar los pu?os no provoca salto");
const detailClutch = createGestureState({ initialMode: "detail" });
for (let i = 0; i < 3; i++) state = detailClutch.update({ hands: openPair, deltaSeconds: 0.025, mode: "detail" });
assert.equal(state.mode, "zoom-paused", "Dos palmas pausan el zoom del detalle");
for (let i = 0; i < 3; i++) state = detailClutch.update({ hands: fistPair, deltaSeconds: 0.025, mode: "detail" });
assert.equal(state.mode, "zooming", "Dos pu?os enganchan el zoom del detalle");
assert.equal(state.gestures.length, 0, "Reanclar el zoom del detalle no emite zoom espurio");

// -------------------------------------------------------------
// 5. Independencia del tamaño de palma y no-cancelación al acercar manos a cámara
// -------------------------------------------------------------
console.log("5. Probando independencia de distancia a cámara y no-cancelación por crecimiento de palma...");

function measureZoomRun({ scaleStart, scaleEnd, distStart, distEnd }) {
    const g = createGestureState({ mirrored: true });
    const h0L = makeHand({ palmX: 0.5 - distStart * 0.5, scale: scaleStart , fist: true });
    const h0R = makeHand({ palmX: 0.5 + distStart * 0.5, scale: scaleStart , fist: true });
    g.update({ hands: [h0L, h0R], deltaSeconds: 0.025 });
    g.update({ hands: [h0L, h0R], deltaSeconds: 0.025 });
    g.update({ hands: [h0L, h0R], deltaSeconds: 0.025 });

    let totalFactor = 1.0;
    for (let i = 1; i <= 14; i++) {
        const u = i / 14;
        const d = distStart + (distEnd - distStart) * u;
        const s = scaleStart + (scaleEnd - scaleStart) * u;
        const st = g.update({
            hands: [
                makeHand({ palmX: 0.5 - d * 0.5, scale: s , fist: true }),
                makeHand({ palmX: 0.5 + d * 0.5, scale: s , fist: true })
            ],
            deltaSeconds: 0.025
        });
        totalFactor *= st.zoomFactor;
    }
    return totalFactor;
}

const nearUserFactor = measureZoomRun({ scaleStart: 1.0, scaleEnd: 1.0, distStart: 0.20, distEnd: 0.56 });
const farUserFactor = measureZoomRun({ scaleStart: 0.5, scaleEnd: 0.5, distStart: 0.10, distEnd: 0.28 });
assert.ok(
    Math.abs(nearUserFactor - farUserFactor) < 0.06,
    `Misma apertura proporcional lejos (${farUserFactor.toFixed(3)}) vs cerca (${nearUserFactor.toFixed(3)}) debe producir el mismo zoom`
);

// Caso crítico reportado: ambas manos aumentan su tamaño de palma un +45% (se acercan a cámara) mientras se separan
const growingPalmFactor = measureZoomRun({ scaleStart: 0.8, scaleEnd: 1.25, distStart: 0.20, distEnd: 0.46 });
assert.ok(
    growingPalmFactor < 0.62,
    `El crecimiento del tamaño de palma NO debe cancelar el zoom de acercamiento (factor=${growingPalmFactor.toFixed(3)})`
);

// -------------------------------------------------------------
// 6. Límites 0.35x–4.0x con frenado suave y ancla Raycaster en el punto medio
// -------------------------------------------------------------
console.log("6. Probando límites 0.35x–4.0x con frenado suave y ancla Raycaster...");
const modelRadius = 20;
const minLim = modelRadius * ZOOM_MIN_RADIUS_FACTOR; // 7.0
const maxLim = modelRadius * ZOOM_MAX_RADIUS_FACTOR; // 80.0

let targetD = 22;
let stepMidRange = 0;
let stepNearMin = 0;
for (let i = 0; i < 60; i++) {
    const nextD = applyIncrementalZoomTarget({
        targetDistance: targetD,
        zoomFactor: 0.88,
        minDistance: minLim,
        maxDistance: maxLim
    });
    const ratio = nextD / targetD;
    if (i === 0) stepMidRange = 1 - ratio;
    if (targetD < minLim + (maxLim - minLim) * 0.08 && stepNearMin === 0) {
        stepNearMin = 1 - ratio;
    }
    targetD = nextD;
}
assert.ok(targetD >= minLim - 1e-6, "Nunca cruza el límite mínimo 0.35x");
assert.ok(stepNearMin < stepMidRange, "Frenado suave activo cerca del límite mínimo");

for (let i = 0; i < 80; i++) {
    targetD = applyIncrementalZoomTarget({
        targetDistance: targetD,
        zoomFactor: 1.18,
        minDistance: minLim,
        maxDistance: maxLim
    });
}
assert.ok(targetD <= maxLim + 1e-6, "Nunca cruza el límite máximo 4.0x");

const zoomCam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 1000);
zoomCam.position.set(0, 15, 40);
const zoomTarget = new THREE.Vector3(0, 0, 0);
zoomCam.lookAt(zoomTarget);
zoomCam.updateProjectionMatrix();
zoomCam.updateMatrixWorld();

const sceneModel = new THREE.Group();
const offCenterWing = new THREE.Mesh(new THREE.BoxGeometry(8, 6, 8), new THREE.MeshBasicMaterial());
offCenterWing.position.set(10, 3, 0);
sceneModel.add(offCenterWing);
sceneModel.updateMatrixWorld(true);

const projectedWingNdc = new THREE.Vector3(10, 3, 0).project(zoomCam);
const modelAnchorRes = computeZoomAnchor({
    ndc: { x: projectedWingNdc.x, y: projectedWingNdc.y },
    camera: zoomCam,
    target: zoomTarget,
    object: sceneModel
});
assert.equal(modelAnchorRes.source, "model");
assert.equal(
    applyAnchoredZoomStep({
        camera: zoomCam,
        target: zoomTarget,
        anchor: modelAnchorRes.point,
        nextDistance: zoomCam.position.distanceTo(zoomTarget) * 0.5,
        minPan: new THREE.Vector3(-18, -2, -18),
        maxPan: new THREE.Vector3(18, 20, 18)
    }),
    true
);
assert.ok(zoomTarget.x > 4.0, "El zoom se dirige hacia el punto medio anclado por Raycaster");

// -------------------------------------------------------------
// 7. Gracia de 300 ms, descarte de 2 frames al reaparecer y autorrotación a 2 s (sin mano y con mano quieta)
// -------------------------------------------------------------
console.log("7. Probando gracia 300 ms, reentrada de 2 frames y autorrotación a 2 s (sin mano y con mano quieta)...");
const autoGesture = createGestureState({ mirrored: true });
autoGesture.update({ hands: [makeHand({ palmX: 0.30 })], deltaSeconds: 0.025 });
autoGesture.update({ hands: [makeHand({ palmX: 0.35 })], deltaSeconds: 0.025 });

// Gracia de 300 ms al perder la mano
for (let i = 0; i < 5; i++) {
    state = autoGesture.update({ hands: [], deltaSeconds: 0.05 });
    assert.equal(state.inGracePeriod, true);
    assert.equal(state.autoRotate, false);
}

// Reentrada: descarta 2 frames sin salto
const re1 = autoGesture.update({ hands: [makeHand({ palmX: 0.38 })], deltaSeconds: 0.025 });
const re2 = autoGesture.update({ hands: [makeHand({ palmX: 0.40 })], deltaSeconds: 0.025 });
const re3 = autoGesture.update({ hands: [makeHand({ palmX: 0.43 })], deltaSeconds: 0.025 });
assert.equal(re1.reentryStabilizing, true);
assert.equal(re1.rotationY, 0);
assert.equal(re2.reentryStabilizing, true);
assert.equal(re2.rotationY, 0);
assert.equal(re3.reentryStabilizing, false);
assert.ok(Math.abs(re3.rotationY) > 0);

// Caso A: Autorrotación a los 2 s SIN mano (después de los 300 ms de gracia)
state = autoGesture.update({ hands: [], deltaSeconds: 0.35 }); // Supera gracia de 300 ms
assert.equal(state.inGracePeriod, false);
assert.equal(state.autoRotate, false);

for (let i = 0; i < 19; i++) {
    state = autoGesture.update({ hands: [], deltaSeconds: 0.1 }); // 1.9 s < 2.0 s
}
assert.equal(state.autoRotate, false, "A los 1.9 s sin mano aún no debe autorrotar");

state = autoGesture.update({ hands: [], deltaSeconds: 0.15 }); // 2.05 s >= 2.0 s
assert.equal(state.autoRotate, true, "A los 2.0 s sin mano debe activarse autoRotate");

// Caso B: Autorrotación a los 2 s CON MANO VISIBLE PERO QUIETA (bajo zona muerta)
const stillHand = makeHand({ palmX: 0.50, palmY: 0.50, fist: false });
// Estabilizar tras reentrada y hacer un movimiento inicial
autoGesture.update({ hands: [stillHand], deltaSeconds: 0.025 });
autoGesture.update({ hands: [stillHand], deltaSeconds: 0.025 });
state = autoGesture.update({ hands: [makeHand({ palmX: 0.55, palmY: 0.50 })], deltaSeconds: 0.025 });
assert.equal(state.autoRotate, false, "Al mover la mano se detiene inmediatamente la autorrotación");

// Mantener la mano visible con microtemblor inferior a la zona muerta durante 2.05 s
for (let i = 0; i < 19; i++) {
    const microJitter = (i % 2 === 0 ? 0.0004 : -0.0004);
    state = autoGesture.update({
        hands: [makeHand({ palmX: 0.55 + microJitter, palmY: 0.50 })],
        deltaSeconds: 0.1
    });
}
assert.equal(state.autoRotate, false, "A los 1.9 s con mano quieta aún no debe autorrotar");

for (let i = 0; i < 3; i++) {
    state = autoGesture.update({
        hands: [makeHand({ palmX: 0.55, palmY: 0.50 })],
        deltaSeconds: 0.1
    });
}
assert.equal(state.autoRotate, true, "A los 2.0 s con mano visible pero quieta debe activarse autoRotate");
assert.ok(state.autoRotateAmount > 0.3, "La rampa de autorrotación debe subir suavemente");

// Cualquier gesto detiene autoRotate al instante con rampa suave
const stopOnMove = autoGesture.update({
    hands: [makeHand({ palmX: 0.60, palmY: 0.50 })],
    deltaSeconds: 0.025
});
assert.equal(stopOnMove.autoRotate, false, "Cualquier movimiento sobre zona muerta detiene autoRotate al instante");
assert.ok(
    stopOnMove.autoRotateAmount < state.autoRotateAmount && stopOnMove.autoRotateAmount > 0,
    "autoRotateAmount decrece con rampa suave sin corte brusco"
);

// Atenuación en bordes conservada para 1 mano (rotación y pan)
const nearBorderHand = makeHand({ palmX: 0.995, palmY: 0.50 });
assert.ok(edgeAttenuationFactor(nearBorderHand) < 0.2, "Atenuación progresiva cerca de los bordes activa");

// -------------------------------------------------------------
// 8. Modo Carrusel intacto (1 mano: swipe y pinch-tap)
// -------------------------------------------------------------
console.log("8. Probando modo carrusel intacto (swipe y pinch-tap)...");
autoGesture.setMode("carousel");
assert.equal(autoGesture.getMode(), "carousel");

const smallBgHand = makeHand({ palmX: 0.20, scale: 0.6, pinch: 0.85 });
state = autoGesture.update({ hands: [smallBgHand, makeHand({ palmX: 0.65, scale: 1.1, pinch: 0.85 })], deltaSeconds: 0.05 });
state = autoGesture.update({ hands: [smallBgHand, makeHand({ palmX: 0.34, scale: 1.1, pinch: 0.85 })], deltaSeconds: 0.05 });
assert.equal(state.mode, "carousel");
assert.equal(state.gestures.length, 1);
assert.equal(state.gestures[0].type, "swipe");
assert.equal(state.gestures[0].direction, "right");

state = autoGesture.update({ hands: [makeHand({ palmX: 0.58 })], deltaSeconds: 0.05 });
assert.equal(state.gestures.filter((g) => g.type === "swipe").length, 0, "El retorno no debe disparar otro swipe");
const slowSwipe = createGestureState({ initialMode: "carousel" });
slowSwipe.update({ hands: [makeHand({ palmX: 0.3 })], deltaSeconds: 0.05 });
state = slowSwipe.update({ hands: [makeHand({ palmX: 0.34 })], deltaSeconds: 0.2 });
assert.equal(state.gestures.filter((g) => g.type === "swipe").length, 0, "El movimiento lento no debe disparar swipe");

autoGesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.85 })], deltaSeconds: 0.7 });
state = autoGesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.28 })], deltaSeconds: 0.1 });
assert.equal(state.gestures.length, 0);
state = autoGesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.82 })], deltaSeconds: 0.15 });
assert.equal(state.gestures.length, 1);
assert.equal(state.gestures[0].type, "pinch-tap");

// -------------------------------------------------------------
// 9. Resiliencia contra NaN y datos corruptos
// -------------------------------------------------------------
console.log("9. Probando resiliencia contra NaN y valores inválidos...");
assert.doesNotThrow(() => {
    palmCenter(null);
    palmSize(null);
    twoHandsMidpoint(null, null);
    twoHandsNormalizedDistance(null, null);
    pinchMidpoint(null);
    landmarkToNdc(null);
    edgeAttenuationFactor([{ x: NaN, y: NaN }]);
    pinchRatio(null);
    fistRatio(null);
    classifyHandPose(null);
    selectValidHands([null, undefined, []]);
    selectPrimaryHand([null, undefined, []]);
    smoothValue(NaN, NaN, 10, NaN);
    applyDeadZone(NaN);
    computeZoomStepDistance({ currentDistance: NaN, refDistance: NaN, zoomFactor: NaN, minDistance: 1, maxDistance: 10, dt: NaN });

    const f = createOneEuroFilter();
    f.filter(NaN, NaN);
    f.reset(NaN);

    const resilient = createGestureState();
    resilient.update({ hands: [null, undefined], deltaSeconds: NaN });
    resilient.update({ hands: [[{ x: NaN, y: NaN }], [{ x: Infinity, y: -Infinity }]], deltaSeconds: -1 });
});

// 10. Bloqueo de operador y navegación de páginas en modo detail.
const near = makeHand({ palmX: 0.48, scale: 1.5, fist: true, categoryName: "Right" });
const nearPartner = makeHand({ palmX: 0.68, scale: 1.35, fist: true, categoryName: "Left" });
const far = makeHand({ palmX: 0.88, scale: 0.65, fist: true, categoryName: "Left" });
const operatorGesture = createGestureState();
let op;
for (let i = 0; i < 3; i++) op = operatorGesture.update({ hands: [far, near, nearPartner], handednesses: [[{ categoryName: "Left", score: 0.9 }], [{ categoryName: "Right", score: 0.9 }], [{ categoryName: "Left", score: 0.9 }]], deltaSeconds: 0.025 });
assert.equal(op.activeHands.length, 2, "La pareja cercana válida controla el gesto de dos manos");
assert.ok(op.activeHands.every((hand) => palmSize(hand) > 0.2), "Las manos lejanas se filtran frente a la pareja cercana");
const sameSide = selectValidHands([makeHand({ palmX: 0.3, scale: 1.3 }), makeHand({ palmX: 0.7, scale: 1.2 })], { handednesses: [[{ categoryName: "Right", score: 0.9 }], [{ categoryName: "Right", score: 0.9 }]] });
assert.equal(sameSide.length, 1, "Dos detecciones Right de personas distintas no forman pareja");
const newcomer = makeHand({ palmX: 1.1, scale: 1.3, fist: true, categoryName: "Left" });
op = operatorGesture.update({ hands: [newcomer], deltaSeconds: 0.1 });
assert.ok(op.activeHands.length === 0 || Math.abs(palmCenter(op.activeHands[0]).x - palmCenter(near).x) < 0.1, "El operador nuevo se ignora durante el bloqueo");
for (let i = 0; i < 11; i++) op = operatorGesture.update({ hands: [newcomer], deltaSeconds: 0.1 });
assert.ok(op.activeHands.length === 1 && Math.abs(palmCenter(op.activeHands[0]).x - palmCenter(newcomer).x) < 0.1, "Tras vencer la gracia, el nuevo operador toma el control");

function detailSwipe(startX, endX, startY = 0.45, endY = startY) {
    const detail = createGestureState({ initialMode: "detail" });
    detail.update({ hands: [makeHand({ palmX: startX, palmY: startY })], deltaSeconds: 0.05 });
    return detail.update({ hands: [makeHand({ palmX: endX, palmY: endY })], deltaSeconds: 0.1 }).gestures;
}
let detailEvents = detailSwipe(0.5, 0.63);
assert.ok(detailEvents.some((event) => event.type === "detail-page" && event.direction === "next"));
assert.equal(detailEvents.some((event) => event.type === "detail-close"), false);
detailEvents = detailSwipe(0.63, 0.5);
assert.ok(detailEvents.some((event) => event.type === "detail-page" && event.direction === "prev"));
detailEvents = detailSwipe(0.5, 0.51, 0.4, 0.62);
assert.ok(detailEvents.some((event) => event.type === "detail-close"));
const detailPan = createGestureState({ initialMode: "detail" });
detailPan.update({ hands: [makeHand({ palmX: 0.45, fist: true })], deltaSeconds: 0.05 });
detailEvents = detailPan.update({ hands: [makeHand({ palmX: 0.49, fist: true })], deltaSeconds: 0.05 }).gestures;
assert.ok(detailEvents.some((event) => event.type === "detail-pan"), "Puño y movimiento conserva el paneo del detalle");
const detailZoom = createGestureState({ initialMode: "detail" });
let detailZoomState;
for (let i = 0; i < 4; i++) detailZoomState = detailZoom.update({ hands: [makeHand({ palmX: 0.4, fist: true }), makeHand({ palmX: 0.6, fist: true })], deltaSeconds: 0.05 });
detailZoomState = detailZoom.update({ hands: [makeHand({ palmX: 0.36, fist: true }), makeHand({ palmX: 0.64, fist: true })], deltaSeconds: 0.05 });
assert.ok(detailZoomState.gestures.some((event) => event.type === "detail-zoom"), "Dos puños conservan el zoom del detalle");

console.log("gesture-state tests: TODOS LOS TESTS PASARON EXITOSAMENTE (OK).");
