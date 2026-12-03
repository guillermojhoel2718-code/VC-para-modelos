import assert from "node:assert/strict";
import { createHandOverlay, HAND_CONNECTIONS } from "../src/hand-overlay.js";

// 1. Estructura de conexiones óseas
assert.ok(Array.isArray(HAND_CONNECTIONS), "HAND_CONNECTIONS debe ser un arreglo");
assert.equal(HAND_CONNECTIONS.length, 21, "Debe haber exactamente 21 conexiones óseas");

// 2. Mock detallado de contexto 2D para inspeccionar trazos y colores
let clearRectCalled = false;
let drawnArcs = 0;
const segments = [];
const recordedColors = [];
const recordedText = [];
let currentStrokeStyle = "";
let lastMove = null;
let lastLineDash = [];

function resetRecording() {
    clearRectCalled = false;
    drawnArcs = 0;
    segments.length = 0;
    recordedColors.length = 0;
    currentStrokeStyle = "";
    lastMove = null;
    lastLineDash = [];
}

const mockContext = {
    save() {},
    restore() {},
    beginPath() { lastMove = null; },
    moveTo(x, y) { lastMove = { x, y }; },
    lineTo(x, y) {
        if (lastMove) {
            segments.push({
                x1: lastMove.x,
                y1: lastMove.y,
                x2: x,
                y2: y,
                stroke: currentStrokeStyle
            });
        }
        lastMove = { x, y };
    },
    stroke() {},
    fill() {},
    arc() { drawnArcs++; },
    roundRect() {},
    fillText(text) { recordedText.push(String(text)); },
    setLineDash(v) { this.lineDash = v; lastLineDash = [...v]; },
    translate() {},
    scale() {},
    measureText(text) { return { width: text.length * 8 }; },
    clearRect() { clearRectCalled = true; },
    set lineWidth(v) {},
    set strokeStyle(v) {
        currentStrokeStyle = String(v);
        recordedColors.push(currentStrokeStyle);
    },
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
        return type === "2d" ? mockContext : null;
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

// Helpers de manos en posiciones separadas (izquierda y derecha)
const leftHand = Array.from({ length: 21 }, (_, i) => ({ x: 0.25, y: 0.45 + i * 0.005 }));
const rightHand = Array.from({ length: 21 }, (_, i) => ({ x: 0.75, y: 0.45 + i * 0.005 }));

// 4. Prueba con 1 mano abierta en modo rotating (Rotar)
resetRecording();
overlay.draw({ hands: [leftHand], mode: "rotating", pinchRatio: 0.25 });
const singleHandArcs = drawnArcs;
const singleHandSegments = segments.length;
assert.ok(singleHandArcs > 0, "Debe dibujar arcos para 1 mano");
assert.equal(singleHandSegments, 21, "Con 1 mano en modo rotating debe dibujar exactamente las 21 conexiones óseas");
const hasOrangeInSingleRotate = recordedColors.some((c) => c.includes("229, 135, 27") || c.includes("e5871b"));
assert.equal(hasOrangeInSingleRotate, false, "En modo rotating de 1 mano no debe aparecer línea naranja");

// 5. Prueba con 1 mano cerrada (puño) en modo panning (Desplazar)
resetRecording();
overlay.draw({ hands: [leftHand], mode: "panning" });
assert.equal(segments.length, 21, "Con 1 mano en puño (panning) debe dibujar las 21 conexiones óseas");
assert.ok(drawnArcs > singleHandArcs, "En panning de 1 mano debe dibujar también el nodo central de palma");
const hasOrangeInSinglePan = recordedColors.some((c) => c.includes("229, 135, 27") || c.includes("e5871b"));
assert.equal(hasOrangeInSinglePan, false, "En modo panning no debe aparecer color naranja");

// 6. Prueba con AMBAS MANOS en modo zooming: dibuja ambas manos + línea naranja entre centros de palma
resetRecording();
overlay.draw({ hands: [leftHand, rightHand], mode: "zooming" });
assert.ok(drawnArcs >= singleHandArcs * 2, "Debe dibujar articulaciones de AMBAS manos");
assert.equal(segments.length, 42 + 1, "Debe dibujar 21x2 conexiones óseas + 1 línea conectora entre palmas");

const palmConnector = segments[segments.length - 1];
assert.ok(
    palmConnector.stroke.includes("229, 135, 27") || palmConnector.stroke.includes("e5871b"),
    `La línea entre los centros de palma en modo zooming debe ser naranja (#e5871b), se obtuvo: ${palmConnector.stroke}`
);
// Como cssMirrored es false en Node, X se espeja: 1 - 0.25 = 0.75 (960 px) y 1 - 0.75 = 0.25 (320 px)
assert.ok(Math.abs(palmConnector.x1 - 960) < 2 && Math.abs(palmConnector.x2 - 320) < 2, "La línea naranja debe conectar exactamente los centros de palma de ambas manos");

resetRecording();
overlay.draw({ hands: [leftHand, rightHand], mode: "zoom-paused" });
assert.ok(recordedColors.some((c) => c.includes("159, 184, 198")), "Zoom en pausa debe usar línea gris");
assert.ok(recordedText.includes("Zoom en pausa"), "Zoom en pausa debe mostrar su etiqueta");
assert.deepEqual(lastLineDash, [7, 6], "La pausa debe dibujar el conector gris punteado");

// 7. Prueba en modo carousel con pellizco activo (conserva línea naranja de pinch-tap)
resetRecording();
overlay.draw({ hands: [leftHand], mode: "carousel", pinchRatio: 0.25 });
const hasOrangeInCarousel = recordedColors.some((c) => c.includes("229, 135, 27") || c.includes("e5871b"));
assert.ok(hasOrangeInCarousel, "En modo carousel el pellizco sigue mostrando retroalimentación naranja");

// 8. Verificación estricta: CERO verde (#39ff88 o derivados) en todos los modos
for (const mode of ["rotating", "panning", "zooming", "carousel"]) {
    overlay.draw({ hands: [leftHand, rightHand], mode, pinchRatio: 0.25 });
}
const hasGreen = recordedColors.some((c) =>
    c.toLowerCase().includes("39ff88") ||
    c.toLowerCase().includes("green") ||
    c.includes("57, 255, 136")
);
assert.equal(hasGreen, false, "El overlay NO debe contener tonos verdes ni #39ff88");

// 9. Limpieza
overlay.dispose();

console.log("hand-overlay tests passed successfully: 1 MANO ROTAR/PUÑO-PAN + 2 MANOS ZOOM NARANJA + CERO VERDE (OK).");
