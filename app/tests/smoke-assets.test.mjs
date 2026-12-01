/**
 * smoke-assets.test.mjs — Prueba de humo automatizada de descriptores JSON,
 * integridad de archivos públicos (modelos, planos, documentos, MediaPipe)
 * y codificación URI compatible con Vite (decodeURI) y serve.mjs (decodeURIComponent).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolvePublicAssetUrl, resolveContentFileUrl } from "../src/model-loader.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, "../public");

console.log("Iniciando prueba de humo de descriptores JSON y activos públicos...");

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

    // Verificar compatibilidad de URL con decodeURI (usado por sirv en Vite dev/preview) y decodeURIComponent (serve.mjs)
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
        // Solo se tolera ausencia en clon limpio si supera el umbral de 50 MB de GitHub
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

console.log("smoke-assets tests: TODOS LOS TESTS PASARON EXITOSAMENTE (OK).");
