/** Temporizador acumulativo y reiniciable para recentrado por inactividad. */
export function createIdleRecenterTimer({ delayMs = 5000 } = {}) {
    let elapsed = 0;
    let fired = false;
    return {
        reset() { elapsed = 0; fired = false; },
        get fired() { return fired; },
        update(dt, eligible = true) {
            if (!eligible) { elapsed = 0; fired = false; return false; }
            elapsed += Math.max(0, Number.isFinite(dt) ? dt * 1000 : 0);
            if (!fired && elapsed >= delayMs) { fired = true; return true; }
            return false;
        }
    };
}
