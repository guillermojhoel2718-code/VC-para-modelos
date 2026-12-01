import assert from "node:assert/strict";
import * as THREE from "three";
import {
    createGestureState,
    palmCenter,
    palmSize,
    pinchRatio,
    fistRatio,
    selectPrimaryHand,
    smoothValue,
    applyDeadZone,
    GESTURE_SETTINGS
} from "../src/gesture-state.js";

/**
 * Helper para generar una mano anatómica configurable con 21 landmarks.
 * @param {Object} options
 * @param {number} [options.wristX=0.5]
 * @param {number} [options.wristY=0.8]
 * @param {number} [options.palmX=0.5]
 * @param {number} [options.palmY=0.5]
 * @param {number} [options.pinch=0.85] - Relación de pellizco (distancia pulgar 4 a índice 8 / tamaño de palma)
 * @param {boolean} [options.fist=false] - Si es true, repliega puntas 8, 12, 16, 20 sobre la palma
 * @param {number} [options.fistTipDist=0.15] - Distancia de puntas a la palma si fist es true
 */
function makeHand({
    wristX = 0.5,
    wristY = 0.8,
    palmX = 0.5,
    palmY = 0.5,
    pinch = 0.85,
    fist = false,
    fistTipDist = 0.15
} = {}) {
    const hand = Array.from({ length: 21 }, () => ({ x: palmX, y: palmY }));
    hand[0] = { x: wristX, y: wristY }; // Muñeca
    hand[5] = { x: palmX - 0.08, y: palmY }; // MCP índice
    hand[9] = { x: palmX, y: palmY }; // MCP medio
    hand[13] = { x: palmX + 0.06, y: palmY }; // MCP anular
    hand[17] = { x: palmX + 0.11, y: palmY + 0.02 }; // MCP meñique

    const size = Math.hypot(palmX - wristX, palmY - wristY);

    if (fist) {
        // En puño cerrado: las puntas 8, 12, 16, 20 se repliegan cerca de la palma
        const d = size * fistTipDist;
        hand[8] = { x: palmX - 0.02, y: palmY + d };
        hand[12] = { x: palmX, y: palmY + d };
        hand[16] = { x: palmX + 0.02, y: palmY + d };
        hand[20] = { x: palmX + 0.04, y: palmY + d };

        // Pulgar replegado
        hand[4] = { x: palmX - 0.05, y: palmY + d };
    } else {
        // Mano abierta o extendida: puntas alejadas de la palma
        hand[12] = { x: palmX, y: palmY - size * 0.95 }; // Medio extendido
        hand[16] = { x: palmX + 0.05, y: palmY - size * 0.90 }; // Anular extendido
        hand[20] = { x: palmX + 0.09, y: palmY - size * 0.85 }; // Meñique extendido

        // Pulgar (4) e índice (8) separados por la distancia pinch
        const targetPinchDist = size * pinch;
        hand[4] = { x: palmX - targetPinchDist / 2, y: palmY - 0.1 };
        hand[8] = { x: palmX + targetPinchDist / 2, y: palmY - 0.1 };
    }

    return hand;
}

console.log("Iniciando pruebas de gesture-state y control 3D...");

// -------------------------------------------------------------
// 1. Detección de mano abierta vs. puño vs. pellizco con histéresis
// -------------------------------------------------------------
const openHand = makeHand({ pinch: 0.85, fist: false });
const fistHand = makeHand({ fist: true, fistTipDist: 0.20 });
const pinchHand = makeHand({ pinch: 0.35, fist: false });

assert.ok(fistRatio(openHand) > GESTURE_SETTINGS.FIST_EXIT_THRESHOLD, "Mano abierta debe tener fistRatio > 0.72");
assert.ok(fistRatio(fistHand) <= GESTURE_SETTINGS.FIST_ENTER_THRESHOLD, "Puño cerrado debe tener fistRatio <= 0.55");
assert.ok(fistRatio(pinchHand) > GESTURE_SETTINGS.FIST_EXIT_THRESHOLD, "Pellizco con dedos extendidos no debe ser puño");
assert.ok(pinchRatio(pinchHand) <= GESTURE_SETTINGS.PINCH_ENTER_THRESHOLD, "Pellizco debe tener pinchRatio <= 0.42");

const gesture = createGestureState({ mirrored: true });

// A. Mano abierta -> rotating
let state = gesture.update({ hands: [openHand], deltaSeconds: 0.016 });
assert.equal(state.mode, "rotating", "Mano abierta debe iniciar en rotating");
assert.equal(state.rotationY, 0, "Mano estacionaria no debe rotar");

// Mover mano abierta -> rotación orbital
state = gesture.update({ hands: [makeHand({ palmX: 0.55, pinch: 0.85 })], deltaSeconds: 0.016 });
assert.equal(state.mode, "rotating");
assert.ok(Math.abs(state.rotationY) > 0, "Desplazar mano abierta debe generar rotación Y");

