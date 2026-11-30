import assert from "node:assert/strict";
import {
    createGestureState,
    palmCenter,
    palmSize,
    pinchRatio,
    selectPrimaryHand,
    smoothValue,
    applyDeadZone,
    GESTURE_SETTINGS
} from "../src/gesture-state.js";

// Helper para generar una mano anatómica con tamaño de palma conocido y pinchRatio exacto
function makeHand({ wristX = 0.5, wristY = 0.8, palmX = 0.5, palmY = 0.5, pinch = 0.8 } = {}) {
    const hand = Array.from({ length: 21 }, () => ({ x: palmX, y: palmY }));
    hand[0] = { x: wristX, y: wristY }; // Muñeca
    hand[9] = { x: palmX, y: palmY };   // MCP medio

    const size = Math.hypot(palmX - wristX, palmY - wristY);
    const targetPinchDist = size * pinch;

    // Colocar pulgar (4) e índice (8) para que su distancia sea targetPinchDist
    hand[4] = { x: palmX - targetPinchDist / 2, y: palmY - 0.1 };
    hand[8] = { x: palmX + targetPinchDist / 2, y: palmY - 0.1 };

    return hand;
}

console.log("Iniciando pruebas de gesture-state...");

// -------------------------------------------------------------
// 1. Detección inicial y rotación con mano abierta
// -------------------------------------------------------------
const gesture = createGestureState({ mirrored: true });

let state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.85 })], deltaSeconds: 0.016 });
assert.equal(state.mode, "rotating", "mano abierta debe iniciar en modo rotating");
assert.equal(state.rotationY, 0, "mano estacionaria inicial no debe rotar");
assert.equal(state.zoomRatio, 1, "en modo rotating zoomRatio debe ser 1");

// Mover la mano genera rotación orbital
state = gesture.update({ hands: [makeHand({ palmX: 0.55, pinch: 0.85 })], deltaSeconds: 0.016 });
assert.ok(Math.abs(state.rotationY) > 0, "desplazar mano abierta debe generar rotación");
assert.equal(state.mode, "rotating");

// Mano detenida detiene la rotación
state = gesture.update({ hands: [makeHand({ palmX: 0.55, pinch: 0.85 })], deltaSeconds: 0.016 });
assert.equal(state.rotationY, 0, "mano detenida debe tener delta de rotación 0");

// -------------------------------------------------------------
// 2. Temporizador de autorrotación (5 s sin manos)
// -------------------------------------------------------------
let elapsed = 0;
while (elapsed < 5.1) {
    state = gesture.update({ hands: [], deltaSeconds: 0.1 });
    elapsed += 0.1;
}
assert.equal(state.mode, "no-hand");
assert.equal(state.autoRotate, true, "tras 5 s sin manos debe activarse autoRotate");
assert.ok(state.autoRotateAmount > 0, "autoRotateAmount debe ser mayor a 0");

// Al mostrar la mano, se apaga autorrotación
state = gesture.update({ hands: [makeHand({ pinch: 0.85 })], deltaSeconds: 0.016 });
assert.equal(state.autoRotate, false, "al detectar mano autoRotate debe desactivarse");

// -------------------------------------------------------------
// 3. Pellizco índice-pulgar -> Zoom (alejar y acercar)
// -------------------------------------------------------------
// Transición a pellizco: pinchRatio = 0.35 (menor que PINCH_ENTER_THRESHOLD = 0.42)
state = gesture.update({ hands: [makeHand({ pinch: 0.35 })], deltaSeconds: 0.016 });
assert.equal(state.mode, "zooming", "pinch <= 0.42 debe entrar a zooming");
assert.equal(state.rotationX, 0, "en zooming no debe haber rotación X");
assert.equal(state.rotationY, 0, "en zooming no debe haber rotación Y");

// A. Juntar dedos más estrechos (pinch de 0.35 a 0.22 -> delta negativo -> cámara se aleja -> zoomRatio > 1)
state = gesture.update({ hands: [makeHand({ pinch: 0.22 })], deltaSeconds: 0.016 });
assert.equal(state.mode, "zooming");
assert.ok(state.zoomRatio > 1, `juntar dedos debe producir zoomRatio > 1 (se obtuvo ${state.zoomRatio})`);

// B. Separar dedos (pinch de 0.22 a 0.38 -> delta positivo -> cámara se acerca -> zoomRatio < 1)
state = gesture.update({ hands: [makeHand({ pinch: 0.38 })], deltaSeconds: 0.016 });
assert.equal(state.mode, "zooming");
assert.ok(state.zoomRatio < 1, `separar dedos debe producir zoomRatio < 1 (se obtuvo ${state.zoomRatio})`);

// -------------------------------------------------------------
// 4. Histéresis: no salir de zooming en zona intermedia (0.42..0.62)
// -------------------------------------------------------------
// pinch = 0.52 está entre enter (0.42) y exit (0.62). Debe continuar en zooming.
state = gesture.update({ hands: [makeHand({ pinch: 0.52 })], deltaSeconds: 0.016 });
assert.equal(state.mode, "zooming", "en 0.52 debe continuar en zooming por histéresis");

// Ahora abrimos la mano por completo (pinch = 0.70 >= 0.62)
state = gesture.update({ hands: [makeHand({ pinch: 0.70 })], deltaSeconds: 0.016 });
assert.equal(state.mode, "rotating", "al superar 0.62 debe regresar a rotating");
assert.equal(state.zoomRatio, 1, "al volver a rotating zoomRatio debe ser 1");

