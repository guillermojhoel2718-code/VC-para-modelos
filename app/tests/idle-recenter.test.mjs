import assert from "node:assert/strict";
import {
    createIdleRecenterTimer,
    IDLE_RECENTER_MS,
    IDLE_SECONDS_DEFAULT,
    IDLE_SECONDS_STORAGE_KEY,
    normalizeIdleSeconds,
    loadIdleSeconds,
    saveIdleSeconds
} from "../src/idle-recenter.js";

assert.equal(IDLE_RECENTER_MS, 2000);
assert.equal(IDLE_SECONDS_DEFAULT, 2);
assert.equal(IDLE_SECONDS_STORAGE_KEY, "sanluis.idleSeconds");

// 1. Sin manos cuenta hasta 2 s por defecto
const timer = createIdleRecenterTimer();
assert.equal(timer.update(1.9), false);
assert.equal(timer.update(0.1), true, "Tras 2 s sin manos debe iniciar el recentrado");
assert.equal(timer.fired, true);
assert.equal(timer.update(1), false, "No debe disparar otra vez durante la inactividad");

// 2. Con mano detectada (aunque esté quieta, eligible = false) NO cuenta
timer.reset();
assert.equal(timer.fired, false);
for (let i = 0; i < 10; i++) {
    assert.equal(timer.update(1.0, false), false, "Con mano detectada (quieta o activa) nunca debe acumular inactividad");
}
assert.equal(timer.fired, false);

// 3. Al dejar de detectar manos empieza el conteo; si reaparece una mano se cancela y reinicia
assert.equal(timer.update(1.5, true), false, "Sin manos avanza 1.5 s");
assert.equal(timer.update(0.05, false), false, "Mano reaparece y cancela el conteo");
assert.equal(timer.fired, false);
assert.equal(timer.update(1.5, true), false, "Al volver a quedar sin manos debe empezar desde 0");
assert.equal(timer.update(0.5, true), true, "Completa los 2 s tras desaparecer la mano");

// 4. Tiempo configurable (delayMs inicial y setDelayMs)
const customTimer = createIdleRecenterTimer({ delayMs: 5000 });
assert.equal(customTimer.update(4.9, true), false);
assert.equal(customTimer.update(0.1, true), true, "Debe disparar exactamente al tiempo configurado (5 s)");
customTimer.reset();
customTimer.setDelayMs(1500);
assert.equal(customTimer.delayMs, 1500);
assert.equal(customTimer.update(1.4, true), false);
assert.equal(customTimer.update(0.1, true), true, "Debe respetar el nuevo tiempo tras setDelayMs");

// 5. Valor 0 = desactivado (no dispara nunca)
customTimer.setDelayMs(0);
assert.equal(customTimer.fired, false);
for (let i = 0; i < 20; i++) {
    assert.equal(customTimer.update(5.0, true), false, "Con 0 s (desactivado) nunca debe disparar");
}
assert.equal(customTimer.fired, false);

// 6. Normalización y persistencia en storage
assert.equal(normalizeIdleSeconds(0), 0);
assert.equal(normalizeIdleSeconds("0"), 0);
assert.equal(normalizeIdleSeconds("3,5"), 3.5, "Acepta coma decimal en el campo de tiempo");
assert.equal(normalizeIdleSeconds("3.5"), 3.5, "Acepta punto decimal en el campo de tiempo");
assert.equal(normalizeIdleSeconds(0.1), 0.5);
assert.equal(normalizeIdleSeconds(99), 60);
assert.equal(normalizeIdleSeconds(2.74), 2.5);
assert.equal(normalizeIdleSeconds("abc"), 2);

const mem = new Map();
const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v))
};
assert.equal(loadIdleSeconds(mockStorage), 2);
assert.equal(saveIdleSeconds(7.5, mockStorage), 7.5);
assert.equal(loadIdleSeconds(mockStorage), 7.5);
assert.equal(saveIdleSeconds(0, mockStorage), 0);
assert.equal(loadIdleSeconds(mockStorage), 0);

console.log("idle-recenter tests: OK");
