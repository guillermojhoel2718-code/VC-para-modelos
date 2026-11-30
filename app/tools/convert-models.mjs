import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import convertFbx from "fbx2gltf";
import { verifyOriginals } from "./verify-originals.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");

const MODELS = [
    {
        key: "complejo",
        name: "Complejo General",
        fbx: path.resolve(appRoot, "public/models/complejo/centro_san_luis_complejo_v1.fbx"),
        glb: path.resolve(appRoot, "public/models/complejo/centro_san_luis_complejo_v1.glb")
    },
    {
        key: "educacion",
        name: "Edificio de Educación Detalle",
        fbx: path.resolve(appRoot, "public/models/educacion/educacion_detalle_v1.fbx"),
        glb: path.resolve(appRoot, "public/models/educacion/educacion_detalle_v1.glb")
    }
];

function formatBytes(bytes) {
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

async function convertModel(modelConfig) {
    const { key, name, fbx, glb } = modelConfig;
    console.log(`\n========================================`);
    console.log(`Procesando [${name}] (${key})`);
    console.log(`========================================`);

    if (!fs.existsSync(fbx)) {
        throw new Error(
            `No se encontró el archivo FBX de origen: ${fbx}.\nEjecuta "npm run setup" primero.`
        );
    }

    const fbxStats = fs.statSync(fbx);
    console.log(`Tamano original FBX: ${formatBytes(fbxStats.size)} (${fbxStats.size} bytes)`);

    const tempRawGlb = path.resolve(path.dirname(glb), `temp_${key}_raw.glb`);

    // 1. FBX -> GLB intermedio mediante fbx2gltf
    console.log(`\n[Paso 1/2] Convirtiendo FBX a GLB con fbx2gltf...`);
    const t0 = Date.now();
    await convertFbx(fbx, tempRawGlb, ["--binary", "--pbr-metallic-roughness"]);
    const rawStats = fs.statSync(tempRawGlb);
    console.log(`GLB intermedio generado en ${((Date.now() - t0) / 1000).toFixed(1)}s (${formatBytes(rawStats.size)})`);

    // 2. Optimización con @gltf-transform (meshopt, weld, dedup, simplify moderado, quantize)
    console.log(`\n[Paso 2/2] Optimizando con gltf-transform (weld, dedup, simplify, meshopt)...`);
    const t1 = Date.now();
    const gltfTransformCmd = `npx gltf-transform optimize "${tempRawGlb}" "${glb}" --compress meshopt --simplify-error 0.0001`;
    execSync(gltfTransformCmd, {
        cwd: appRoot,
        stdio: "inherit"
    });
    console.log(`Optimizacion completada en ${((Date.now() - t1) / 1000).toFixed(1)}s`);

    // Limpieza de temporal
    if (fs.existsSync(tempRawGlb)) {
        fs.unlinkSync(tempRawGlb);
    }

    const glbStats = fs.statSync(glb);
    const reductionPercent = (((fbxStats.size - glbStats.size) / fbxStats.size) * 100).toFixed(1);

    console.log(`\n--- Resumen para ${name} ---`);
    console.log(`FBX original:       ${formatBytes(fbxStats.size)}`);
    console.log(`GLB comprimido:     ${formatBytes(glbStats.size)}`);
    console.log(`Reducción:          ${reductionPercent}%`);
    console.log(`Destino:            ${glb}`);

    return {
        key,
        name,
        fbxSize: fbxStats.size,
        glbSize: glbStats.size,
        reductionPercent
    };
}

async function main() {
    console.log("=== INICIO DE CONVERSIÓN Y OPTIMIZACIÓN DE MODELOS 3D ===");

    // Verificar que los FBX originales en fbx_edificio_educacion/ nunca se alteren
    verifyOriginals();

    const results = [];
    for (const model of MODELS) {
        const res = await convertModel(model);
        results.push(res);
    }

    // Verificar nuevamente que los originales no sufrieron cambios
    console.log("\nVerificando integridad final de originales tras la conversión...");
    verifyOriginals();

    console.log("\n========================================");
    console.log("TABLA FINAL DE MODELOS CONVERTIDOS");
    console.log("========================================");
    for (const r of results) {
        console.log(
            `- ${r.name}: ${formatBytes(r.fbxSize)} (FBX) -> ${formatBytes(r.glbSize)} (GLB meshopt) | Reducción: ${r.reductionPercent}%`
        );
    }
    console.log("========================================\n");
}

main().catch((err) => {
    console.error("\n[ERROR FATAL EN CONVERSIÓN DE MODELOS]:", err);
    process.exit(1);
});
