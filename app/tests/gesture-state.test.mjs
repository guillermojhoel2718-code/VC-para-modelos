import assert from "node:assert/strict";
import { createGestureState, palmCenter, smoothValue, applyDeadZone } from "../src/gesture-state.js";

const gesture = createGestureState();
const handAt = (x, y = 0.5) => Array.from({ length: 21 }, () => ({ x, y }));

// 1. Detección inicial de una mano estacionaria
let state = gesture.update({ hands: [handAt(0.5)], deltaSeconds: 0.016 });
assert.equal(state.rotationY, 0, "initial stationary hand should not rotate");
assert.equal(state.mode, "one-hand");

// 2. Movimiento de mano genera rotación
state = gesture.update({ hands: [handAt(0.55)], deltaSeconds: 0.016 });
assert.ok(Math.abs(state.rotationY) > 0, "moving hand should create a rotation delta");
const firstRotationDelta = Math.abs(state.rotationY);

// 3. Mano detenida detiene la rotación
state = gesture.update({ hands: [handAt(0.55)], deltaSeconds: 0.016 });
assert.equal(state.rotationY, 0, "stationary hand should stop rotation");

// 4. Temporizador de autorrotación tras 5 segundos sin manos
let elapsed = 0;
while (elapsed < 5.1) {
    state = gesture.update({ hands: [], deltaSeconds: 0.1 });
    elapsed += 0.1;
}
assert.equal(state.autoRotate, true, "five seconds without hands should enable auto rotation");
assert.ok(Number.isFinite(firstRotationDelta));

// 5. Prueba de dos manos (modo zoom)
const hand1 = handAt(0.3, 0.5);
const hand2 = handAt(0.7, 0.5);
state = gesture.update({ hands: [hand1, hand2], deltaSeconds: 0.016 });
assert.equal(state.mode, "two-hands", "two hands should trigger two-hands mode");
assert.equal(state.zoomRatio, 1, "initial two hands zoomRatio should be 1");

// Acercar las manos (distancia se reduce, zoomRatio aumenta para alejar/acercar)
const hand1Closer = handAt(0.4, 0.5);
const hand2Closer = handAt(0.6, 0.5);
state = gesture.update({ hands: [hand1Closer, hand2Closer], deltaSeconds: 0.016 });
assert.ok(Number.isFinite(state.zoomRatio), "zoomRatio should remain finite");
assert.ok(state.zoomRatio > 1, "hands moving closer should increase zoomRatio");

// 6. Resiliencia ante datos corruptos / NaN
assert.doesNotThrow(() => {
    palmCenter(null);
    palmCenter([{}]);
    smoothValue(NaN, NaN, 10, NaN);
    applyDeadZone(NaN);
    gesture.update({ hands: [null, undefined], deltaSeconds: NaN });
    gesture.update({ hands: [[{ x: NaN, y: NaN }]], deltaSeconds: -1 });
}, "functions must never throw or corrupt on NaN/null");

// 7. Reset
gesture.reset();
assert.equal(gesture.mode, "no-hand");

console.log("gesture-state simulation: OK");