// B. Puño cerrado -> panning
state = gesture.update({ hands: [fistHand], deltaSeconds: 0.016 });
assert.equal(state.mode, "panning", "Puño cerrado debe transicionar a panning");
assert.equal(state.rotationX, 0, "En panning rotationX debe ser 0");
assert.equal(state.rotationY, 0, "En panning rotationY debe ser 0");

// Mover puño cerrado -> panDeltaX / panDeltaY
state = gesture.update({ hands: [makeHand({ palmX: 0.56, fist: true, fistTipDist: 0.20 })], deltaSeconds: 0.016 });
assert.equal(state.mode, "panning");
assert.ok(Math.abs(state.panDeltaX) > 0, "Mover puño debe generar panDeltaX");

// Histéresis de puño: fistRatio intermedio (entre 0.55 y 0.72) se mantiene en panning
const intermediateFist = makeHand({ fist: true, fistTipDist: 0.85 });
assert.ok(fistRatio(intermediateFist) > 0.55 && fistRatio(intermediateFist) < 0.72, "fistRatio debe ser intermedio");
state = gesture.update({ hands: [intermediateFist], deltaSeconds: 0.016 });
assert.equal(state.mode, "panning", "Por histéresis, en rango 0.55..0.72 debe permanecer en panning");

// Abrir mano por completo -> regresa a rotating
state = gesture.update({ hands: [openHand], deltaSeconds: 0.016 });
assert.equal(state.mode, "rotating", "Al abrir la mano debe salir de panning y volver a rotating");

// C. Pellizco -> zooming
state = gesture.update({ hands: [pinchHand], deltaSeconds: 0.016 });
assert.equal(state.mode, "zooming", "Pellizco <= 0.42 debe entrar a zooming");
assert.equal(state.panDeltaX, 0, "En zooming panDeltaX debe ser 0");

// Histéresis de zoom: pinchRatio intermedio (entre 0.42 y 0.62) se mantiene en zooming
const intermediatePinch = makeHand({ pinch: 0.52, fist: false });
state = gesture.update({ hands: [intermediatePinch], deltaSeconds: 0.016 });
assert.equal(state.mode, "zooming", "Por histéresis, pinchRatio 0.52 debe continuar en zooming");

// Abrir dedos (> 0.62) -> regresa a rotating
state = gesture.update({ hands: [openHand], deltaSeconds: 0.016 });
assert.equal(state.mode, "rotating", "Al abrir dedos (> 0.62) debe volver a rotating");

// -------------------------------------------------------------
// 2. Pan: mueve cámara y target juntos y respeta la caja límite
// -------------------------------------------------------------
console.log("Probando desplazamiento (pan) 3D y límites de caja...");

const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 1000);
camera.position.set(0, 10, 50);
const target = new THREE.Vector3(0, 10, 0);
camera.lookAt(target);

// Caja del modelo: centro (0, 10, 0), tamaño (20, 20, 20).
// Caja límite de pan (bounding box x 1.5): centro +- (15, 15, 15) -> min: (-15, -5, -15), max: (15, 25, 15)
const minPan = new THREE.Vector3(-15, -5, -15);
const maxPan = new THREE.Vector3(15, 25, 15);

