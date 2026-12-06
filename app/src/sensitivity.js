export const SENSITIVITY_STORAGE_KEY = "sanluis.sensitivity";
export const SENSITIVITY_MIN = 0.2;
export const SENSITIVITY_MAX = 3.0;
export const SENSITIVITY_STEP = 0.1;
export const SENSITIVITY_DEFAULTS = Object.freeze({ zoom: 1.0, pan: 1.0, rotation: 1.0 });

export function normalizeSensitivityValue(value, fallback = 1.0) {
    const parsed = typeof value === "string" ? Number(value.trim().replace(",", ".")) : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.round(Math.min(SENSITIVITY_MAX, Math.max(SENSITIVITY_MIN, parsed)) * 100) / 100;
}

export function normalizeSensitivityConfig(input, base = SENSITIVITY_DEFAULTS) {
    const values = input && typeof input === "object" ? input : {};
    const defaults = base && typeof base === "object" ? base : SENSITIVITY_DEFAULTS;
    return {
        zoom: normalizeSensitivityValue(values.zoom, normalizeSensitivityValue(defaults.zoom)),
        pan: normalizeSensitivityValue(values.pan, normalizeSensitivityValue(defaults.pan)),
        rotation: normalizeSensitivityValue(values.rotation, normalizeSensitivityValue(defaults.rotation))
    };
}

function resolveStorage(storage) {
    if (storage) return storage;
    try {
        return typeof window !== "undefined" ? window.localStorage : null;
    } catch {
        return null;
    }
}

export function loadSensitivity(storage) {
    try {
        const raw = resolveStorage(storage)?.getItem?.(SENSITIVITY_STORAGE_KEY);
        return raw ? normalizeSensitivityConfig(JSON.parse(raw)) : { ...SENSITIVITY_DEFAULTS };
    } catch {
        return { ...SENSITIVITY_DEFAULTS };
    }
}

export function saveSensitivity(config, storage) {
    const normalized = normalizeSensitivityConfig(config);
    try {
        resolveStorage(storage)?.setItem?.(SENSITIVITY_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
        // Storage puede estar deshabilitado; devolver el valor normalizado permite usarlo en memoria.
    }
    return normalized;
}

export function resetSensitivity(storage) {
    return saveSensitivity(SENSITIVITY_DEFAULTS, storage);
}
