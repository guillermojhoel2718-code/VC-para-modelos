import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyOriginals } from "./verify-originals.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const projectRoot = path.resolve(appRoot, "..");

const HAND_LANDMARKER_URL =
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

async function downloadFile(url, destPath) {
    console.log(`Descargando ${url} -> ${destPath}...`);
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`Fallo al descargar ${url}: HTTP ${res.status} ${res.statusText}`);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, buffer);
    console.log(`[OK] Descarga completa: ${destPath} (${buffer.length} bytes)`);
}

async function setupAssets() {
    console.log("=== INICIO SETUP ASSETS ===");

    // 1. Verificar integridad antes de cualquier operacion
    console.log("\n[Paso 1/4] Verificando FBX originales antes de copiar...");
    verifyOriginals();

    // 2. Copiar WASM de MediaPipe
    console.log("[Paso 2/4] Copiando WASM de MediaPipe...");
    const wasmSourceDir = path.resolve(appRoot, "node_modules/@mediapipe/tasks-vision/wasm");
    const wasmDestDir = path.resolve(appRoot, "public/mediapipe/wasm");

    if (!fs.existsSync(wasmSourceDir)) {
        throw new Error(
            `No se encontro el directorio WASM en: ${wasmSourceDir}. Ejecuta npm install primero en app/.`
        );
    }

    fs.mkdirSync(wasmDestDir, { recursive: true });
    const wasmFiles = fs.readdirSync(wasmSourceDir);
    for (const file of wasmFiles) {
        const srcFile = path.join(wasmSourceDir, file);
        const dstFile = path.join(wasmDestDir, file);
        fs.copyFileSync(srcFile, dstFile);
        console.log(`  Copiado: wasm/${file}`);
    }
    console.log("[OK] Archivos WASM copiados exitosamente.");

    // 3. Descargar hand_landmarker.task si falta
    console.log("\n[Paso 3/4] Verificando hand_landmarker.task...");
    const taskModelDest = path.resolve(appRoot, "public/mediapipe/hand_landmarker.task");
    if (!fs.existsSync(taskModelDest) || fs.statSync(taskModelDest).size === 0) {
        await downloadFile(HAND_LANDMARKER_URL, taskModelDest);
    } else {
        console.log(`[OK] hand_landmarker.task ya existe (${fs.statSync(taskModelDest).size} bytes).`);
    }

    // 4. Copiar FBX originales si faltan
    console.log("\n[Paso 4/4] Verificando FBX en app/public/models/...");
    const modelsToCopy = [
        {
            src: path.resolve(projectRoot, "fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx"),
            dst: path.resolve(appRoot, "public/models/complejo/centro_san_luis_complejo_v1.fbx")
        },
        {
            src: path.resolve(projectRoot, "fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx"),
            dst: path.resolve(appRoot, "public/models/educacion/educacion_detalle_v1.fbx")
        }
    ];

    for (const item of modelsToCopy) {
        fs.mkdirSync(path.dirname(item.dst), { recursive: true });
        if (!fs.existsSync(item.dst)) {
            console.log(`Copiando ${path.basename(item.src)} -> ${item.dst}...`);
            fs.copyFileSync(item.src, item.dst);
            console.log(`[OK] Copiado: ${item.dst}`);
        } else {
            console.log(`[OK] Ya existe: ${item.dst} (${fs.statSync(item.dst).size} bytes).`);
        }
    }

    // 5. Verificar integridad final de los originales
    console.log("\nVerificando integridad final de FBX originales...");
    verifyOriginals();

    console.log("=== SETUP ASSETS COMPLETADO CON EXITO ===\n");
}

setupAssets().catch((err) => {
    console.error("\n[ERROR FATAL EN SETUP ASSETS]:", err);
    process.exit(1);
});