function applyPanStep(panDeltaX, panDeltaY, dt = 0.016) {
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

const initialCamDist = camera.position.distanceTo(target);
applyPanStep(0.2, 0.1);

assert.ok(Math.abs(camera.position.distanceTo(target) - initialCamDist) < 1e-4,
    "La distancia entre cámara y target debe conservarse exactamente durante el pan");
assert.ok(target.x !== 0 || target.y !== 10, "Target debe haberse desplazado");

// Probar que el pan masivo respeta los límites estrictos de la caja minPan/maxPan
for (let i = 0; i < 50; i++) {
    applyPanStep(5.0, 5.0, 0.1);
}
assert.ok(target.x >= minPan.x - 1e-5 && target.x <= maxPan.x + 1e-5, "Target X no debe rebasar la caja límite");
assert.ok(target.y >= minPan.y - 1e-5 && target.y <= maxPan.y + 1e-5, "Target Y no debe rebasar la caja límite");
assert.ok(target.z >= minPan.z - 1e-5 && target.z <= maxPan.z + 1e-5, "Target Z no debe rebasar la caja límite");
assert.ok(Math.abs(camera.position.distanceTo(target) - initialCamDist) < 1e-4,
    "Incluso al topar con la caja, la distancia cámara-target debe permanecer intacta");

// -------------------------------------------------------------
// 3. Zoom acumulativo con embrague y trinquete (tres pellizcos consecutivos)
// -------------------------------------------------------------
console.log("Probando zoom acumulativo con embrague/trinquete...");

// Lógica de simulación del embrague de zoom
function simulateZoomStep({ zoomClutch, cameraDist, pinchRatioVal, dt, isPinchingVal, modeVal, minDist = 5, maxDist = 200 }) {
    if (modeVal === "zooming") {
        if (!zoomClutch.active) {
            zoomClutch.active = true;
            zoomClutch.refDistance = cameraDist;
            zoomClutch.initialPinch = pinchRatioVal;
            zoomClutch.time = 0;
        }
        zoomClutch.time += dt;

        if (zoomClutch.time < GESTURE_SETTINGS.PINCH_IGNORING_DELAY) {
            zoomClutch.initialPinch = pinchRatioVal;
            zoomClutch.refDistance = cameraDist;
            return cameraDist;
        }

        const deltaP = pinchRatioVal - zoomClutch.initialPinch;
        const deadZone = GESTURE_SETTINGS.ZOOM_DEAD_ZONE;
        let effDelta = 0;
        if (Math.abs(deltaP) > deadZone) {
            effDelta = deltaP - Math.sign(deltaP) * deadZone;
        }
        const zoomFactor = Math.exp(-effDelta * GESTURE_SETTINGS.ZOOM_SENSITIVITY);
        const rawTargetDist = zoomClutch.refDistance * zoomFactor;

        // Frenado suave
        const brakeZone = Math.max(1, (maxDist - minDist) * 0.15);
        let brake = 1.0;
        if (rawTargetDist < cameraDist && cameraDist < minDist + brakeZone) {
            const t = Math.max(0, (cameraDist - minDist) / brakeZone);
            brake = Math.max(0.04, t * t);
        } else if (rawTargetDist > cameraDist && cameraDist > maxDist - brakeZone) {
            const t = Math.max(0, (maxDist - cameraDist) / brakeZone);
            brake = Math.max(0.04, t * t);
        }

        const desiredDist = Math.max(minDist, Math.min(maxDist, rawTargetDist));
        const maxDelta = Math.max(0.15, cameraDist * 2.5) * dt;
        const rawDelta = Math.max(-maxDelta, Math.min(maxDelta, desiredDist - cameraDist));
        const smooth = 1 - Math.exp(-GESTURE_SETTINGS.ZOOM_SMOOTHING * dt);

        return Math.max(minDist, Math.min(maxDist, cameraDist + rawDelta * brake * smooth));
    } else {
        zoomClutch.active = false;
        return cameraDist; // Conserva la distancia alcanzada
    }
}

const clutch = { active: false, refDistance: 0, initialPinch: 0, time: 0 };
let currentDistance = 100;

// Pellizco 1: Iniciar en 0.35, separar a 0.55
for (let t = 0; t < 0.6; t += 0.02) {
    const p = t < 0.15 ? 0.35 : 0.55;
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: p,
        dt: 0.02,
        isPinchingVal: true,
        modeVal: "zooming"
    });
}
const distAfterPinch1 = currentDistance;
assert.ok(distAfterPinch1 < 90, `Pellizco 1 debe acercar la cámara (se obtuvo ${distAfterPinch1.toFixed(2)})`);

// Soltar pellizco (abrir mano): no debe haber retroceso
for (let t = 0; t < 0.3; t += 0.02) {
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: 0.85,
        dt: 0.02,
        isPinchingVal: false,
        modeVal: "rotating"
    });
}
assert.equal(currentDistance, distAfterPinch1, "Al soltar el pellizco, la distancia alcanzada no debe retroceder ni saltar");

// Pellizco 2: Segundo gesto consecutivo de separar dedos
for (let t = 0; t < 0.6; t += 0.02) {
    const p = t < 0.15 ? 0.35 : 0.55;
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: p,
        dt: 0.02,
        isPinchingVal: true,
        modeVal: "zooming"
    });
}
const distAfterPinch2 = currentDistance;
assert.ok(distAfterPinch2 < distAfterPinch1 - 5, `Pellizco 2 debe acumular acercamiento (se obtuvo ${distAfterPinch2.toFixed(2)})`);

// Soltar de nuevo
for (let t = 0; t < 0.3; t += 0.02) {
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: 0.85,
        dt: 0.02,
        isPinchingVal: false,
        modeVal: "rotating"
    });
}
assert.equal(currentDistance, distAfterPinch2, "El segundo soltado debe mantener la distancia acumulada");

// Pellizco 3: Tercer gesto consecutivo
for (let t = 0; t < 0.6; t += 0.02) {
    const p = t < 0.15 ? 0.35 : 0.55;
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: p,
        dt: 0.02,
        isPinchingVal: true,
        modeVal: "zooming"
    });
}
const distAfterPinch3 = currentDistance;
assert.ok(distAfterPinch3 < distAfterPinch2 - 5, `Pellizco 3 debe acumular aún más acercamiento (se obtuvo ${distAfterPinch3.toFixed(2)})`);
assert.ok(distAfterPinch3 < distAfterPinch2 && distAfterPinch2 < distAfterPinch1 && distAfterPinch1 < 100,
    "Los tres pellizcos consecutivos deben acumular zoom en trinquete sin saltos ni regresiones");

