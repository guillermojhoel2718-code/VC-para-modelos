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
    selectValidHands,
    selectPrimaryHand,
    smoothValue,
    applyDeadZone,
    GESTURE_SETTINGS
} from "../src/gesture-state.js";
import {
    NUM_HANDS,
    DETECTION_INTERVAL_MS,
    ZOOM_MIN_RADIUS_FACTOR,
    ZOOM_MAX_RADIUS_FACTOR,
    PAN_BOUNDS_SCALE,
    resolveMediaPipeAssetUrl,
    computeZoomAnchor,
    applyAnchoredZoomStep,
    computeZoomStepDistance
} from "../src/hand-controls.js";

/**
 * Helper para generar una mano anatómica configurable con 21 landmarks.
 */
function makeHand({
    wristX = null,
    wristY = null,
    palmX = 0.5,
    palmY = 0.5,
    scale = 1.0,
    pinch = 0.85,
    fist = false,
    fistTipDist = 0.15
} = {}) {
    const baseWristX = wristX ?? palmX;
    const baseWristY = wristY ?? (palmY + 0.3);
    const wy = palmY + (baseWristY - palmY) * scale;
    const wx = palmX + (baseWristX - palmX) * scale;
    const hand = Array.from({ length: 21 }, () => ({ x: palmX, y: palmY }));
    hand[0] = { x: wx, y: wy };
    hand[5] = { x: palmX - 0.08 * scale, y: palmY };
    hand[9] = { x: palmX, y: palmY };
    hand[13] = { x: palmX + 0.06 * scale, y: palmY };
    hand[17] = { x: palmX + 0.11 * scale, y: palmY + 0.02 * scale };

    const size = Math.hypot(palmX - wx, palmY - wy);

    if (fist) {
        const d = size * fistTipDist;
        hand[8] = { x: palmX - 0.02 * scale, y: palmY + d };
        hand[12] = { x: palmX, y: palmY + d };
        hand[16] = { x: palmX + 0.02 * scale, y: palmY + d };
        hand[20] = { x: palmX + 0.04 * scale, y: palmY + d };
        hand[4] = { x: palmX - 0.05 * scale, y: palmY + d };
    } else {
        hand[12] = { x: palmX, y: palmY - size * 0.95 };
        hand[16] = { x: palmX + 0.05 * scale, y: palmY - size * 0.90 };
        hand[20] = { x: palmX + 0.09 * scale, y: palmY - size * 0.85 };

        const targetPinchDist = size * pinch;
        hand[4] = { x: palmX - targetPinchDist / 2, y: palmY - 0.1 * scale };
        hand[8] = { x: palmX + targetPinchDist / 2, y: palmY - 0.1 * scale };
    }

    return hand;
}

console.log("Iniciando pruebas de gesture-state (1 mano rotar / 2 manos zoom y pan)...");

// -------------------------------------------------------------
// 0. Verificación de constantes y configuración MediaPipe
// -------------------------------------------------------------
assert.equal(NUM_HANDS, 2, "NUM_HANDS en MediaPipe debe ser 2");
assert.equal(GESTURE_SETTINGS.ROTATION_SENSITIVITY, 7.8, "ROTATION_SENSITIVITY debe conservarse en 7.8");
assert.equal(GESTURE_SETTINGS.PAN_SENSITIVITY, 2.7, "PAN_SENSITIVITY debe ser 2.7");
assert.equal(GESTURE_SETTINGS.TWO_HAND_CONFIRM_FRAMES, 3, "Confirmación de segunda mano debe ser 3 frames");
assert.equal(DETECTION_INTERVAL_MS, 25, "DETECTION_INTERVAL_MS debe ser 25 ms");
assert.equal(ZOOM_MIN_RADIUS_FACTOR, 0.35, "Límite mínimo de zoom debe ser 0.35x");
assert.equal(ZOOM_MAX_RADIUS_FACTOR, 4.0, "Límite máximo de zoom debe ser 4.0x");
assert.equal(PAN_BOUNDS_SCALE, 1.5, "Caja límite de pan debe ser 1.5x");

const resolvedWasm = resolveMediaPipeAssetUrl("mediapipe/wasm", { stripTrailingSlash: true });
assert.ok(resolvedWasm.endsWith("mediapipe/wasm") && !resolvedWasm.endsWith("/"), "WASM URL no debe terminar en barra");

