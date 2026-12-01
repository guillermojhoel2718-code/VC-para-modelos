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
import { HAND_MESSAGES } from "../src/ui.js";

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

// 1. Validar modelos.json y existencia real de archivos GLB/FBX en app/public/
const modelos = readJsonArray("models/modelos.json");
const modelKeys = new Set(modelos.map((m) => m.key));
assert.ok(modelKeys.has("complejo"), "modelos.json debe incluir 'complejo'");
assert.ok(modelKeys.has("educacion"), "modelos.json debe incluir 'educacion'");

for (const entry of modelos) {
    assert.ok(typeof entry.key === "string" && entry.key.trim().length > 0, "Cada modelo requiere 'key'");
    assert.ok(typeof entry.nombre === "string" && entry.nombre.trim().length > 0, `Modelo ${entry.key} requiere 'nombre'`);
    assert.ok(Number.isFinite(Number(entry.orden)), `Modelo ${entry.key} requiere 'orden' numérico`);

    const glbAbs = entry.glb ? path.resolve(publicDir, entry.glb) : null;
    const fbxAbs = entry.fbx ? path.resolve(publicDir, entry.fbx) : null;
    const glbExists = Boolean(glbAbs && fs.existsSync(glbAbs) && fs.statSync(glbAbs).size > 1024);
    const fbxExists = Boolean(fbxAbs && fs.existsSync(fbxAbs) && fs.statSync(fbxAbs).size > 1024);

    assert.ok(
        glbExists || fbxExists,
        `El modelo "${entry.key}" no tiene ningún archivo .glb o .fbx válido en app/public/`
    );
}

// 2. Validar planos.json y existencia de archivos en app/public/planos/
const planos = readJsonArray("planos/planos.json");
assert.equal(planos.length, 10, `Se esperaban 10 planos en planos.json y se encontraron ${planos.length}`);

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

// 3. Validar documentos.json y existencia de archivos en app/public/documentos/
const documentos = readJsonArray("documentos/documentos.json");
assert.ok(documentos.length >= 4, `Se esperaban al menos 4 documentos en documentos.json y hay ${documentos.length}`);
assert.equal(planos.length + documentos.length, 14, "El catálogo unificado debe sumar 14 elementos (10 planos + 4 documentos)");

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
assert.ok(indexHtml.includes('data-tab="modelo"'), "Falta pestaña 'Modelo'");
assert.ok(indexHtml.includes('data-tab="subir"'), "Falta pestaña 'Subir modelo'");
assert.ok(indexHtml.includes('data-tab="documentacion"'), "Falta pestaña 'Planos y documentos'");
assert.ok(!indexHtml.includes('id="main-menu-btn"'), "El menú desplegable anterior debe ser sustituido por pestañas");
assert.ok(indexHtml.includes('id="model-file-input"'), "Falta input para subir archivo local (#model-file-input)");
assert.ok(indexHtml.includes('id="session-models-list"'), "Falta lista de modelos subidos en la sesión (#session-models-list)");

assert.ok(indexHtml.includes("1 mano abierta + mover") && indexHtml.includes("rotar"), "Guía 3D debe mostrar regla de rotación con mano abierta");
assert.ok(indexHtml.includes("1 mano cerrada + mover") && indexHtml.includes("desplazar"), "Guía 3D debe mostrar regla de desplazamiento con puño");
assert.ok(indexHtml.includes("separar acerca / juntar aleja"), "Guía 3D debe mostrar regla de zoom con 2 manos");
assert.ok(indexHtml.includes("Sin movimiento 2 s") && indexHtml.includes("giro automático"), "Guía 3D debe mostrar autorrotación a 2 s");

assert.equal(HAND_MESSAGES.rotating, "Mano abierta · rotando");
assert.equal(HAND_MESSAGES.panning, "Puño · desplazando");
assert.equal(HAND_MESSAGES.zooming, "2 manos · separar acerca, juntar aleja");
assert.equal(HAND_MESSAGES["no-hand"], "Sin movimiento · girando automáticamente");

console.log("smoke-assets tests: TODOS LOS TESTS PASARON EXITOSAMENTE (OK).");
