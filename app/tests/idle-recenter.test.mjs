import assert from "node:assert/strict";
import { createIdleRecenterTimer } from "../src/idle-recenter.js";

const timer = createIdleRecenterTimer({ delayMs: 5000 });
assert.equal(timer.update(4.9), false);
assert.equal(timer.update(0.1), true);
assert.equal(timer.fired, true);
assert.equal(timer.update(1), false, "Debe disparar una sola vez por periodo inactivo");
timer.reset();
assert.equal(timer.fired, false);
assert.equal(timer.update(10, false), false, "La interacción reinicia el tiempo acumulado");
assert.equal(timer.update(4.99), false);
assert.equal(timer.update(0.01), true);
console.log("idle-recenter tests: OK");
