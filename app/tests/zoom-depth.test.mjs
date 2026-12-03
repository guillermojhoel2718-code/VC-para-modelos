import assert from "node:assert/strict";
import * as THREE from "three";
import { ZOOM_MIN_RADIUS_FACTOR, ZOOM_MIN_ABSOLUTE, applyDollyThrough, applyIncrementalZoomTarget } from "../src/hand-controls.js";

const radius = 100;
const minDistance = Math.max(ZOOM_MIN_ABSOLUTE, radius * ZOOM_MIN_RADIUS_FACTOR);
assert.equal(minDistance, 0.2);
const targetAtDepth = 10;
assert.ok(applyIncrementalZoomTarget({ targetDistance: targetAtDepth, zoomFactor: 0.8, minDistance: 0.1, maxDistance: 100 }) < targetAtDepth, "Separar dos pu?os produce acercamiento");
assert.ok(applyIncrementalZoomTarget({ targetDistance: targetAtDepth, zoomFactor: 1.2, minDistance: 0.1, maxDistance: 100 }) > targetAtDepth, "Juntar dos pu?os produce alejamiento");
assert.equal(applyIncrementalZoomTarget({ targetDistance: 0.3, zoomFactor: 0.1, minDistance, maxDistance: 400 }), minDistance);

const camera = { position: new THREE.Vector3(0, 0, 1), getWorldDirection(out) { return out.set(0, 0, -1); } };
const target = new THREE.Vector3();
assert.equal(applyDollyThrough({ camera, target, distance: 2 }), true);
assert.deepEqual(camera.position.toArray(), [0, 0, -1]);
assert.deepEqual(target.toArray(), [0, 0, -2]);
assert.equal(camera.position.distanceTo(target), 1, "dolly-through conserva la separación cámara-target");
assert.ok([...camera.position.toArray(), ...target.toArray()].every(Number.isFinite));

const invalidCamera = { position: new THREE.Vector3(NaN, 0, 0), getWorldDirection(out) { return out.set(0, 0, -1); } };
assert.equal(applyDollyThrough({ camera: invalidCamera, target: new THREE.Vector3(), distance: 1 }), false);
console.log("zoom-depth tests passed: minDistance bajo, dolly-through y protección NaN.");
