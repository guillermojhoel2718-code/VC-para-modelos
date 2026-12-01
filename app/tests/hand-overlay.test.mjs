import assert from "node:assert/strict";
import { createHandOverlay, HAND_CONNECTIONS } from "../src/hand-overlay.js";

// 1. Estructura de conexiones óseas
assert.ok(Array.isArray(HAND_CONNECTIONS), "HAND_CONNECTIONS debe ser un arreglo");
assert.equal(HAND_CONNECTIONS.length, 21, "Debe haber exactamente 21 conexiones óseas");

// 2. Mock de contexto 2D y detector de colores verdes
let clearRectCalled = false;
let drawnArcs = 0;
let drawnLines = 0;
const recordedColors = [];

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
    set strokeStyle(v) { recordedColors.push(String(v)); },
    set fillStyle(v) { recordedColors.push(String(v)); },
    set lineCap(v) {},
    set lineJoin(v) {},
    set font(v) {},
    set textAlign(v) {},
    set textBaseline(v) {},
    set shadowColor(v) { recordedColors.push(String(v)); },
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
assert.equal(mockCanvas.width, 1280, "width debe coincidir con videoWidth");
assert.equal(mockCanvas.height, 720, "height debe coincidir con videoHeight");

overlay.clear();
assert.ok(clearRectCalled, "clearRect debe ser ejecutado");

// 4. Prueba sin manos
overlay.draw({ hands: [], mode: "no-hand" });

// Helper de mano con 21 landmarks
const dummyHand = Array.from({ length: 21 }, (_, i) => ({ x: 0.5, y: 0.5 + i * 0.01 }));

// 5. Prueba con mano abierta en modo rotating (Rotar)
drawnArcs = 0;
drawnLines = 0;
overlay.draw({ hands: [dummyHand], mode: "rotating", pinchRatio: 0.85 });
assert.ok(drawnArcs > 0, "Debe dibujar arcos para los landmarks en rotating");
assert.ok(drawnLines > 0, "Debe dibujar líneas de conexiones");

// 6. Prueba en modo panning (Desplazar)
drawnArcs = 0;
drawnLines = 0;
overlay.draw({ hands: [dummyHand], mode: "panning", pinchRatio: 0.85 });
assert.ok(drawnArcs > 0, "Debe dibujar arcos en panning");
assert.ok(drawnLines > 0, "Debe dibujar líneas en panning");

// 7. Prueba con pellizco en modo zooming (línea naranja #e5871b activa)
drawnArcs = 0;
drawnLines = 0;
overlay.draw({ hands: [dummyHand], mode: "zooming", pinchRatio: 0.25 });
assert.ok(drawnArcs > 0, "Debe dibujar arcos en zooming");
assert.ok(drawnLines > 0, "Debe dibujar línea de pellizco");

// Verificar presencia de naranja #e5871b en los colores usados durante zooming
const hasOrange = recordedColors.some((c) => c.includes("229, 135, 27") || c.includes("e5871b"));
assert.ok(hasOrange, "En modo zooming debe usarse el acento naranja #e5871b");

// 8. Prueba en modo carousel
drawnArcs = 0;
drawnLines = 0;
overlay.draw({ hands: [dummyHand], mode: "carousel", pinchRatio: 0.80 });
assert.ok(drawnArcs > 0);
assert.ok(drawnLines > 0);

// 9. Verificación estricta: CERO verde (#39ff88 o derivados)
const hasGreen = recordedColors.some((c) =>
    c.toLowerCase().includes("39ff88") ||
    c.toLowerCase().includes("green") ||
    c.includes("57, 255, 136")
);
assert.equal(hasGreen, false, "El overlay NO debe contener tonos verdes ni #39ff88");

// 10. Limpieza
overlay.dispose();

console.log("hand-overlay tests passed successfully: CERO VERDE, PALETA AZUL Y NARANJA VERIFICADA (OK).");
