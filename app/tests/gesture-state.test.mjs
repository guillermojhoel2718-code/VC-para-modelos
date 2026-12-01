import assert from "node:assert/strict";
import * as THREE from "three";
import {
    createGestureState,
    createOneEuroFilter,
    palmCenter,
    palmSize,
    pinchMidpoint,
    landmarkToNdc,
    edgeAttenuationFactor,
    pinchRatio,
    fistRatio,
    selectPrimaryHand,
    smoothValue,
    applyDeadZone,
    GESTURE_SETTINGS
} from "../src/gesture-state.js";
import {
    DETECTION_INTERVAL_MS,
    ZOOM_MIN_RADIUS_FACTOR,
    ZOOM_MAX_RADIUS_FACTOR,
    PAN_BOUNDS_SCALE,
    computeZoomAnchor,
    applyAnchoredZoomStep,
    computeZoomStepDistance
} from "../src/hand-controls.js";

/**
 * Helper para generar una mano anatómica configurable con 21 landmarks.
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
    hand[0] = { x: wristX, y: wristY };
    hand[5] = { x: palmX - 0.08, y: palmY };
    hand[9] = { x: palmX, y: palmY };
    hand[13] = { x: palmX + 0.06, y: palmY };
    hand[17] = { x: palmX + 0.11, y: palmY + 0.02 };

    const size = Math.hypot(palmX - wristX, palmY - wristY);

    if (fist) {
        const d = size * fistTipDist;
        hand[8] = { x: palmX - 0.02, y: palmY + d };
        hand[12] = { x: palmX, y: palmY + d };
        hand[16] = { x: palmX + 0.02, y: palmY + d };
        hand[20] = { x: palmX + 0.04, y: palmY + d };
        hand[4] = { x: palmX - 0.05, y: palmY + d };
    } else {
        hand[12] = { x: palmX, y: palmY - size * 0.95 };
        hand[16] = { x: palmX + 0.05, y: palmY - size * 0.90 };
        hand[20] = { x: palmX + 0.09, y: palmY - size * 0.85 };

        const targetPinchDist = size * pinch;
        hand[4] = { x: palmX - targetPinchDist / 2, y: palmY - 0.1 };
        hand[8] = { x: palmX + targetPinchDist / 2, y: palmY - 0.1 };
    }

    return hand;
}

console.log("Iniciando pruebas de gesture-state y control 3D...");

// -------------------------------------------------------------
// 0. Verificación de nuevas constantes de sensibilidad y muestreo
// -------------------------------------------------------------
assert.equal(GESTURE_SETTINGS.ROTATION_SENSITIVITY, 7.8, "ROTATION_SENSITIVITY debe ser 7.8");
assert.equal(GESTURE_SETTINGS.PAN_SENSITIVITY, 2.7, "PAN_SENSITIVITY debe ser 2.7");
assert.equal(GESTURE_SETTINGS.ZOOM_SENSITIVITY, 3.3, "ZOOM_SENSITIVITY debe ser 3.3");
assert.equal(DETECTION_INTERVAL_MS, 25, "DETECTION_INTERVAL_MS debe ser 25 ms");
assert.equal(ZOOM_MIN_RADIUS_FACTOR, 0.35, "Límite mínimo de zoom debe ser 0.35x");
assert.equal(ZOOM_MAX_RADIUS_FACTOR, 4.0, "Límite máximo de zoom debe ser 4.0x");
assert.equal(PAN_BOUNDS_SCALE, 1.5, "Caja límite de pan debe ser 1.5x");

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

// Histéresis de puño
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

// Histéresis de zoom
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

assert.ok(
    Math.abs(camera.position.distanceTo(target) - initialCamDist) < 1e-4,
    "La distancia entre cámara y target debe conservarse exactamente durante el pan"
);
assert.ok(target.x !== 0 || target.y !== 10, "Target debe haberse desplazado");

for (let i = 0; i < 50; i++) {
    applyPanStep(5.0, 5.0, 0.1);
}
assert.ok(target.x >= minPan.x - 1e-5 && target.x <= maxPan.x + 1e-5, "Target X no debe rebasar la caja límite");
assert.ok(target.y >= minPan.y - 1e-5 && target.y <= maxPan.y + 1e-5, "Target Y no debe rebasar la caja límite");
assert.ok(target.z >= minPan.z - 1e-5 && target.z <= maxPan.z + 1e-5, "Target Z no debe rebasar la caja límite");
assert.ok(
    Math.abs(camera.position.distanceTo(target) - initialCamDist) < 1e-4,
    "Incluso al topar con la caja, la distancia cámara-target debe permanecer intacta"
);

// -------------------------------------------------------------
// 3. Zoom acumulativo con embrague y trinquete (tres pellizcos consecutivos)
// -------------------------------------------------------------
console.log("Probando zoom acumulativo con embrague/trinquete...");

function simulateZoomStep({ zoomClutch, cameraDist, pinchRatioVal, dt, modeVal, minDist = 5, maxDist = 200 }) {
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
        return computeZoomStepDistance({
            currentDistance: cameraDist,
            refDistance: zoomClutch.refDistance,
            zoomFactor,
            minDistance: minDist,
            maxDistance: maxDist,
            dt
        });
    }
    zoomClutch.active = false;
    return cameraDist;
}

const clutch = { active: false, refDistance: 0, initialPinch: 0, time: 0 };
let currentDistance = 100;

for (let t = 0; t < 0.6; t += 0.02) {
    const p = t < 0.15 ? 0.35 : 0.55;
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: p,
        dt: 0.02,
        modeVal: "zooming"
    });
}
const distAfterPinch1 = currentDistance;
assert.ok(distAfterPinch1 < 85, `Pellizco 1 debe acercar la cámara con mayor rapidez (se obtuvo ${distAfterPinch1.toFixed(2)})`);

for (let t = 0; t < 0.3; t += 0.02) {
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: 0.85,
        dt: 0.02,
        modeVal: "rotating"
    });
}
assert.equal(currentDistance, distAfterPinch1, "Al soltar el pellizco, la distancia alcanzada no debe retroceder");

for (let t = 0; t < 0.6; t += 0.02) {
    const p = t < 0.15 ? 0.35 : 0.55;
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: p,
        dt: 0.02,
        modeVal: "zooming"
    });
}
const distAfterPinch2 = currentDistance;
assert.ok(distAfterPinch2 < distAfterPinch1 - 5, `Pellizco 2 debe acumular acercamiento (${distAfterPinch2.toFixed(2)})`);

for (let t = 0; t < 0.3; t += 0.02) {
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: 0.85,
        dt: 0.02,
        modeVal: "rotating"
    });
}
assert.equal(currentDistance, distAfterPinch2, "El segundo soltado debe mantener la distancia acumulada");

for (let t = 0; t < 0.6; t += 0.02) {
    const p = t < 0.15 ? 0.35 : 0.55;
    currentDistance = simulateZoomStep({
        zoomClutch: clutch,
        cameraDist: currentDistance,
        pinchRatioVal: p,
        dt: 0.02,
        modeVal: "zooming"
    });
}
const distAfterPinch3 = currentDistance;
assert.ok(distAfterPinch3 < distAfterPinch2 - 5, `Pellizco 3 debe acumular aún más acercamiento (${distAfterPinch3.toFixed(2)})`);

// -------------------------------------------------------------
// 4. Límites de zoom (0,35× y 4× del radio del modelo) y frenado suave
// -------------------------------------------------------------
console.log("Probando límites estrictos 0.35x y 4.0x con frenado suave...");

const modelRadius = 20;
const minLim = modelRadius * ZOOM_MIN_RADIUS_FACTOR; // 7.0
const maxLim = modelRadius * ZOOM_MAX_RADIUS_FACTOR; // 80.0

// Acercar con fuerza hacia el límite mínimo (0.35 * radius = 7.0)
let limDist = 22;
let stepOutsideBrake = 0;
let stepInsideBrake = 0;
clutch.active = false;

for (let i = 0; i < 90; i++) {
    const nextD = computeZoomStepDistance({
        currentDistance: limDist,
        refDistance: 22,
        zoomFactor: 0.1, // Pide acercar muy por debajo de minLim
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
assert.ok(limDist >= minLim - 1e-6, `La distancia (${limDist.toFixed(4)}) nunca debe cruzar 0.35x radio (${minLim})`);
assert.ok(stepInsideBrake < stepOutsideBrake, "El frenado suave debe reducir el paso al entrar en el 15% extremo inferior");

// Alejar con fuerza hacia el límite máximo (4.0 * radius = 80.0)
limDist = 55;
for (let i = 0; i < 90; i++) {
    limDist = computeZoomStepDistance({
        currentDistance: limDist,
        refDistance: 55,
        zoomFactor: 5.0, // Pide alejar muy por encima de maxLim
        minDistance: minLim,
        maxDistance: maxLim,
        dt: 0.02
    });
}
assert.ok(limDist <= maxLim + 1e-6, `La distancia (${limDist.toFixed(4)}) nunca debe cruzar 4.0x radio (${maxLim})`);

// -------------------------------------------------------------
// 5. Ancla de zoom fija y zoom hacia el punto (estilo Google Maps)
// -------------------------------------------------------------
console.log("Probando ancla fija de zoom hacia el punto (Raycaster + plano de respaldo)...");

// A. Conversión de punto medio índice-pulgar a NDC corrigiendo espejo X
const rightSideHand = makeHand({ wristX: 0.25, palmX: 0.25, palmY: 0.35, pinch: 0.32 });
const midPt = pinchMidpoint(rightSideHand);
assert.ok(Math.abs(midPt.x - 0.25) < 1e-6, "El punto medio X en imagen cruda debe ser 0.25");
const mirroredNdc = landmarkToNdc(midPt, { mirrored: true });
assert.ok(mirroredNdc.x > 0.45, "Con espejo CSS activo, rawX=0.25 (izquierda cruda) debe mapear a la derecha en pantalla (NDC X > 0)");
assert.ok(mirroredNdc.y > 0.45, "Arriba en imagen (y < 0.5) debe mapear a NDC Y > 0");

// B. Raycaster golpea edificio desplazado del origen -> usa el punto exacto de la malla como ancla
const zoomCam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 1000);
zoomCam.position.set(0, 15, 40);
const zoomTarget = new THREE.Vector3(0, 0, 0);
zoomCam.lookAt(zoomTarget);
zoomCam.updateProjectionMatrix();
zoomCam.updateMatrixWorld();

const sceneModel = new THREE.Group();
const offCenterWing = new THREE.Mesh(
    new THREE.BoxGeometry(8, 6, 8),
    new THREE.MeshBasicMaterial()
);
offCenterWing.position.set(10, 3, 0);
sceneModel.add(offCenterWing);
sceneModel.updateMatrixWorld(true);

// Proyectar el centro del edificio lateral a NDC para simular que el usuario apunta allí al pellizcar
const wingWorldPos = new THREE.Vector3(10, 3, 0);
const projectedWingNdc = wingWorldPos.clone().project(zoomCam);

const modelAnchorRes = computeZoomAnchor({
    ndc: { x: projectedWingNdc.x, y: projectedWingNdc.y },
    camera: zoomCam,
    target: zoomTarget,
    object: sceneModel
});
assert.equal(modelAnchorRes.source, "model", "Cuando el rayo intersecta el modelo debe usar 'model' como fuente de ancla");
assert.ok(Math.abs(modelAnchorRes.point.x - 10) < 1.5, "El ancla debe ubicarse sobre el ala lateral apuntada (x ~ 10)");

// C. Si el usuario apunta fuera de la geometría, intersecta con el plano perpendicular a la vista por target
const emptySpaceAnchorRes = computeZoomAnchor({
    ndc: { x: -0.75, y: 0.65 },
    camera: zoomCam,
    target: zoomTarget,
    object: sceneModel
});
assert.equal(emptySpaceAnchorRes.source, "plane", "Sin intersección en malla debe usar el plano perpendicular a la vista");
const camForward = zoomCam.getWorldDirection(new THREE.Vector3());
const planeOrthogonality = emptySpaceAnchorRes.point.clone().sub(zoomTarget).dot(camForward);
assert.ok(Math.abs(planeOrthogonality) < 1e-4, "El ancla de respaldo debe yacer en el plano perpendicular a la vista que pasa por target");

// D. Durante un pellizco continuo, el ancla permanece FIJA y cámara + target avanzan hacia ella con el mismo factor
const fixedAnchor = modelAnchorRes.point.clone();
const panBoxMin = new THREE.Vector3(-18, -2, -18);
const panBoxMax = new THREE.Vector3(18, 20, 18);

const startCamToAnchor = zoomCam.position.distanceTo(fixedAnchor);
const startTargetToAnchor = zoomTarget.distanceTo(fixedAnchor);
const startCamToTarget = zoomCam.position.distanceTo(zoomTarget);

// Simular varios pasos de zoom acercando a la mitad de la distancia (sin recalcular fixedAnchor aunque la mano tiemble)
const desiredNextDist = startCamToTarget * 0.5;
const stepApplied = applyAnchoredZoomStep({
    camera: zoomCam,
    target: zoomTarget,
    anchor: fixedAnchor,
    nextDistance: desiredNextDist,
    minPan: panBoxMin,
    maxPan: panBoxMax
});
assert.equal(stepApplied, true);

const endCamToAnchor = zoomCam.position.distanceTo(fixedAnchor);
const endTargetToAnchor = zoomTarget.distanceTo(fixedAnchor);
const camFactor = endCamToAnchor / startCamToAnchor;
const targetFactor = endTargetToAnchor / startTargetToAnchor;

assert.ok(Math.abs(camFactor - 0.5) < 1e-4, "La cámara debe acercarse al ancla con factor 0.5");
assert.ok(Math.abs(targetFactor - 0.5) < 1e-4, "controls.target debe acercarse al ancla con el mismo factor 0.5");
assert.ok(zoomTarget.x > 4.0, "controls.target debe desplazarse hacia el edificio lateral apuntado (x > 4)");

// E. Incluso forzando zoom extremo hacia un ancla lejana, controls.target nunca sale de la caja límite 1,5×
const farAnchor = new THREE.Vector3(80, 50, -80);
applyAnchoredZoomStep({
    camera: zoomCam,
    target: zoomTarget,
    anchor: farAnchor,
    nextDistance: desiredNextDist * 0.6,
    minPan: panBoxMin,
    maxPan: panBoxMax
});
assert.ok(
    zoomTarget.x >= panBoxMin.x - 1e-5 && zoomTarget.x <= panBoxMax.x + 1e-5 &&
    zoomTarget.y >= panBoxMin.y - 1e-5 && zoomTarget.y <= panBoxMax.y + 1e-5 &&
    zoomTarget.z >= panBoxMin.z - 1e-5 && zoomTarget.z <= panBoxMax.z + 1e-5,
    "controls.target nunca debe salir de la caja límite de pan 1.5x durante el zoom al punto"
);

// -------------------------------------------------------------
// 6. Reinicio de referencias al perder/recuperar la mano, descarte de 2 frames y bordes
// -------------------------------------------------------------
console.log("Probando pérdida/recuperación de mano, descarte de 2 frames y atenuación en bordes...");

const recoveryGesture = createGestureState({ mirrored: true });
// Mano activa moviéndose en el lado izquierdo
recoveryGesture.update({ hands: [makeHand({ wristX: 0.30, palmX: 0.30, pinch: 0.85 })], deltaSeconds: 0.025 });
state = recoveryGesture.update({ hands: [makeHand({ wristX: 0.35, palmX: 0.35, pinch: 0.85 })], deltaSeconds: 0.025 });
assert.ok(Math.abs(state.rotationY) > 0, "Debe rotar normalmente antes de perder la mano");

// Mano sale del cuadro -> reinicia referencias y entra en periodo de gracia
state = recoveryGesture.update({ hands: [], deltaSeconds: 0.05 });
assert.equal(state.mode, "no-hand");
assert.equal(state.inGracePeriod, true, "Al perder una mano activa debe activarse el periodo de gracia (~300 ms)");
assert.equal(state.rotationX, 0);
assert.equal(state.rotationY, 0);
assert.equal(state.panDeltaX, 0);
assert.equal(state.zoomFactor, 1);

// La mano reaparece de golpe al otro extremo de la pantalla (palmX = 0.78)
const reappearedFarHand1 = makeHand({ wristX: 0.78, palmX: 0.78, pinch: 0.85 });
const reappearedFarHand2 = makeHand({ wristX: 0.80, palmX: 0.80, pinch: 0.85 });
const reappearedSmoothHand3 = makeHand({ wristX: 0.82, palmX: 0.82, pinch: 0.85 });

// Frame 1 tras reaparecer: descartado (enganche sin delta)
const reentry1 = recoveryGesture.update({ hands: [reappearedFarHand1], deltaSeconds: 0.025 });
assert.equal(reentry1.reentryStabilizing, true, "Frame 1 tras reaparecer debe marcarse en estabilización");
assert.equal(reentry1.rotationY, 0, "Frame 1 tras reaparecer no debe producir salto de rotación");
assert.equal(reentry1.panDeltaX, 0);
assert.equal(reentry1.zoomFactor, 1);

// Frame 2 tras reaparecer: descartado también (REENTRY_SKIP_FRAMES = 2)
const reentry2 = recoveryGesture.update({ hands: [reappearedFarHand2], deltaSeconds: 0.025 });
assert.equal(reentry2.reentryStabilizing, true, "Frame 2 tras reaparecer también debe descartarse");
assert.equal(reentry2.rotationY, 0, "Frame 2 tras reaparecer debe tener delta cero");

// Frame 3 tras reaparecer: movimiento suave retomado sin salto acumulado desde 0.35 -> 0.82
const reentry3 = recoveryGesture.update({ hands: [reappearedSmoothHand3], deltaSeconds: 0.025 });
assert.equal(reentry3.reentryStabilizing, false, "Frame 3 ya debe operar normalmente");
assert.ok(Math.abs(reentry3.rotationY) > 0 && Math.abs(reentry3.rotationY) < 0.3, "Frame 3 debe producir solo el delta suave 0.80 -> 0.82");

// Salto espurio (> MAX_PALM_JUMP) en un solo frame sin perder la mano: descartado
const teleportJump = recoveryGesture.update({ hands: [makeHand({ wristX: 0.20, palmX: 0.20, pinch: 0.85 })], deltaSeconds: 0.025 });
assert.equal(teleportJump.rotationY, 0, "Un salto espurio mayor a MAX_PALM_JUMP debe descartarse sin giro brusco");

// Atenuación cerca del borde (landmarks fuera de [0.03, 0.97])
const centerHand = makeHand({ wristX: 0.5, palmX: 0.5 });
const edgeHand = makeHand({ wristX: 0.96, palmX: 0.90 }); // hand[17].x = 1.01 (fuera de [0.03, 0.97])
assert.equal(edgeAttenuationFactor(centerHand), 1, "Mano centrada debe tener factor de borde 1.0");
assert.ok(edgeAttenuationFactor(edgeHand) < 0.2, "Mano con landmarks fuera de [0.03, 0.97] debe atenuar fuertemente el movimiento");

// Filtro One Euro: atenúa micro-temblor y responde rápido a desplazamiento real
const euroFilter = createOneEuroFilter();
euroFilter.filter(0.5, 0.025);
const jitterFiltered = euroFilter.filter(0.502, 0.025);
assert.ok(Math.abs(jitterFiltered - 0.5) < 0.0006, "Filtro One Euro debe amortiguar micro-temblor de baja amplitud");

// -------------------------------------------------------------
// 7. Periodo de gracia (~300 ms) e inhibición de autorrotación (5 s sin manos)
// -------------------------------------------------------------
console.log("Probando periodo de gracia (~300 ms) y autorrotación tras 5 s...");

const graceGesture = createGestureState({ mirrored: true });
graceGesture.update({ hands: [openHand], deltaSeconds: 0.025 });

// Perder la mano durante 250 ms (< 300 ms): sigue en periodo de gracia y autoRotate = false
for (let i = 0; i < 5; i++) {
    state = graceGesture.update({ hands: [], deltaSeconds: 0.05 });
    assert.equal(state.inGracePeriod, true, "Durante los primeros 250 ms debe mantenerse en periodo de gracia");
    assert.equal(state.autoRotate, false, "La autorrotación NO debe arrancar durante el periodo de gracia");
}

// A los 350 ms totales (> 300 ms): termina el periodo de gracia y recién comienza la cuenta de 5 s
state = graceGesture.update({ hands: [], deltaSeconds: 0.10 });
assert.equal(state.inGracePeriod, false, "Superados los 300 ms debe finalizar el periodo de gracia");
assert.equal(state.autoRotate, false, "Al terminar la gracia aún faltan los 5 s de inactividad");

// Avanzar 4.8 s después de la gracia (total 5.15 s desde que se perdió la mano, pero solo 4.85 s fuera de gracia)
for (let i = 0; i < 48; i++) {
    state = graceGesture.update({ hands: [], deltaSeconds: 0.1 });
}
assert.equal(state.autoRotate, false, "La autorrotación no debe haberse adelantado durante los 300 ms de gracia");

// Avanzar 0.3 s adicionales (> 5.0 s fuera de gracia): ahora sí arranca autoRotate
for (let i = 0; i < 3; i++) {
    state = graceGesture.update({ hands: [], deltaSeconds: 0.1 });
}
assert.equal(state.autoRotate, true, "Tras cumplirse los 5 s posteriores al periodo de gracia debe activarse autoRotate");
assert.ok(state.autoRotateAmount > 0, "autoRotateAmount debe ser mayor a 0");

// También verificar tras reset limpio (sin mano previa)
gesture.reset();
let elapsed = 0;
while (elapsed < 5.2) {
    state = gesture.update({ hands: [], deltaSeconds: 0.1 });
    elapsed += 0.1;
}
assert.equal(state.mode, "no-hand");
assert.equal(state.autoRotate, true, "Tras 5 s desde reset limpio debe activarse autoRotate");

// -------------------------------------------------------------
// 8. Modo Carrusel sin alteraciones
// -------------------------------------------------------------
console.log("Probando modo carrusel (swipe y pinch-tap)...");
gesture.setMode("carousel");
assert.equal(gesture.getMode(), "carousel");

state = gesture.update({ hands: [makeHand({ palmX: 0.6, pinch: 0.85 })], deltaSeconds: 0.05 });
state = gesture.update({ hands: [makeHand({ palmX: 0.3, pinch: 0.85 })], deltaSeconds: 0.05 });
assert.equal(state.gestures.length, 1, "Debe detectarse swipe en carrusel");
assert.equal(state.gestures[0].type, "swipe");
assert.equal(state.gestures[0].direction, "right");

gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.85 })], deltaSeconds: 0.7 });
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.30 })], deltaSeconds: 0.1 });
assert.equal(state.gestures.length, 0);
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.80 })], deltaSeconds: 0.15 });
assert.equal(state.gestures.length, 1);
assert.equal(state.gestures[0].type, "pinch-tap");

// -------------------------------------------------------------
// 9. Resiliencia contra NaN y datos corruptos
// -------------------------------------------------------------
console.log("Probando resiliencia contra NaN y valores inválidos...");
assert.doesNotThrow(() => {
    palmCenter(null);
    palmCenter([{}]);
    palmSize(null);
    palmSize([{}]);
    pinchMidpoint(null);
    landmarkToNdc(null);
    edgeAttenuationFactor(null);
    edgeAttenuationFactor([{ x: NaN, y: NaN }]);
    pinchRatio(null);
    pinchRatio([{}]);
    fistRatio(null);
    fistRatio([{}]);
    fistRatio(Array.from({ length: 21 }, () => ({ x: NaN, y: NaN })));
    smoothValue(NaN, NaN, 10, NaN);
    applyDeadZone(NaN);
    selectPrimaryHand(null);
    selectPrimaryHand([null, undefined, []]);

    const f = createOneEuroFilter();
    f.filter(NaN, NaN);
    f.reset(NaN);

    const resilient = createGestureState();
    resilient.update({ hands: [null, undefined], deltaSeconds: NaN });
    resilient.update({ hands: [[{ x: NaN, y: NaN }]], deltaSeconds: -1 });
    resilient.update({ hands: [[{ x: Infinity, y: -Infinity }]], deltaSeconds: 0 });
}, "Todas las funciones deben tolerar NaN/null sin arrojar excepciones");

console.log("gesture-state tests: TODOS LOS TESTS PASARON EXITOSAMENTE (OK).");
