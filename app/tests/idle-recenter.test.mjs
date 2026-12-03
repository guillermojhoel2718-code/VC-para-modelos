import assert from "node:assert/strict";
import { createIdleRecenterTimer, IDLE_RECENTER_MS } from "../src/idle-recenter.js";

assert.equal(IDLE_RECENTER_MS, 2000);
const timer = createIdleRecenterTimer();
assert.equal(timer.update(1.9), false);
assert.equal(timer.update(0.1), true, "Tras 2 s debe iniciar el recentrado");
assert.equal(timer.fired, true);
assert.equal(timer.update(1), false, "No debe disparar otra vez durante la inactividad");
timer.reset();
assert.equal(timer.fired, false);
assert.equal(timer.update(1, false), false, "La interacción cancela y reinicia el conteo");
assert.equal(timer.update(1.99), false);
assert.equal(timer.update(0.01), true, "Tras interacción, requiere otros 2 s");
timer.reset();
assert.equal(timer.update(1, false), false, "La pausa de zoom no acumula inactividad");
assert.equal(timer.update(1.99), false);
assert.equal(timer.update(0.01), true);
console.log("idle-recenter tests: OK");
