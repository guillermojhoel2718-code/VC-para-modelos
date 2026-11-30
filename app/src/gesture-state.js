export const GESTURE_SETTINGS = Object.freeze({
    ROTATION_SENSITIVITY: 5.2,
    ROTATION_DEAD_ZONE: 0.004,
    ROTATION_SMOOTHING: 12,
    ZOOM_SENSITIVITY: 1.8,
    ZOOM_SMOOTHING: 10,
    AUTO_ROTATE_DELAY: 5,
    AUTO_ROTATE_SPEED: 0.6,
    AUTO_ROTATE_RAMP: 2.5
});

export function palmCenter(landmarks) {
    const indices = [0, 5, 9, 13, 17];
    return indices.reduce((center, index) => {
        const pt = landmarks?.[index];
        const px = Number.isFinite(pt?.x) ? pt.x : 0;
        const py = Number.isFinite(pt?.y) ? pt.y : 0;
        return {
            x: center.x + px / indices.length,
            y: center.y + py / indices.length
        };
    }, { x: 0, y: 0 });
}

export function smoothValue(current, target, rate, deltaSeconds) {
    const c = Number.isFinite(current) ? current : 0;
    const t = Number.isFinite(target) ? target : 0;
    const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
    const factor = 1 - Math.exp(-Math.max(0, rate) * dt);
    return c + (t - c) * factor;
}

export function applyDeadZone(value, deadZone = GESTURE_SETTINGS.ROTATION_DEAD_ZONE) {
    if (!Number.isFinite(value)) return 0;
    return Math.abs(value) <= deadZone ? 0 : value;
}

export function createGestureState() {
    let mode = "no-hand";
    let noHandSeconds = GESTURE_SETTINGS.AUTO_ROTATE_DELAY;
    let autoRotateAmount = 1;
    let previousPalm = null;
    let initialHandDistance = null;
    let zoomRatio = 1;
    let rotationX = 0;
    let rotationY = 0;

    return {
        update({ hands = [], deltaSeconds = 0, currentRotationX = rotationX, currentRotationY = rotationY } = {}) {
            const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
            const validHands = Array.isArray(hands) ? hands.filter((h) => Array.isArray(h) && h.length > 0) : [];
            const nextMode = validHands.length >= 2 ? "two-hands" : validHands.length === 1 ? "one-hand" : "no-hand";
            const changed = nextMode !== mode;
            mode = nextMode;
            rotationX = Number.isFinite(currentRotationX) ? currentRotationX : 0;
            rotationY = Number.isFinite(currentRotationY) ? currentRotationY : 0;

            if (mode === "no-hand") {
                noHandSeconds += dt;
                autoRotateAmount = smoothValue(autoRotateAmount, noHandSeconds >= GESTURE_SETTINGS.AUTO_ROTATE_DELAY ? 1 : 0, GESTURE_SETTINGS.AUTO_ROTATE_RAMP, dt);
                previousPalm = null;
                initialHandDistance = null;
                return { mode, changed, rotationX: 0, rotationY: 0, zoomRatio, autoRotate: noHandSeconds >= GESTURE_SETTINGS.AUTO_ROTATE_DELAY, autoRotateAmount };
            }

            noHandSeconds = 0;
            autoRotateAmount = smoothValue(autoRotateAmount, 0, GESTURE_SETTINGS.AUTO_ROTATE_RAMP, dt);
            if (mode === "one-hand") {
                const nextPalm = palmCenter(validHands[0]);
                let dx = 0;
                let dy = 0;
                if (!changed && previousPalm) {
                    dx = applyDeadZone(nextPalm.x - previousPalm.x);
                    dy = applyDeadZone(nextPalm.y - previousPalm.y);
                }
                previousPalm = nextPalm;
                initialHandDistance = null;
                rotationY = dx === 0 ? 0 : -dx * GESTURE_SETTINGS.ROTATION_SENSITIVITY;
                rotationX = dy === 0 ? 0 : dy * GESTURE_SETTINGS.ROTATION_SENSITIVITY;
            } else {
                const first = palmCenter(validHands[0]);
                const second = palmCenter(validHands[1]);
                const rawDistance = Math.hypot(first.x - second.x, first.y - second.y);
                const distance = Number.isFinite(rawDistance) && rawDistance > 0.001 ? rawDistance : 0.001;
                if (changed || initialHandDistance === null || !Number.isFinite(initialHandDistance)) {
                    initialHandDistance = distance;
                }
                zoomRatio = initialHandDistance / distance;
                if (!Number.isFinite(zoomRatio) || zoomRatio <= 0) {
                    zoomRatio = 1;
                }
                previousPalm = null;
            }

            return { mode, changed, rotationX, rotationY, zoomRatio, autoRotate: false, autoRotateAmount };
        },
        get mode() { return mode; },
        reset() {
            mode = "no-hand";
            noHandSeconds = 0;
            autoRotateAmount = 0;
            previousPalm = null;
            initialHandDistance = null;
            zoomRatio = 1;
            rotationX = 0;
            rotationY = 0;
        }
    };
}
