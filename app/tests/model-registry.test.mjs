import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as THREE from "three";
import {
    getModelRegistry,
    clearModelRegistryCache,
    loadModel,
    disposeModel,
    DEFAULT_MODEL_REGISTRY
} from "../src/model-loader.js";
import {
    parseCliArgs,
    loadModelRegistryFile,
    resolveModelPaths,
    runConvertModels
} from "../tools/convert-models.mjs";

console.log("Iniciando pruebas de registro dinámico de modelos (modelos.json) y sustitución...");

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "san-luis-registry-test-"));

try {
    // Crear estructura temporal aislada simulando raíz del proyecto y app/
    const tempFbxDir = path.join(tempRoot, "fbx_edificio_educacion");
    const tempAppDir = path.join(tempRoot, "app");
    const tempPublicModelsDir = path.join(tempAppDir, "public", "models");
    fs.mkdirSync(tempFbxDir, { recursive: true });
    fs.mkdirSync(tempPublicModelsDir, { recursive: true });

    const tempRegistryFile = path.join(tempPublicModelsDir, "modelos.json");

    // Copia temporal del registro incluyendo un tercer modelo "prueba" y sustitución de ruta
    const tempRegistryData = [
        {
            key: "complejo",
            nombre: "Complejo",
            glb: "models/complejo/centro_san_luis_complejo_v2.glb",
            fbx: "models/complejo/centro_san_luis_complejo_v2.fbx",
            origen: "../fbx_edificio_educacion/Z_DEMO_COMPLETO.fbx",
            orden: 1,
            upAxis: "z"
        },
        {
            key: "prueba",
            nombre: "Pabellón Cultural de Prueba",
            glb: "models/prueba/pabellon_prueba_v1.glb",
            fbx: "models/prueba/pabellon_prueba_v1.fbx",
            origen: "../fbx_edificio_educacion/Z_PABELLON_PRUEBA.fbx",
            orden: 3,
            upAxis: "z"
        },
        {
            key: "educacion",
            nombre: "Edificio de Educación",
            glb: "models/educacion/educacion_detalle_v1.glb",
            fbx: "models/educacion/educacion_detalle_v1.fbx",
            origen: "../fbx_edificio_educacion/Z_DEMO_EDUCACION_DETALLE.fbx",
            orden: 2
        }
    ];

    fs.writeFileSync(tempRegistryFile, JSON.stringify(tempRegistryData, null, 2), "utf8");

    // -------------------------------------------------------------
    // 1. Resolución de getModelRegistry() desde el archivo temporal (vía fetch mock)
    // -------------------------------------------------------------
    let fetchCount = 0;
    const mockFetchOk = async (url) => {
        fetchCount++;
        assert.ok(String(url).endsWith("models/modelos.json"), `URL inesperada: ${url}`);
        const jsonText = fs.readFileSync(tempRegistryFile, "utf8");
        return {
            ok: true,
            status: 200,
            async json() {
                return JSON.parse(jsonText);
            }
        };
    };

    const resolvedList = await getModelRegistry({
        baseUrl: "./",
        fetchImpl: mockFetchOk
    });

    assert.equal(resolvedList.length, 3, "Debe resolver los 3 modelos del registro temporal");
    assert.deepEqual(
        resolvedList.map((m) => m.key),
        ["complejo", "educacion", "prueba"],
        "Debe ordenar los modelos ascendentemente por el campo 'orden'"
    );
    assert.equal(resolvedList[1].upAxis, "z", "upAxis opcional debe asumir 'z' por defecto");
    assert.equal(resolvedList[2].nombre, "Pabellón Cultural de Prueba");

    // Verificar caché de getModelRegistry() usando globalThis.fetch temporalmente
    const originalGlobalFetch = globalThis.fetch;
    try {
        fetchCount = 0;
        clearModelRegistryCache();
        globalThis.fetch = mockFetchOk;

        const cachedA = await getModelRegistry();
        const cachedB = await getModelRegistry();
        assert.equal(fetchCount, 1, "getModelRegistry() debe cachear la respuesta y hacer un solo fetch");
        assert.equal(cachedA.length, 3);
        assert.equal(cachedB[2].key, "prueba");

        // -------------------------------------------------------------
        // 2. Respaldo interno si modelos.json no existe (404)
        // -------------------------------------------------------------
        clearModelRegistryCache();
        globalThis.fetch = async () => ({ ok: false, status: 404 });
        const fallbackList = await getModelRegistry();
        assert.equal(fallbackList.length, DEFAULT_MODEL_REGISTRY.length, "Ante 404 debe usar el respaldo interno de 2 modelos");
        assert.deepEqual(fallbackList.map((m) => m.key), ["complejo", "educacion"]);
    } finally {
        globalThis.fetch = originalGlobalFetch;
        clearModelRegistryCache();
    }

    // -------------------------------------------------------------
    // 3. Carga de tercer modelo "prueba" con loadModel (GLB -> fallback FBX, centrado y Y=0)
    // -------------------------------------------------------------
    const requestedUrls = [];
    const mockLoadersGlbOk = {
        gltfLoader: {
            load(url, onLoad) {
                requestedUrls.push({ type: "glb", url });
                const scene = new THREE.Group();
                const mesh = new THREE.Mesh(
                    new THREE.BoxGeometry(20, 10, 30),
                    new THREE.MeshStandardMaterial({ color: 0x156082 })
                );
                // Desplazado de origen y elevado sobre Y=5 para verificar normalización a Y=0 y X=0,Z=0
                mesh.position.set(45, 10, -25);
                scene.add(mesh);
                onLoad({ scene });
            }
        },
        fbxLoader: {
            load(_url, _onLoad, _onProgress, onError) {
                onError(new Error("No debería invocarse FBX si GLB cargó con éxito"));
            }
        }
    };

    const loadedPrueba = await loadModel("prueba", {
        registryOptions: { baseUrl: "/app/", fetchImpl: mockFetchOk },
        loaders: mockLoadersGlbOk
    });

    assert.equal(requestedUrls.length, 1);
    assert.equal(requestedUrls[0].url, "/app/models/prueba/pabellon_prueba_v1.glb");
    assert.equal(loadedPrueba.model.userData.modelKey, "prueba");
    assert.equal(loadedPrueba.model.userData.format, "glb");
    assert.ok(Math.abs(loadedPrueba.bounds.center.x) < 1e-4, "El modelo 'prueba' debe quedar centrado en X=0");
    assert.ok(Math.abs(loadedPrueba.bounds.center.z) < 1e-4, "El modelo 'prueba' debe quedar centrado en Z=0");
    assert.ok(Math.abs(loadedPrueba.bounds.box.min.y) < 1e-4, "El modelo 'prueba' debe quedar apoyado en Y=0");

    // Verificar sustitución de un modelo existente ("complejo" apuntando a v2.glb en modelos.json)
    requestedUrls.length = 0;
    await loadModel("complejo", {
        configOverride: {
            // Simula llamada heredada desde main.js con la ruta por defecto v1
            glbPath: "/app/models/complejo/centro_san_luis_complejo_v1.glb",
            fbxPath: "/app/models/complejo/centro_san_luis_complejo_v1.fbx"
        },
        registryOptions: { baseUrl: "/app/", fetchImpl: mockFetchOk },
        loaders: mockLoadersGlbOk
    });
    assert.equal(
        requestedUrls[0].url,
        "/app/models/complejo/centro_san_luis_complejo_v2.glb",
        "Al sustituir la ruta de 'complejo' en modelos.json debe prevalecer la nueva ruta v2"
    );

    // Verificar fallback automático GLB -> FBX en "prueba" y orientación Z-UP -> Y-UP
    const fallbackUrls = [];
    const mockLoadersFbxFallback = {
        gltfLoader: {
            load(url, _onLoad, _onProgress, onError) {
                fallbackUrls.push({ type: "glb", url });
                onError(new Error("GLB ausente simulado"));
            }
        },
        fbxLoader: {
            load(url, onLoad) {
                fallbackUrls.push({ type: "fbx", url });
                const fbxGroup = new THREE.Group();
                // Caja Z-UP cruda (altura de 40 en eje Z, sin rotación previa)
                const zUpMesh = new THREE.Mesh(
                    new THREE.BoxGeometry(10, 10, 40),
                    new THREE.MeshStandardMaterial()
                );
                fbxGroup.add(zUpMesh);
                onLoad(fbxGroup);
            }
        }
    };

    const loadedPruebaFbx = await loadModel("prueba", {
        registryOptions: { baseUrl: "./", fetchImpl: mockFetchOk },
        loaders: mockLoadersFbxFallback
    });

    assert.equal(fallbackUrls.length, 2, "Debe intentar GLB y caer en FBX de respaldo");
    assert.equal(fallbackUrls[1].url, "./models/prueba/pabellon_prueba_v1.fbx");
    assert.equal(loadedPruebaFbx.model.userData.format, "fbx");
    assert.ok(
        loadedPruebaFbx.bounds.size.y > loadedPruebaFbx.bounds.size.x * 2,
        "Con upAxis='z', la dimensión Z=40 del FBX crudo debe orientarse hacia el eje vertical Y"
    );
    assert.ok(Math.abs(loadedPruebaFbx.bounds.box.min.y) < 1e-4, "El respaldo FBX debe quedar apoyado en Y=0");

    disposeModel(loadedPrueba.model);
    disposeModel(loadedPruebaFbx.model);

    // -------------------------------------------------------------
    // 4. Verificación de convert-models.mjs (--only prueba, copia respaldo y salto al día)
    // -------------------------------------------------------------
    assert.deepEqual(
        parseCliArgs(["--only", "prueba"]),
        { onlyKey: "prueba", registryPath: null, force: false }
    );

    const diskRegistry = loadModelRegistryFile(tempRegistryFile);
    assert.equal(diskRegistry.length, 3);
    const resolvedPruebaPaths = resolveModelPaths(diskRegistry[2], tempAppDir);
    assert.equal(resolvedPruebaPaths.sourceFbxPath, path.join(tempFbxDir, "Z_PABELLON_PRUEBA.fbx"));
    assert.equal(resolvedPruebaPaths.backupFbxPath, path.join(tempPublicModelsDir, "prueba", "pabellon_prueba_v1.fbx"));
    assert.equal(resolvedPruebaPaths.glbPath, path.join(tempPublicModelsDir, "prueba", "pabellon_prueba_v1.glb"));

    // Crear FBX ficticio temporal solo para "prueba" y ejecutar runConvertModels con --only prueba
    const dummyOriginalBytes = Buffer.from("Kaydara FBX Binary  \x00\x1a\x00PRUEBA_ORIGINAL_IMMUTABLE");
    fs.writeFileSync(resolvedPruebaPaths.sourceFbxPath, dummyOriginalBytes);

    let conversionRuns = 0;
    const firstRun = await runConvertModels({
        onlyKey: "prueba",
        registryPath: tempRegistryFile,
        baseAppDir: tempAppDir,
        skipVerifyOriginals: true,
        converterImpl: async ({ glbPath }) => {
            conversionRuns++;
            fs.writeFileSync(glbPath, Buffer.from("glTF_MOCK_BINARY"));
        }
    });

    assert.equal(firstRun.length, 1, "--only prueba solo debe procesar ese modelo");
    assert.equal(firstRun[0].key, "prueba");
    assert.equal(firstRun[0].skipped, false);
    assert.equal(conversionRuns, 1);
    assert.ok(fs.existsSync(resolvedPruebaPaths.backupFbxPath), "Debe haber copiado el FBX de respaldo en public/models/prueba/");
    assert.ok(fs.existsSync(resolvedPruebaPaths.glbPath), "Debe haber generado el GLB destino");
    assert.deepEqual(
        fs.readFileSync(resolvedPruebaPaths.sourceFbxPath),
        dummyOriginalBytes,
        "El FBX de origen jamás debe ser modificado"
    );

    // Segunda ejecución inmediata: debe saltar "prueba" por estar al día
    const secondRun = await runConvertModels({
        onlyKey: "prueba",
        registryPath: tempRegistryFile,
        baseAppDir: tempAppDir,
        skipVerifyOriginals: true,
        converterImpl: async () => {
            conversionRuns++;
        }
    });

    assert.equal(secondRun[0].skipped, true, "La segunda ejecución sin cambios debe saltar el modelo al día");
    assert.equal(conversionRuns, 1, "No debe volver a invocar el conversor cuando está al día");
} finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log("model-registry tests: TODOS LOS TESTS PASARON EXITOSAMENTE (OK).");
