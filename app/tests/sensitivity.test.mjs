import assert from "node:assert/strict";
import {
    SENSITIVITY_STORAGE_KEY,
    SENSITIVITY_DEFAULTS,
    normalizeSensitivityValue,
    normalizeSensitivityConfig,
    loadSensitivity,
    saveSensitivity,
    resetSensitivity
} from "../src/sensitivity.js";

assert.equal(normalizeSensitivityValue("1,25"), 1.25);
assert.equal(normalizeSensitivityValue("2.345"), 2.35);
assert.equal(normalizeSensitivityValue(-10), 0.2);
assert.equal(normalizeSensitivityValue(9), 3);
assert.equal(normalizeSensitivityValue("bad"), 1);
assert.deepEqual(normalizeSensitivityConfig({ zoom: "0,5", pan: 4 }), { zoom: 0.5, pan: 3, rotation: 1 });

const values = new Map();
const storage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); }
};
assert.deepEqual(saveSensitivity({ zoom: 1.5, pan: 0.1, rotation: "2,2" }, storage), { zoom: 1.5, pan: 0.2, rotation: 2.2 });
assert.deepEqual(JSON.parse(values.get(SENSITIVITY_STORAGE_KEY)), { zoom: 1.5, pan: 0.2, rotation: 2.2 });
assert.deepEqual(loadSensitivity(storage), { zoom: 1.5, pan: 0.2, rotation: 2.2 });
assert.deepEqual(resetSensitivity(storage), SENSITIVITY_DEFAULTS);
values.set(SENSITIVITY_STORAGE_KEY, "{");
assert.deepEqual(loadSensitivity(storage), SENSITIVITY_DEFAULTS);
assert.deepEqual(loadSensitivity(), SENSITIVITY_DEFAULTS);
console.log("sensitivity tests passed: normalization, bounds, storage and invalid JSON.");
