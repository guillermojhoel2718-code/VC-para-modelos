/**
 * smoke-assets.test.mjs — Prueba de humo automatizada de descriptores JSON,
 * estructura accesible en index.html (pestañas, subida temporal, guía de gestos 3D),
 * integridad de archivos públicos (modelos, planos, documentos, MediaPipe)
 * y codificación URI compatible con Vite (decodeURI) y serve.mjs (decodeURIComponent).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolvePublicAssetUrl, resolveContentFileUrl } from "../src/model-loader.js";
import {
    HAND_MESSAGES,
    SPECKLE_URL_INVALID_MESSAGE,
    getSpeckleStorageKey,
    writeStoredSpeckleUrl,
    clearStoredSpeckleUrl,
    resolveEffectiveSpeckleUrl,
    validateSpeckleUrlInput
} from "../src/ui.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, "../public");
const indexHtmlPath = path.resolve(__dirname, "../index.html");

console.log("Iniciando prueba de humo de descriptores JSON, marcado accesible y activos públicos...");

function readJsonArray(relPath) {
    const absPath = path.resolve(publicDir, relPath);
    assert.ok(fs.existsSync(absPath), `No existe el descriptor requerido: ${relPath}`);
    const raw = fs.readFileSync(absPath, "utf8");
    const parsed = JSON.parse(raw);
    assert.ok(Array.isArray(parsed) && parsed.length > 0, `${relPath} debe ser un arreglo JSON no vacío`);
    return parsed;
}

// 1. Validar registro Speckle con las 2 entradas activas y sus respaldos GLB/JSON empaquetados.
const speckleModels = readJsonArray("models/speckle.json");
assert.equal(speckleModels.length, 2, "speckle.json debe registrar ambas pestañas");
assert.equal(speckleModels[0].nombre, "Complejo");
assert.match(speckleModels[0].url, /^https:\/\/app\.speckle\.systems\/projects\/36245d37b1\/models\/369e4cd059/);
assert.equal(speckleModels[1].nombre, "Edificio Educación");
assert.match(speckleModels[1].url, /^https:\/\/app\.speckle\.systems\/projects\/7f8f4ae3e2\/models\/aff8a2f91c/);
for (const entry of speckleModels) {
    assert.ok(typeof entry.key === "string" && entry.key.trim());
    assert.ok(typeof entry.nombre === "string" && entry.nombre.trim());
    assert.ok(Number.isFinite(Number(entry.orden)));
}
for (const modelId of ["369e4cd059", "aff8a2f91c"]) {
    const glbPath = path.resolve(publicDir, `models/speckle/${modelId}.glb`);
    const jsonPath = path.resolve(publicDir, `models/speckle/${modelId}.json`);
    if (fs.existsSync(glbPath)) {
        assert.ok(fs.statSync(glbPath).size > 0, `El respaldo GLB Speckle está vacío: ${modelId}.glb`);
    }
    assert.ok(fs.existsSync(jsonPath) && fs.statSync(jsonPath).size > 0, `Falta el descriptor JSON Speckle: ${modelId}.json`);
}
assert.ok(!fs.existsSync(path.resolve(publicDir, "models/speckle/b94f356e70.glb")), "El GLB obsoleto b94f356e70.glb debe haberse eliminado");
assert.ok(!fs.existsSync(path.resolve(publicDir, "models/speckle/b94f356e70.json")), "El JSON obsoleto b94f356e70.json debe haberse eliminado");
assert.ok(!fs.existsSync(path.resolve(publicDir, "models/complejo")), "Los GLB de ejemplo no deben estar en public/");
assert.ok(!fs.existsSync(path.resolve(publicDir, "models/educacion")), "Los GLB de ejemplo no deben estar en public/");

// 2. Validar planos.json y existencia del PDF único en app/public/planos/
const planos = readJsonArray("planos/planos.json");
assert.equal(planos.length, 1, `Se esperaba 1 entrada en planos.json y se encontraron ${planos.length}`);
assert.equal(planos[0].titulo, "Planos Centro Comunitario San Luis", "Título inesperado en planos.json");
assert.equal(planos[0].archivo, "Final para imprimir_compressed.pdf", "Archivo inesperado en planos.json");
assert.equal(planos[0].tipo, "pdf", "El plano principal debe ser tipo 'pdf'");

for (const item of planos) {
    assert.ok(typeof item.titulo === "string" && item.titulo.trim().length > 0, "Plano sin 'titulo'");
    assert.ok(typeof item.archivo === "string" && item.archivo.trim().length > 0, "Plano sin 'archivo'");
    assert.ok(item.tipo === "pdf" || item.tipo === "imagen", `Tipo inválido en plano: ${item.tipo}`);

    const fileAbs = path.resolve(publicDir, "planos", item.archivo);
    assert.ok(fs.existsSync(fileAbs), `Archivo de plano inexistente en app/public/planos/: ${item.archivo}`);
    assert.ok(fs.statSync(fileAbs).size > 0, `Archivo de plano vacío: ${item.archivo}`);

    const encodedUrl = resolveContentFileUrl(true, item.archivo, "/");
    assert.ok(!encodedUrl.includes("%2C"), `La URL codificada no debe contener %2C (rompe sirv/Vite): ${encodedUrl}`);
    const decodedByVite = decodeURI(encodedUrl.replace(/^\/planos\//, ""));
    const decodedByPortable = decodeURIComponent(encodedUrl.replace(/^\/planos\//, ""));
    assert.equal(decodedByVite, item.archivo, `decodeURI (Vite) no revierte al nombre real: ${item.archivo}`);
    assert.equal(decodedByPortable, item.archivo, `decodeURIComponent (portable) no revierte al nombre real: ${item.archivo}`);
}

const planosPdfFiles = fs.readdirSync(path.resolve(publicDir, "planos")).filter((f) => f.toLowerCase().endsWith(".pdf"));
assert.deepEqual(planosPdfFiles, ["Final para imprimir_compressed.pdf"], "app/public/planos/ debe contener únicamente Final para imprimir_compressed.pdf");

// 3. Validar documentos.json y existencia de archivos en app/public/documentos/ (intacto)
const documentos = readJsonArray("documentos/documentos.json");
assert.equal(documentos.length, 4, `Se esperaban 4 documentos intactos en documentos.json y hay ${documentos.length}`);

let existingDocsCount = 0;
for (const item of documentos) {
    assert.ok(typeof item.titulo === "string" && item.titulo.trim().length > 0, "Documento sin 'titulo'");
    assert.ok(typeof item.archivo === "string" && item.archivo.trim().length > 0, "Documento sin 'archivo'");
    assert.ok(!item.archivo.toLowerCase().includes("logo chichimecas"), "documentos.json no debe listar el logo");

    const fileAbs = path.resolve(publicDir, "documentos", item.archivo);
    if (fs.existsSync(fileAbs)) {
        assert.ok(fs.statSync(fileAbs).size > 0, `Documento vacío: ${item.archivo}`);
        existingDocsCount++;
    } else {
        assert.ok(
            Number(item.tamanoMB) > 50,
            `Documento <= 50 MB ausente en app/public/documentos/: ${item.archivo}`
        );
    }

    const encodedUrl = resolveContentFileUrl(false, item.archivo, "./");
    const relEncoded = encodedUrl.replace(/^\.\/documentos\//, "");
    assert.equal(decodeURI(relEncoded), item.archivo);
    assert.equal(decodeURIComponent(relEncoded), item.archivo);
}
assert.ok(existingDocsCount >= 3, "Deben existir al menos los 3 documentos versionados en app/public/documentos/");

// 4. Validar resolución de rutas públicas con y sin barra final en BASE_URL
assert.equal(resolvePublicAssetUrl("./models/modelos.json", "./"), "./models/modelos.json");
assert.equal(resolvePublicAssetUrl("/models/modelos.json", "."), "./models/modelos.json");
assert.equal(resolvePublicAssetUrl("planos/planos.json", "/subruta"), "/subruta/planos/planos.json");

// 5. Validar activos locales de MediaPipe para la cámara offline
const mediapipeFiles = [
    "mediapipe/hand_landmarker.task",
    "mediapipe/wasm/vision_wasm_internal.js",
    "mediapipe/wasm/vision_wasm_internal.wasm"
];
for (const mpRel of mediapipeFiles) {
    const mpAbs = path.resolve(publicDir, mpRel);
    assert.ok(fs.existsSync(mpAbs) && fs.statSync(mpAbs).size > 1024, `Falta activo offline de MediaPipe: ${mpRel}`);
}

// 6. Validar estructura de pestañas accesibles, subida de modelos y guía de gestos 3D en index.html y ui.js
const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");
assert.ok(indexHtml.includes('role="tablist"'), "index.html debe incluir role='tablist'");
assert.ok(!indexHtml.includes('data-tab="modelo"'), "La pesta?a de ejemplo debe quitarse");
assert.ok(indexHtml.includes('data-tab="speckle-1"') && indexHtml.includes('data-tab="speckle-2"'), "Faltan las pesta?as Speckle");
assert.ok(indexHtml.includes('data-tab="subir"'), "Falta pestaña 'Subir modelo'");
assert.ok(indexHtml.includes('data-tab="documentacion"'), "Falta pestaña 'Planos y documentos'");
assert.ok(indexHtml.includes('id="speckle-manual"') && indexHtml.includes('id="speckle-update"'), "Faltan acciones Speckle");
assert.ok(indexHtml.includes('id="speckle-panel-toggle"') && indexHtml.includes('id="speckle-panel"'), "Falta el toggle compacto o panel colapsable de Speckle");
for (const speckleControlId of ["speckle-url-input", "speckle-load-url", "speckle-reset-url", "speckle-url-error", "speckle-status", "speckle-progress", "speckle-update", "speckle-manual"]) {
    assert.ok(indexHtml.includes(`id="${speckleControlId}"`), `Falta control Speckle: #${speckleControlId}`);
}
assert.ok(indexHtml.includes('class="speckle-url-help"'), "Falta la ayuda del link Speckle");
assert.ok(indexHtml.includes('id="speckle-url-input"') && indexHtml.includes('id="speckle-load-url"') && indexHtml.includes('id="speckle-reset-url"') && indexHtml.includes('id="speckle-url-error"'), "Faltan controles de edición de vínculo Speckle");
assert.ok(!indexHtml.includes('id="main-menu-btn"'), "El menú desplegable anterior debe ser sustituido por pestañas");
assert.ok(indexHtml.includes('id="model-file-input"'), "Falta input para subir archivo local (#model-file-input)");
assert.ok(indexHtml.includes('id="session-models-list"'), "Falta lista de modelos subidos en la sesión (#session-models-list)");

assert.ok(indexHtml.includes("1 mano abierta + mover") && indexHtml.includes("rotar"), "Guía 3D debe mostrar regla de rotación con mano abierta");
assert.ok(indexHtml.includes("1 mano cerrada + mover") && indexHtml.includes("desplazar"), "Guía 3D debe mostrar regla de desplazamiento con puño");
assert.ok(indexHtml.includes("separar acerca / juntar aleja"), "Guía 3D debe mostrar regla de zoom con dos puños");
assert.ok(indexHtml.includes('data-content-filter="planos"') && indexHtml.includes('data-content-filter="documentos"'), "Faltan sub-vistas Planos y Documentos en #content-filter-bar");
assert.ok(!indexHtml.includes('data-content-filter="all"'), "El chip 'Todos' debe haberse reemplazado por las 2 sub-vistas Planos / Documentos");
assert.ok(indexHtml.includes('data-rule="detail-page"') && indexHtml.includes("1 mano abierta deslizar"), "Guía de detalle debe mostrar regla de cambio de lámina");
assert.ok(indexHtml.includes('id="idle-seconds-input"') && indexHtml.includes('id="idle-auto-checkbox"'), "Faltan controles de tiempo de inactividad");
assert.ok(indexHtml.includes('type="text"') && indexHtml.includes('inputmode="decimal"'), "El tiempo de inactividad debe ser un campo de texto decimal");
assert.ok(indexHtml.includes("guide-idle-seconds") && indexHtml.includes("giro automático"), "Guía 3D debe mostrar autorrotación configurable");

assert.equal(HAND_MESSAGES.rotating, "Mano abierta · rotando");
assert.equal(HAND_MESSAGES.panning, "Puño · desplazando");
assert.equal(HAND_MESSAGES.zooming, "2 puños · separar acerca, juntar aleja");
assert.equal(HAND_MESSAGES["no-hand"], "Sin movimiento · girando automáticamente");

// 7. Validar lógica de prioridad localStorage > speckle.json y validación de links Speckle sin DOM
const mockMap = new Map();
const mockStorage = {
    getItem: (k) => (mockMap.has(k) ? mockMap.get(k) : null),
    setItem: (k, v) => mockMap.set(k, String(v)),
    removeItem: (k) => mockMap.delete(k)
};
assert.equal(getSpeckleStorageKey("speckle-modelo-2"), "sanluis.speckle.url.speckle-modelo-2");

const unconfiguredEntry = { key: "speckle-modelo-2", url: "" };
assert.deepEqual(resolveEffectiveSpeckleUrl(unconfiguredEntry, mockStorage), {
    url: "",
    isCustom: false,
    defaultUrl: ""
});

const validWithToken = "https://app.speckle.systems/projects/f7b1da41ac/models/b94f356e70?embedToken=219d1c9429a5ba699e41ef01ad9e95f4a665dc03b3";
const validWithoutToken = "https://app.speckle.systems/projects/f7b1da41ac/models/b94f356e70";
assert.equal(validateSpeckleUrlInput(validWithToken).valid, true);
assert.equal(validateSpeckleUrlInput(validWithoutToken).valid, true);
assert.equal(validateSpeckleUrlInput("no-es-url").valid, false);
assert.equal(validateSpeckleUrlInput("no-es-url").error, SPECKLE_URL_INVALID_MESSAGE);
assert.equal(validateSpeckleUrlInput("https://app.speckle.systems/streams/123").valid, false);
assert.equal(validateSpeckleUrlInput("").valid, false);

writeStoredSpeckleUrl("speckle-modelo-2", validWithToken, mockStorage);
assert.deepEqual(resolveEffectiveSpeckleUrl(unconfiguredEntry, mockStorage), {
    url: validWithToken,
    isCustom: true,
    defaultUrl: ""
});

const defaultEntry = { key: "complejo", url: validWithoutToken };
writeStoredSpeckleUrl("complejo", validWithToken, mockStorage);
assert.equal(resolveEffectiveSpeckleUrl(defaultEntry, mockStorage).url, validWithToken);
assert.equal(resolveEffectiveSpeckleUrl(defaultEntry, mockStorage).isCustom, true);

clearStoredSpeckleUrl("complejo", mockStorage);
assert.deepEqual(resolveEffectiveSpeckleUrl(defaultEntry, mockStorage), {
    url: validWithoutToken,
    isCustom: false,
    defaultUrl: validWithoutToken
});

console.log("smoke-assets tests: TODOS LOS TESTS PASARON EXITOSAMENTE (OK).");