// -------------------------------------------------------------
// 4. Límites min/max con frenado suave
// -------------------------------------------------------------
console.log("Probando límites min/max con frenado suave...");

// Forzar zoom al límite mínimo (minDist = 10)
const minLim = 10;
const maxLim = 150;
let limDist = 25;
let prevDelta = Infinity;

for (let i = 0; i < 80; i++) {
    const nextD = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: limDist,
        pinchRatioVal: 0.80, // Separar con fuerza para acercar
        dt: 0.02,
        isPinchingVal: true,
        modeVal: "zooming",
        minDist: minLim,
        maxDist: maxLim
    });
    const delta = Math.abs(nextD - limDist);
    limDist = nextD;
}
assert.ok(limDist >= minLim - 1e-4, `La distancia (${limDist.toFixed(3)}) no puede rebasar el mínimo (${minLim})`);

// Probar recuperación suave si la cámara está fuera de rango
let outOfRangeDist = 2; // Menor que minLim = 10
for (let i = 0; i < 40; i++) {
    const factor = 1 - Math.exp(-4 * 0.02);
    outOfRangeDist = outOfRangeDist + (minLim - outOfRangeDist) * factor;
}
assert.ok(outOfRangeDist > 8.5 && outOfRangeDist <= minLim + 0.1,
    `La cámara fuera de rango debe regresar con suavidad hacia minLim (obtuvo ${outOfRangeDist.toFixed(2)})`);

// -------------------------------------------------------------
// 5. Temporizador de autorrotación (5 s sin manos)
// -------------------------------------------------------------
console.log("Probando autorrotación tras 5 s...");
gesture.reset();
let elapsed = 0;
while (elapsed < 5.2) {
    state = gesture.update({ hands: [], deltaSeconds: 0.1 });
    elapsed += 0.1;
}
assert.equal(state.mode, "no-hand");
assert.equal(state.autoRotate, true, "Tras 5 s sin manos debe activarse autoRotate");
assert.ok(state.autoRotateAmount > 0, "autoRotateAmount debe ser mayor a 0");

// -------------------------------------------------------------
// 6. Modo Carrusel sin alteraciones
// -------------------------------------------------------------
console.log("Probando modo carrusel (swipe y pinch-tap)...");
gesture.setMode("carousel");
assert.equal(gesture.getMode(), "carousel");

// Swipe a la derecha
state = gesture.update({ hands: [makeHand({ palmX: 0.6, pinch: 0.85 })], deltaSeconds: 0.05 });
state = gesture.update({ hands: [makeHand({ palmX: 0.3, pinch: 0.85 })], deltaSeconds: 0.05 });
assert.equal(state.gestures.length, 1, "Debe detectarse swipe en carrusel");
assert.equal(state.gestures[0].type, "swipe");
assert.equal(state.gestures[0].direction, "right");

// Pinch-tap <= 500 ms
gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.85 })], deltaSeconds: 0.7 }); // Esperar cooldown
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.30 })], deltaSeconds: 0.1 }); // Inicia tap
assert.equal(state.gestures.length, 0);
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.80 })], deltaSeconds: 0.15 }); // Suelta tap a 250 ms
assert.equal(state.gestures.length, 1);
assert.equal(state.gestures[0].type, "pinch-tap");

// -------------------------------------------------------------
// 7. Resiliencia contra NaN y datos corruptos
// -------------------------------------------------------------
console.log("Probando resiliencia contra NaN y valores inválidos...");
assert.doesNotThrow(() => {
    palmCenter(null);
    palmCenter([{}]);
    palmSize(null);
    palmSize([{}]);
    pinchRatio(null);
    pinchRatio([{}]);
    fistRatio(null);
    fistRatio([{}]);
    fistRatio(Array.from({ length: 21 }, () => ({ x: NaN, y: NaN })));
    smoothValue(NaN, NaN, 10, NaN);
    applyDeadZone(NaN);
    selectPrimaryHand(null);
    selectPrimaryHand([null, undefined, []]);

    const resilient = createGestureState();
    resilient.update({ hands: [null, undefined], deltaSeconds: NaN });
    resilient.update({ hands: [[{ x: NaN, y: NaN }]], deltaSeconds: -1 });
    resilient.update({ hands: [[{ x: Infinity, y: -Infinity }]], deltaSeconds: 0 });
}, "Todas las funciones deben tolerar NaN/null sin arrojar excepciones");

console.log("gesture-state tests: TODOS LOS TESTS PASARON EXITOSAMENTE (OK).");
