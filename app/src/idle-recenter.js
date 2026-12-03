/** Temporizador acumulativo y reiniciable para recentrado por inactividad. */
export const IDLE_RECENTER_MS = 2000;
export const IDLE_SECONDS_DEFAULT = 2;
export const IDLE_SECONDS_MIN = 0.5;
export const IDLE_SECONDS_MAX = 60;
export const IDLE_SECONDS_STORAGE_KEY = "sanluis.idleSeconds";

export function normalizeIdleSeconds(value) {
    if (value === 0 || value === "0" || value === false) return 0;
    const num = typeof value === "number" ? value : Number(String(value ?? "").trim().replace(",", "."));
    if (!Number.isFinite(num)) return IDLE_SECONDS_DEFAULT;
    if (num <= 0) return 0;
    const clamped = Math.min(IDLE_SECONDS_MAX, Math.max(IDLE_SECONDS_MIN, num));
    return Math.round(clamped * 2) / 2;
}

export function loadIdleSeconds(storage = globalThis?.localStorage) {
    try {
        const raw = storage?.getItem?.(IDLE_SECONDS_STORAGE_KEY);
        if (raw === null || raw === undefined || raw === "") return IDLE_SECONDS_DEFAULT;
        return normalizeIdleSeconds(raw);
    } catch {
        return IDLE_SECONDS_DEFAULT;
    }
}

export function saveIdleSeconds(seconds, storage = globalThis?.localStorage) {
    const normalized = normalizeIdleSeconds(seconds);
    try {
        storage?.setItem?.(IDLE_SECONDS_STORAGE_KEY, String(normalized));
    } catch {
        // Ignorar errores de almacenamiento (modo privado o sin cuota)
    }
    return normalized;
}

export function createIdleRecenterTimer({ delayMs = IDLE_RECENTER_MS } = {}) {
    let targetDelayMs = Number.isFinite(delayMs) ? Math.max(0, delayMs) : IDLE_RECENTER_MS;
    let elapsed = 0;
    let fired = false;
    return {
        reset() { elapsed = 0; fired = false; },
        get fired() { return fired; },
        get delayMs() { return targetDelayMs; },
        setDelayMs(nextDelayMs) {
            targetDelayMs = Number.isFinite(nextDelayMs) ? Math.max(0, nextDelayMs) : IDLE_RECENTER_MS;
            if (targetDelayMs <= 0) {
                elapsed = 0;
                fired = false;
            }
        },
        update(dt, eligible = true) {
            if (targetDelayMs <= 0 || !eligible) { elapsed = 0; fired = false; return false; }
            elapsed += Math.max(0, Number.isFinite(dt) ? dt * 1000 : 0);
            if (!fired && elapsed >= targetDelayMs) { fired = true; return true; }
            return false;
        }
    };
}