// -------------------------------------------------------------
// 1. Rotación con 1 mano y eliminación de puño/pellizco en modo modelo
// -------------------------------------------------------------
console.log("Probando rotación con 1 mano y ausencia de puño/pellizco en modo modelo...");
const gesture = createGestureState({ mirrored: true });

const openHand = makeHand({ palmX: 0.50, pinch: 0.85, fist: false });
const fistHand = makeHand({ palmX: 0.54, fist: true, fistTipDist: 0.18 });
const pinchHand = makeHand({ palmX: 0.58, pinch: 0.25, fist: false });

let state = gesture.update({ hands: [openHand], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating", "1 mano abierta debe iniciar en rotating");
assert.equal(state.handCount, 1);
assert.equal(state.rotationY, 0, "Mano estacionaria no debe rotar");

state = gesture.update({ hands: [makeHand({ palmX: 0.55, pinch: 0.85 })], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating");
assert.ok(Math.abs(state.rotationY) > 0, "Mover 1 mano abierta debe generar rotación orbital");

// Aunque cierre el puño o junte índice-pulgar con 1 mano, en modo modelo sigue rotando sin mezclarse
state = gesture.update({ hands: [fistHand], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating", "En modo modelo el puño con 1 mano NO debe activar panning");
assert.equal(state.panDeltaX, 0);
assert.equal(state.zoomFactor, 1);

state = gesture.update({ hands: [pinchHand], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating", "En modo modelo el pellizco con 1 mano NO debe activar zooming");
assert.equal(state.panDeltaX, 0);
assert.equal(state.zoomFactor, 1);

// -------------------------------------------------------------
// 2. Falso positivo de segunda mano (< 3 frames) rechazado sin salto
// -------------------------------------------------------------
console.log("Probando rechazo de falso positivo de segunda mano (< 3 frames)...");
gesture.reset();
gesture.update({ hands: [makeHand({ palmX: 0.60 })], deltaSeconds: 0.025 });
state = gesture.update({ hands: [makeHand({ palmX: 0.63 })], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating");

// Aparece una segunda mano fantasma durante 2 frames (< TWO_HAND_CONFIRM_FRAMES = 3)
const realMoving1 = makeHand({ palmX: 0.66, scale: 0.85 });
const ghostLarger1 = makeHand({ palmX: 0.20, scale: 1.25 }); // Incluso más grande que la real
state = gesture.update({ hands: [ghostLarger1, realMoving1], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating", "Frame 1 con 2da mano no confirmada debe seguir en rotating");
assert.equal(state.handCount, 1);
assert.ok(Math.abs(state.rotationY) > 0 && Math.abs(state.rotationY) < 0.35, "Debe seguir la mano real cercana sin saltar a la fantasma");

const realMoving2 = makeHand({ palmX: 0.69, scale: 0.85 });
const ghostLarger2 = makeHand({ palmX: 0.21, scale: 1.25 });
state = gesture.update({ hands: [ghostLarger2, realMoving2], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating", "Frame 2 con 2da mano no confirmada aún no debe entrar a 2 manos");
assert.equal(state.handCount, 1);

// La mano fantasma desaparece en el siguiente frame: continúa rotando con 1 mano sin interrupción
state = gesture.update({ hands: [makeHand({ palmX: 0.72, scale: 0.85 })], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating", "Al desaparecer el falso positivo continúa rotando con 1 mano");
assert.ok(Math.abs(state.rotationY) > 0 && Math.abs(state.rotationY) < 0.35, "Sin salto tras descartar falso positivo");

// -------------------------------------------------------------
// 3. Zoom a dos manos: separar = acercar, juntar = alejar, normalizado por palma
// -------------------------------------------------------------
console.log("Probando zoom a dos manos (separar acerca, juntar aleja)...");
const zoomGesture = createGestureState({ mirrored: true });

const hLeftStart = makeHand({ palmX: 0.38, palmY: 0.50 });
const hRightStart = makeHand({ palmX: 0.62, palmY: 0.50 });

// Confirmación en 3 frames consecutivos
zoomGesture.update({ hands: [hLeftStart, hRightStart], deltaSeconds: 0.025 });
zoomGesture.update({ hands: [hLeftStart, hRightStart], deltaSeconds: 0.025 });
state = zoomGesture.update({ hands: [hLeftStart, hRightStart], deltaSeconds: 0.025 });
assert.equal(state.handCount, 2, "En el 3er frame con 2 manos debe confirmarse modo dos manos");
assert.equal(state.zoomFactor, 1, "El frame de entrada a 2 manos debe iniciar con zoomFactor = 1 sin salto");
assert.equal(state.zoomIgnored, true);

// Separar ambas manos -> acercar (zoomFactor < 1)
for (let i = 1; i <= 5; i++) {
    const spread = i * 0.03;
    state = zoomGesture.update({
        hands: [
            makeHand({ palmX: 0.38 - spread, palmY: 0.50 }),
            makeHand({ palmX: 0.62 + spread, palmY: 0.50 })
        ],
        deltaSeconds: 0.025
    });
}
assert.equal(state.mode, "zooming", "Separar ambas manos debe activar zooming");
assert.ok(state.zoomFactor < 0.80, `Separar manos debe acercar con zoomFactor < 1 (obtenido: ${state.zoomFactor.toFixed(3)})`);
assert.equal(state.panDeltaX, 0, "En zooming no debe mezclarse panDeltaX");
assert.equal(state.panDeltaY, 0, "En zooming no debe mezclarse panDeltaY");
assert.equal(state.rotationY, 0, "En zooming no debe rotar");

// Juntar ambas manos -> alejar (zoomFactor > 1)
const zoomOutGesture = createGestureState({ mirrored: true });
const hWideL = makeHand({ palmX: 0.24, palmY: 0.50 });
const hWideR = makeHand({ palmX: 0.76, palmY: 0.50 });
zoomOutGesture.update({ hands: [hWideL, hWideR], deltaSeconds: 0.025 });
zoomOutGesture.update({ hands: [hWideL, hWideR], deltaSeconds: 0.025 });
zoomOutGesture.update({ hands: [hWideL, hWideR], deltaSeconds: 0.025 });

for (let i = 1; i <= 5; i++) {
    const closeIn = i * 0.03;
    state = zoomOutGesture.update({
        hands: [
            makeHand({ palmX: 0.24 + closeIn, palmY: 0.50 }),
            makeHand({ palmX: 0.76 - closeIn, palmY: 0.50 })
        ],
        deltaSeconds: 0.025
    });
}
assert.equal(state.mode, "zooming", "Juntar ambas manos debe activar zooming");
assert.ok(state.zoomFactor > 1.25, `Juntar manos debe alejar con zoomFactor > 1 (obtenido: ${state.zoomFactor.toFixed(3)})`);
assert.equal(state.panDeltaX, 0);
assert.equal(state.panDeltaY, 0);

// Normalización por tamaño de mano: la misma apertura proporcional en manos pequeñas (lejos) y grandes (cerca) da razón equivalente
const nearDist = twoHandsNormalizedDistance(
    makeHand({ palmX: 0.30, scale: 1.0 }),
    makeHand({ palmX: 0.70, scale: 1.0 })
);
const farDist = twoHandsNormalizedDistance(
    makeHand({ palmX: 0.40, scale: 0.5 }),
    makeHand({ palmX: 0.60, scale: 0.5 })
);
assert.ok(Math.abs(nearDist - farDist) < 0.05, "La distancia normalizada por tamaño de mano debe ser invariante a la distancia del usuario a la cámara");

// -------------------------------------------------------------
// 4. Pan a dos manos: punto medio desplazándose mueve cámara + target dentro de caja 1.5x
// -------------------------------------------------------------
console.log("Probando pan a dos manos y caja límite 1.5x...");
const panGesture = createGestureState({ mirrored: true });
const pL0 = makeHand({ palmX: 0.35, palmY: 0.50 });
const pR0 = makeHand({ palmX: 0.65, palmY: 0.50 });

panGesture.update({ hands: [pL0, pR0], deltaSeconds: 0.025 });
panGesture.update({ hands: [pL0, pR0], deltaSeconds: 0.025 });
panGesture.update({ hands: [pL0, pR0], deltaSeconds: 0.025 });

// Mover ambas manos juntas hacia la derecha mantendo su separación constante (0.30)
for (let i = 1; i <= 4; i++) {
    const shiftX = i * 0.025;
    const shiftY = i * 0.015;
    state = panGesture.update({
        hands: [
            makeHand({ palmX: 0.35 + shiftX, palmY: 0.50 + shiftY }),
            makeHand({ palmX: 0.65 + shiftX, palmY: 0.50 + shiftY })
        ],
        deltaSeconds: 0.025
    });
}
assert.equal(state.mode, "panning", "Mover ambas manos juntas debe activar panning");
assert.ok(Math.abs(state.panDeltaX) > 0, "Desplazar el punto medio en X debe generar panDeltaX");
assert.ok(Math.abs(state.panDeltaY) > 0, "Desplazar el punto medio en Y debe generar panDeltaY");
assert.equal(state.zoomFactor, 1, "En panning zoomFactor debe mantenerse exactamente en 1");
assert.equal(state.rotationY, 0, "En panning no debe rotar");

// Verificar restricción 3D en caja límite 1.5x
const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 1000);
camera.position.set(0, 10, 50);
const target = new THREE.Vector3(0, 10, 0);
camera.lookAt(target);
const minPan = new THREE.Vector3(-15, -5, -15);
const maxPan = new THREE.Vector3(15, 25, 15);
const initialCamDist = camera.position.distanceTo(target);

function applyPanStep(panDeltaX, panDeltaY, dt = 0.025) {
    const dist = camera.position.distanceTo(target);
    const factor = 1 - Math.exp(-GESTURE_SETTINGS.PAN_SMOOTHING * dt);
    const panSpeed = dist * factor;
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
    const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
    const deltaWorld = new THREE.Vector3()
        .addScaledVector(camRight, -panDeltaX * panSpeed)
        .addScaledVector(camUp, panDeltaY * panSpeed);
    const oldTarget = target.clone();
    const newTarget = oldTarget.clone().add(deltaWorld).clamp(minPan, maxPan);
    const actualDelta = newTarget.clone().sub(oldTarget);
    camera.position.add(actualDelta);
    target.copy(newTarget);
}

for (let i = 0; i < 40; i++) {
    applyPanStep(4.0, 4.0, 0.1);
}
assert.ok(target.x >= minPan.x - 1e-5 && target.x <= maxPan.x + 1e-5, "Target X debe respetar la caja 1.5x");
assert.ok(target.y >= minPan.y - 1e-5 && target.y <= maxPan.y + 1e-5, "Target Y debe respetar la caja 1.5x");
assert.ok(Math.abs(camera.position.distanceTo(target) - initialCamDist) < 1e-4, "Distancia cámara-target intacta durante pan");

// -------------------------------------------------------------
// 5. No mezcla zoom/pan (bloqueo por eje dominante + histéresis)
// -------------------------------------------------------------
console.log("Probando no mezcla entre zoom y pan (bloqueo dominante + histéresis)...");

// A. Durante zoom asimétrico (una mano casi quieta y la otra abriéndose -> el punto medio deriva un poco), NO debe saltar a pan
const noMixZoom = createGestureState({ mirrored: true });
const zL = makeHand({ palmX: 0.35, palmY: 0.50 });
const zR = makeHand({ palmX: 0.55, palmY: 0.50 });
noMixZoom.update({ hands: [zL, zR], deltaSeconds: 0.025 });
noMixZoom.update({ hands: [zL, zR], deltaSeconds: 0.025 });
noMixZoom.update({ hands: [zL, zR], deltaSeconds: 0.025 });

for (let i = 1; i <= 6; i++) {
    // Mano izquierda quieta en 0.35, mano derecha se abre hasta 0.83 (punto medio se mueve la mitad de la apertura)
    state = noMixZoom.update({
        hands: [
            makeHand({ palmX: 0.35, palmY: 0.50 }),
            makeHand({ palmX: 0.55 + i * 0.045, palmY: 0.50 + i * 0.004 })
        ],
        deltaSeconds: 0.025
    });
    if (i >= 2) {
        assert.equal(state.mode, "zooming", "Zoom asimétrico con deriva de punto medio debe mantenerse bloqueado en zooming");
        assert.equal(state.panDeltaX, 0, "Cero mezcla de pan durante zooming");
        assert.equal(state.panDeltaY, 0, "Cero mezcla de pan Y durante zooming");
    }
}

// B. Durante pan con leve variación de distancia entre manos, NO debe saltar a zoom
for (let i = 1; i <= 5; i++) {
    const wobble = (i % 2 === 0 ? 0.006 : -0.006);
    state = panGesture.update({
        hands: [
            makeHand({ palmX: 0.45 + i * 0.022 - wobble, palmY: 0.56 }),
            makeHand({ palmX: 0.75 + i * 0.022 + wobble, palmY: 0.56 })
        ],
        deltaSeconds: 0.025
    });
    assert.equal(state.mode, "panning", "Pan con leve fluctuación de apertura debe permanecer en panning por histéresis");
    assert.equal(state.zoomFactor, 1, "Cero mezcla de zoom durante panning");
}

// C. Cambio intencional sostenido (>= 3 frames superando histéresis 2.6x) conmuta limpiamente de panning a zooming sin salto
for (let i = 1; i <= 5; i++) {
    const spread = i * 0.035;
    state = panGesture.update({
        hands: [
            makeHand({ palmX: 0.56 - spread, palmY: 0.56 }),
            makeHand({ palmX: 0.86 + spread, palmY: 0.56 })
        ],
        deltaSeconds: 0.025
    });
}
assert.equal(state.mode, "zooming", "Tras movimiento de apertura claro y sostenido debe conmutar a zooming");
assert.equal(state.panDeltaX, 0, "Al conmutar a zooming, panDeltaX debe ser 0");

// -------------------------------------------------------------
// 6. Transición 1 <-> 2 manos sin saltos
// -------------------------------------------------------------
console.log("Probando transición limpia 1 <-> 2 manos sin saltos...");
const transGesture = createGestureState({ mirrored: true });
transGesture.update({ hands: [makeHand({ palmX: 0.25 })], deltaSeconds: 0.025 });
state = transGesture.update({ hands: [makeHand({ palmX: 0.29 })], deltaSeconds: 0.025 });
assert.equal(state.mode, "rotating");

// Aparece 2da mano y permanece >= 3 frames -> transición 1 -> 2 sin salto
const tL = makeHand({ palmX: 0.30, palmY: 0.50 });
const tR = makeHand({ palmX: 0.72, palmY: 0.50 });
transGesture.update({ hands: [tL, tR], deltaSeconds: 0.025 });
transGesture.update({ hands: [tL, tR], deltaSeconds: 0.025 });
state = transGesture.update({ hands: [tL, tR], deltaSeconds: 0.025 }); // Frame 3: entra a 2 manos
assert.equal(state.handCount, 2);
assert.equal(state.rotationX, 0, "Al pasar de 1 a 2 manos rotationX debe ser 0");
assert.equal(state.rotationY, 0, "Al pasar de 1 a 2 manos rotationY debe ser 0");
assert.equal(state.panDeltaX, 0, "Al pasar de 1 a 2 manos panDeltaX debe ser 0");
assert.equal(state.zoomFactor, 1, "Al pasar de 1 a 2 manos zoomFactor debe ser 1");

// Hacer zoom a dos manos
transGesture.update({
    hands: [makeHand({ palmX: 0.24 }), makeHand({ palmX: 0.78 })],
    deltaSeconds: 0.025
});

// Soltar la mano izquierda (0.24) dejando solo la derecha lejos en 0.78 -> transición 2 -> 1 sin salto
const dropToOneFrame = transGesture.update({
    hands: [makeHand({ palmX: 0.78, palmY: 0.50 })],
    deltaSeconds: 0.025
});
assert.equal(dropToOneFrame.mode, "rotating", "Al pasar de 2 a 1 mano debe volver a rotating");
assert.equal(dropToOneFrame.handCount, 1);
assert.equal(dropToOneFrame.rotationX, 0, "El frame de transición 2 -> 1 no debe tener salto en rotationX");
assert.equal(dropToOneFrame.rotationY, 0, "El frame de transición 2 -> 1 no debe tener salto desde la antigua posición 0.29 -> 0.78");
assert.equal(dropToOneFrame.panDeltaX, 0);
assert.equal(dropToOneFrame.zoomFactor, 1);

// Siguiente frame con 1 mano moviéndose suavemente de 0.78 -> 0.80
const smoothAfterDrop = transGesture.update({
    hands: [makeHand({ palmX: 0.80, palmY: 0.50 })],
    deltaSeconds: 0.025
});
assert.ok(Math.abs(smoothAfterDrop.rotationY) > 0 && Math.abs(smoothAfterDrop.rotationY) < 0.25, "Tras transición 2 -> 1 debe retomar rotación suave");

// -------------------------------------------------------------
// 7. Límites 0.35x–4.0x con frenado suave y ancla Raycaster en el punto medio de ambas manos
// -------------------------------------------------------------
console.log("Probando límites 0.35x–4.0x y ancla Raycaster en el punto medio de ambas manos...");
const modelRadius = 20;
const minLim = modelRadius * ZOOM_MIN_RADIUS_FACTOR; // 7.0
const maxLim = modelRadius * ZOOM_MAX_RADIUS_FACTOR; // 80.0

let limDist = 22;
let stepOutsideBrake = 0;
let stepInsideBrake = 0;
for (let i = 0; i < 90; i++) {
    const nextD = computeZoomStepDistance({
        currentDistance: limDist,
        refDistance: 22,
        zoomFactor: 0.1,
        minDistance: minLim,
        maxDistance: maxLim,
        dt: 0.02
    });
    const step = Math.abs(nextD - limDist);
    if (i === 0) stepOutsideBrake = step;
    if (limDist < minLim + (maxLim - minLim) * 0.08 && stepInsideBrake === 0) {
        stepInsideBrake = step;
    }
    limDist = nextD;
}
assert.ok(limDist >= minLim - 1e-6, "Nunca debe cruzar el límite mínimo 0.35x");
assert.ok(stepInsideBrake < stepOutsideBrake, "Frenado suave activo cerca del límite mínimo");

limDist = 55;
for (let i = 0; i < 90; i++) {
    limDist = computeZoomStepDistance({
        currentDistance: limDist,
        refDistance: 55,
        zoomFactor: 5.0,
        minDistance: minLim,
        maxDistance: maxLim,
        dt: 0.02
    });
}
assert.ok(limDist <= maxLim + 1e-6, "Nunca debe cruzar el límite máximo 4.0x");

// Verificar que el punto medio entre ambas manos proyecta al ancla 3D correcta con espejo X
const anchorGesture = createGestureState({ mirrored: true });
const rightClusterHandA = makeHand({ palmX: 0.18, palmY: 0.40 });
const rightClusterHandB = makeHand({ palmX: 0.32, palmY: 0.40 });
const midRaw = twoHandsMidpoint(rightClusterHandA, rightClusterHandB);
assert.ok(Math.abs(midRaw.x - 0.25) < 0.02, "Punto medio crudo entre 0.18 y 0.32 debe rondar 0.25");

anchorGesture.update({ hands: [rightClusterHandA, rightClusterHandB], deltaSeconds: 0.025 });
anchorGesture.update({ hands: [rightClusterHandA, rightClusterHandB], deltaSeconds: 0.025 });
const entryAnchorState = anchorGesture.update({ hands: [rightClusterHandA, rightClusterHandB], deltaSeconds: 0.025 });
assert.ok(entryAnchorState.zoomAnchorNdc.x > 0.40, "Con webcam en espejo, punto medio en x~0.25 debe proyectar a NDC derecho (> 0.4)");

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
assert.ok(Math.abs(modelAnchorRes.point.x - 10) < 1.5);

// Verificar seguridad cuando object es null (cámara activada antes de terminar carga de modelo)
const noModelAnchor = computeZoomAnchor({
    ndc: entryAnchorState.zoomAnchorNdc,
    camera: zoomCam,
    target: zoomTarget,
    object: null
});
assert.equal(noModelAnchor.source, "plane", "Sin modelo cargado computeZoomAnchor no debe lanzar y debe usar plano de respaldo");

const panBoxMin = new THREE.Vector3(-18, -2, -18);
const panBoxMax = new THREE.Vector3(18, 20, 18);
const startCamToTarget = zoomCam.position.distanceTo(zoomTarget);
assert.equal(
    applyAnchoredZoomStep({
        camera: zoomCam,
        target: zoomTarget,
        anchor: modelAnchorRes.point,
        nextDistance: startCamToTarget * 0.5,
        minPan: panBoxMin,
        maxPan: panBoxMax
    }),
    true
);
assert.ok(zoomTarget.x > 4.0, "El zoom debe dirigirse hacia el punto medio anclado sobre el ala lateral");

// -------------------------------------------------------------
// 8. Periodo de gracia (300 ms), descarte de 2 frames al reaparecer y autorrotación (5 s)
// -------------------------------------------------------------
console.log("Probando gracia de 300 ms, reentrada de 2 frames y autorrotación a 5 s...");
const recoveryGesture = createGestureState({ mirrored: true });
recoveryGesture.update({ hands: [makeHand({ palmX: 0.30 })], deltaSeconds: 0.025 });
recoveryGesture.update({ hands: [makeHand({ palmX: 0.35 })], deltaSeconds: 0.025 });

for (let i = 0; i < 5; i++) {
    state = recoveryGesture.update({ hands: [], deltaSeconds: 0.05 });
    assert.equal(state.inGracePeriod, true, "Debe permanecer en periodo de gracia durante 250 ms");
    assert.equal(state.autoRotate, false);
}

const reentry1 = recoveryGesture.update({ hands: [makeHand({ palmX: 0.80 })], deltaSeconds: 0.025 });
const reentry2 = recoveryGesture.update({ hands: [makeHand({ palmX: 0.82 })], deltaSeconds: 0.025 });
const reentry3 = recoveryGesture.update({ hands: [makeHand({ palmX: 0.84 })], deltaSeconds: 0.025 });
assert.equal(reentry1.reentryStabilizing, true);
assert.equal(reentry1.rotationY, 0);
assert.equal(reentry2.reentryStabilizing, true);
assert.equal(reentry2.rotationY, 0);
assert.equal(reentry3.reentryStabilizing, false);
assert.ok(Math.abs(reentry3.rotationY) > 0 && Math.abs(reentry3.rotationY) < 0.25);

// Autorrotación tras superar 300 ms de gracia + 5 s sin manos
state = recoveryGesture.update({ hands: [], deltaSeconds: 0.35 });
assert.equal(state.inGracePeriod, false);
assert.equal(state.autoRotate, false);
for (let i = 0; i < 52; i++) {
    state = recoveryGesture.update({ hands: [], deltaSeconds: 0.1 });
}
assert.equal(state.autoRotate, true, "Tras 5 s posteriores a la gracia debe activarse autoRotate");

// -------------------------------------------------------------
// 9. Modo Carrusel intacto (con mano principal incluso si hay 2 manos)
// -------------------------------------------------------------
console.log("Probando modo carrusel intacto (swipe y pinch-tap con mano principal)...");
gesture.setMode("carousel");
assert.equal(gesture.getMode(), "carousel");

const secondarySmallHand = makeHand({ palmX: 0.20, scale: 0.6, pinch: 0.85 });
state = gesture.update({ hands: [secondarySmallHand, makeHand({ palmX: 0.65, scale: 1.1, pinch: 0.85 })], deltaSeconds: 0.05 });
state = gesture.update({ hands: [secondarySmallHand, makeHand({ palmX: 0.32, scale: 1.1, pinch: 0.85 })], deltaSeconds: 0.05 });
assert.equal(state.mode, "carousel");
assert.equal(state.gestures.length, 1, "Debe detectar swipe de la mano principal en carrusel");
assert.equal(state.gestures[0].type, "swipe");
assert.equal(state.gestures[0].direction, "right");

gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.85 })], deltaSeconds: 0.7 });
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.30 })], deltaSeconds: 0.1 });
assert.equal(state.gestures.length, 0);
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.80 })], deltaSeconds: 0.15 });
assert.equal(state.gestures.length, 1);
assert.equal(state.gestures[0].type, "pinch-tap");

// -------------------------------------------------------------
// 10. Resiliencia contra NaN y datos corruptos
// -------------------------------------------------------------
console.log("Probando resiliencia contra NaN y valores inválidos...");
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
    selectValidHands([null, undefined, []]);
    selectPrimaryHand([null, undefined, []]);
    smoothValue(NaN, NaN, 10, NaN);
    applyDeadZone(NaN);

    const f = createOneEuroFilter();
    f.filter(NaN, NaN);
    f.reset(NaN);

    const resilient = createGestureState();
    resilient.update({ hands: [null, undefined], deltaSeconds: NaN });
    resilient.update({ hands: [[{ x: NaN, y: NaN }], [{ x: Infinity, y: -Infinity }]], deltaSeconds: -1 });
}, "Todas las funciones deben tolerar NaN/null sin arrojar excepciones");

console.log("gesture-state tests: TODOS LOS TESTS PASARON EXITOSAMENTE (OK).");