// -------------------------------------------------------------
// 5. Modo Carrusel: Swipe izquierda/derecha y enfriamiento
// -------------------------------------------------------------
gesture.setMode("carousel");
assert.equal(gesture.getMode(), "carousel");

// Con mano en reposo
state = gesture.update({ hands: [makeHand({ palmX: 0.6, pinch: 0.85 })], deltaSeconds: 0.05 });
assert.equal(state.mode, "carousel");
assert.equal(state.gestures.length, 0, "sin movimiento no debe haber gestos");

// Swipe a la derecha: en pantalla espejada (mirrored: true), mover mano hacia la derecha
// corresponde a palmX disminuyendo rápidamente (p. ej. de 0.6 a 0.3 en dt = 0.05s => vx = 6.0/s)
state = gesture.update({ hands: [makeHand({ palmX: 0.3, pinch: 0.85 })], deltaSeconds: 0.05 });
assert.equal(state.gestures.length, 1, "debe detectarse un gesto de swipe");
assert.equal(state.gestures[0].type, "swipe");
assert.equal(state.gestures[0].direction, "right", "deslizamiento a la derecha debe ser direction: right");

// Enfriamiento de swipe: un movimiento rápido inmediato en el siguiente frame no debe disparar otro swipe
state = gesture.update({ hands: [makeHand({ palmX: 0.1, pinch: 0.85 })], deltaSeconds: 0.05 });
assert.equal(state.gestures.length, 0, "el enfriamiento (~600 ms) debe bloquear swipes sucesivos");

// Esperar que termine el enfriamiento (650 ms)
gesture.update({ hands: [makeHand({ palmX: 0.2, pinch: 0.85 })], deltaSeconds: 0.65 });

// Swipe a la izquierda: mover mano hacia la izquierda (palmX aumentando rápidamente de 0.2 a 0.5)
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.85 })], deltaSeconds: 0.05 });
assert.equal(state.gestures.length, 1, "tras enfriamiento debe detectarse un nuevo swipe");
assert.equal(state.gestures[0].type, "swipe");
assert.equal(state.gestures[0].direction, "left", "deslizamiento a la izquierda debe ser direction: left");

// -------------------------------------------------------------
// 6. Modo Carrusel: Pinch-Tap (pellizco corto <= 500 ms)
// -------------------------------------------------------------
// Iniciar pellizco
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.30 })], deltaSeconds: 0.1 });
assert.equal(state.gestures.length, 0, "al juntar dedos aún no se completa el tap");

// Soltar pellizco en 150 ms adicionales (duración total 250 ms <= 500 ms)
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.80 })], deltaSeconds: 0.15 });
assert.equal(state.gestures.length, 1, "debe detectarse pinch-tap al soltar antes de 500 ms");
assert.equal(state.gestures[0].type, "pinch-tap");

// Pellizco sostenido (> 500 ms) NO debe generar pinch-tap
gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.30 })], deltaSeconds: 0.1 });
// Mantenerlo durante 600 ms
gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.30 })], deltaSeconds: 0.6 });
// Soltarlo
state = gesture.update({ hands: [makeHand({ palmX: 0.5, pinch: 0.80 })], deltaSeconds: 0.1 });
assert.equal(
    state.gestures.filter((g) => g.type === "pinch-tap").length,
    0,
    "pellizco sostenido por > 500 ms no debe emitir pinch-tap"
);

// En modo carrusel no hay rotación automática
let carElapsed = 0;
while (carElapsed < 6) {
    state = gesture.update({ hands: [], deltaSeconds: 0.2 });
    carElapsed += 0.2;
}
assert.equal(state.autoRotate, false, "en modo carrusel no debe haber autorrotación");

// -------------------------------------------------------------
// 7. Selección de mano principal (múltiples manos)
// -------------------------------------------------------------
const smallHand = makeHand({ wristY: 0.6, palmY: 0.5 }); // tamaño = 0.1
const bigHand = makeHand({ wristY: 0.9, palmY: 0.5 });   // tamaño = 0.4
const selected = selectPrimaryHand([smallHand, bigHand]);
assert.equal(selected, bigHand, "selectPrimaryHand debe elegir la mano con mayor tamaño de palma");

// -------------------------------------------------------------
// 8. Resiliencia estricta contra NaN y datos corruptos
// -------------------------------------------------------------
assert.doesNotThrow(() => {
    palmCenter(null);
    palmCenter([{}]);
    palmSize(null);
    palmSize([{}]);
    pinchRatio(null);
    pinchRatio([{}]);
    smoothValue(NaN, NaN, 10, NaN);
    applyDeadZone(NaN);
    selectPrimaryHand(null);
    selectPrimaryHand([null, undefined, []]);

    const resilient = createGestureState();
    resilient.update({ hands: [null, undefined], deltaSeconds: NaN });
    resilient.update({ hands: [[{ x: NaN, y: NaN }]], deltaSeconds: -1 });
    resilient.update({ hands: [[{ x: Infinity, y: -Infinity }]], deltaSeconds: 0 });
}, "todas las funciones deben tolerar NaN/null sin arrojar excepciones");

// Reset final
gesture.reset();
assert.equal(gesture.mode, "no-hand");

console.log("gesture-state tests: TODOS LOS TESTS PASARON EXITOSAMENTE (OK).");
