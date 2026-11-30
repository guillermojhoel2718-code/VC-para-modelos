import assert from "node:assert/strict";
import { createHandOverlay, HAND_CONNECTIONS } from "../src/hand-overlay.js";

// 1. Estructura de conexiones
assert.ok(Array.isArray(HAND_CONNECTIONS), "HAND_CONNECTIONS should be an array");
assert.equal(HAND_CONNECTIONS.length, 21, "There should be 21 connections");

// 2. Mock de contexto 2D
let clearRectCalled = false;
let drawnArcs = 0;
let drawnLines = 0;
let lastStrokeStyle = null;

const mockContext = {
    save() {},
    restore() {},
    beginPath() {},
    moveTo() { drawnLines++; },
    lineTo() { drawnLines++; },
    stroke() {},
    fill() {},
    arc() { drawnArcs++; },
    roundRect() {},
    fillText() {},
    measureText(text) { return { width: text.length * 8 }; },
    clearRect() { clearRectCalled = true; },
    set lineWidth(v) {},
    set strokeStyle(v) { lastStrokeStyle = v; },
    set fillStyle(v) {},
    set lineCap(v) {},
    set lineJoin(v) {},
    set font(v) {},
    set textAlign(v) {},
    set textBaseline(v) {},
    set shadowColor(v) {},
    set shadowBlur(v) {}
};

const mockCanvas = {
    width: 640,
    height: 480,
    getContext(type) {
        if (type === "2d") return mockContext;
        return null;
    }
};

const mockVideo = {
    videoWidth: 1280,
    videoHeight: 720
};

const overlay = createHandOverlay(mockCanvas, mockVideo);

// 3. Prueba de resize y clear
overlay.resize();
assert.equal(mockCanvas.width, 1280, "width should update to videoWidth");
assert.equal(mockCanvas.height, 720, "height should update to videoHeight");

overlay.clear();
assert.ok(clearRectCalled, "clearRect should be called");

// 4. Prueba sin manos
overlay.draw({ hands: [], mode: "no-hand" });

// 5. Prueba con mano abierta en modo rotating
drawnArcs = 0;
drawnLines = 0;
const dummyHand = Array.from({ length: 21 }, (_, i) => ({ x: 0.5, y: 0.5 + i * 0.01 }));
overlay.draw({ hands: [dummyHand], mode: "rotating", pinchRatio: 0.85 });
assert.ok(drawnArcs > 0, "should draw arcs for landmarks");
assert.ok(drawnLines > 0, "should draw lines for skeleton and pinch indicator");

// 6. Prueba con pellizco en modo zooming (línea verde neón activa)
drawnArcs = 0;
drawnLines = 0;
overlay.draw({ hands: [dummyHand], mode: "zooming", pinchRatio: 0.25 });
assert.ok(drawnArcs > 0);
assert.ok(drawnLines > 0);

// 7. Prueba en modo carousel
drawnArcs = 0;
drawnLines = 0;
overlay.draw({ hands: [dummyHand], mode: "carousel", pinchRatio: 0.80 });
assert.ok(drawnArcs > 0);
assert.ok(drawnLines > 0);

// 8. Limpieza
overlay.dispose();

console.log("hand-overlay tests passed successfully.");
