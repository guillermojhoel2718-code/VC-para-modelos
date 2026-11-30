import assert from "node:assert/strict";
import { createGestureState } from "../src/gesture-state.js";

const gesture = createGestureState();
const handAt = (x, y = 0.5) => Array.from({ length: 21 }, () => ({ x, y }));

let state = gesture.update({ hands: [handAt(0.5)], deltaSeconds: 0.016 });
assert.equal(state.rotationY, 0, "initial stationary hand should not rotate");

state = gesture.update({ hands: [handAt(0.55)], deltaSeconds: 0.016 });
assert.ok(Math.abs(state.rotationY) > 0, "moving hand should create a rotation delta");
const firstRotationDelta = Math.abs(state.rotationY);

state = gesture.update({ hands: [handAt(0.55)], deltaSeconds: 0.016 });
assert.equal(state.rotationY, 0, "stationary hand should stop rotation");

let elapsed = 0;
while (elapsed < 5.1) {
    state = gesture.update({ hands: [], deltaSeconds: 0.1 });
    elapsed += 0.1;
}
assert.equal(state.autoRotate, true, "five seconds without hands should enable auto rotation");
assert.ok(Number.isFinite(firstRotationDelta));

console.log("gesture-state simulation: OK");
