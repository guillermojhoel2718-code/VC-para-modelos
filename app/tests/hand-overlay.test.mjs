import assert from "node:assert/strict";
import { createHandOverlay, HAND_CONNECTIONS } from "../src/hand-overlay.js";

// Test connections length and structure
assert.ok(Array.isArray(HAND_CONNECTIONS), "HAND_CONNECTIONS should be an array");
assert.equal(HAND_CONNECTIONS.length, 21, "There should be 21 connections");

// Test dummy canvas context
let clearRectCalled = false;
let drawnArcs = 0;
let drawnLines = 0;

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
    set strokeStyle(v) {},
    set fillStyle(v) {},
    set lineCap(v) {},
    set lineJoin(v) {},
    set font(v) {},
    set textAlign(v) {},
    set textBaseline(v) {}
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

// Test resize
overlay.resize();
assert.equal(mockCanvas.width, 1280, "width should update to videoWidth");
assert.equal(mockCanvas.height, 720, "height should update to videoHeight");

// Test clear
overlay.clear();
assert.ok(clearRectCalled, "clearRect should be called");

// Test draw with empty hands
overlay.draw({ hands: [], mode: "no-hand" });

// Test draw with one hand (21 landmarks)
const dummyHand = Array.from({ length: 21 }, (_, i) => ({ x: 0.5, y: 0.5 + i * 0.01 }));
overlay.draw({ hands: [dummyHand], mode: "one-hand" });
assert.ok(drawnArcs > 0, "should draw arcs for landmarks");
assert.ok(drawnLines > 0, "should draw lines for skeleton");

// Test dispose
overlay.dispose();

console.log("hand-overlay tests passed successfully.");
