import assert from "node:assert/strict";
import * as THREE from "three";
import {
    parseSpeckleUrl,
    argbToColorAndAlpha,
    unitScaleFactor,
    triangulateSpeckleFaces,
    decodeSgeoMesh,
    getLatestSpeckleVersion,
    loadSpeckleLocalCopy,
    loadSpeckleModel,
    disposeSpeckleModel
} from "../src/speckle-loader.js";

console.log("Iniciando pruebas unitarias de speckle-loader...");

// 1. parseSpeckleUrl
{
    const url = "https://app.speckle.systems/projects/f7b1da41ac/models/b94f356e70?embedToken=219d1c9429a5ba699e41ef01ad9e95f4a665dc03b3";
    const parsed = parseSpeckleUrl(url);
    assert.equal(parsed.server, "https://app.speckle.systems");
    assert.equal(parsed.projectId, "f7b1da41ac");
    assert.equal(parsed.modelId, "b94f356e70");
    assert.equal(parsed.token, "219d1c9429a5ba699e41ef01ad9e95f4a665dc03b3");

    const noToken = parseSpeckleUrl("https://speckle.example.org/projects/proj1/models/mod2@abc123");
    assert.equal(noToken.server, "https://speckle.example.org");
    assert.equal(noToken.projectId, "proj1");
    assert.equal(noToken.modelId, "mod2");
    assert.equal(noToken.token, null);

    const embedWithHash = parseSpeckleUrl(
        "https://app.speckle.systems/projects/f7b1da41ac/models/b94f356e70?embedToken=tok_embed_1#embed=%7B%22isEnabled%22%3Atrue%7D"
    );
    assert.equal(embedWithHash.projectId, "f7b1da41ac");
    assert.equal(embedWithHash.modelId, "b94f356e70");
    assert.equal(embedWithHash.token, "tok_embed_1");

    const hashToken = parseSpeckleUrl(
        "https://app.speckle.systems/projects/f7b1da41ac/models/b94f356e70#access_token=tok_hash_2"
    );
    assert.equal(hashToken.token, "tok_hash_2");

    assert.throws(() => parseSpeckleUrl(""));
    assert.throws(() => parseSpeckleUrl("not-a-url"));
    assert.throws(() => parseSpeckleUrl("https://app.speckle.systems/streams/123"));
}

// 2. triangulateSpeckleFaces (triángulos, quads, n-gonos y casos borde)
{
    // Triángulo simple: [3, 0, 1, 2]
    assert.deepEqual(
        Array.from(triangulateSpeckleFaces([3, 0, 1, 2])),
        [0, 1, 2]
    );

    // Quad: [4, 0, 1, 2, 3] -> (0,1,2) y (0,2,3)
    assert.deepEqual(
        Array.from(triangulateSpeckleFaces([4, 0, 1, 2, 3])),
        [0, 1, 2, 0, 2, 3]
    );

    // Pentágono (5 vértices) + Triángulo: [5, 10, 11, 12, 13, 14, 3, 20, 21, 22]
    assert.deepEqual(
        Array.from(triangulateSpeckleFaces([5, 10, 11, 12, 13, 14, 3, 20, 21, 22])),
        [10, 11, 12, 10, 12, 13, 10, 13, 14, 20, 21, 22]
    );

    // Arreglo vacío o cara degenerada (<3 vértices)
    assert.deepEqual(Array.from(triangulateSpeckleFaces([])), []);
    assert.deepEqual(Array.from(triangulateSpeckleFaces([2, 0, 1, 3, 4, 5, 6])), [4, 5, 6]);
}

// 3. argbToColorAndAlpha
{
    // 0xFFFFFFFF = -1 (blanco opaco)
    const white = argbToColorAndAlpha(-1);
    assert.equal(white.colorHex, 0xffffff);
    assert.equal(white.alpha, 1);

    // 0x80FF0000 = -2130771968 (rojo ~50% alfa)
    const semiRed = argbToColorAndAlpha(0x80ff0000 | 0);
    assert.equal(semiRed.colorHex, 0xff0000);
    assert.ok(Math.abs(semiRed.alpha - 128 / 255) < 1e-6);

    // -394759 (0xFFF9F9F9, Enlucido - Blanco del modelo real)
    const plaster = argbToColorAndAlpha(-394759);
    assert.equal(plaster.colorHex, 0xf9f9f9);
    assert.equal(plaster.alpha, 1);

    // Nulo -> color neutro por defecto
    const fallback = argbToColorAndAlpha(null);
    assert.equal(fallback.alpha, 1);
}

// 4. unitScaleFactor
{
    assert.equal(unitScaleFactor("m"), 1);
    assert.equal(unitScaleFactor("Meters"), 1);
    assert.equal(unitScaleFactor("cm"), 0.01);
    assert.equal(unitScaleFactor("mm"), 0.001);
    assert.ok(Math.abs(unitScaleFactor("ft") - 0.3048) < 1e-9);
    assert.ok(Math.abs(unitScaleFactor("in") - 0.0254) < 1e-9);
    assert.equal(unitScaleFactor(null), 1);
}

// 5. decodeSgeoMesh (blob SGEO sintético válido y casos inválidos)
{
    const verts = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    const faces = [3, 0, 1, 2];
    const buf = new ArrayBuffer(24 + verts.length * 8 + faces.length * 4);
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);
    // "SGEO"
    bytes[0] = 0x53; bytes[1] = 0x47; bytes[2] = 0x45; bytes[3] = 0x4f;
    dv.setUint32(4, 1, true); // version
    dv.setUint32(8, 3, true); // type = mesh
    dv.setUint32(16, 3, true); // vertCount
    dv.setUint32(20, 4, true); // faceLen
    for (let i = 0; i < verts.length; i++) {
        dv.setFloat64(24 + i * 8, verts[i], true);
    }
    for (let i = 0; i < faces.length; i++) {
        dv.setInt32(24 + verts.length * 8 + i * 4, faces[i], true);
    }

    const decoded = decodeSgeoMesh(bytes);
    assert.deepEqual(Array.from(decoded.vertices), verts);
    assert.deepEqual(Array.from(decoded.faces), faces);

    // Patrón real de aff8a2f91c (Edificio Educación): offset 4 = 1 (mesh), offset 8 = 6 (unidades ft)
    dv.setUint32(8, 6, true);
    const decodedFt = decodeSgeoMesh(bytes);
    assert.deepEqual(Array.from(decodedFt.vertices), verts);
    assert.deepEqual(Array.from(decodedFt.faces), faces);

    // Subtipo no-malla (ej. 257 = line) debe seguir rechazándose
    dv.setUint32(4, 257, true);
    assert.throws(() => decodeSgeoMesh(bytes), /no soportado/i);

    assert.throws(() => decodeSgeoMesh(new Uint8Array(10)));
    const badMagic = new Uint8Array(24);
    assert.throws(() => decodeSgeoMesh(badMagic));
}

// 6. disposeSpeckleModel
{
    const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: 0x00ff00 })
    );
    disposeSpeckleModel(mesh);
    disposeSpeckleModel(null);
}

// 7. loadSpeckleLocalCopy con URL vacía devuelve null limpio
{
    assert.equal(await loadSpeckleLocalCopy(""), null);
    assert.equal(await loadSpeckleLocalCopy("   "), null);
    assert.equal(await loadSpeckleLocalCopy(null), null);
    assert.equal(await loadSpeckleLocalCopy(undefined), null);
}

// 8. Aislamiento en IndexedDB por projectId:modelId para múltiples URLs simultáneas
{
    const storeMap = new Map([
        [
            "projA:mod1",
            {
                key: "projA:mod1",
                name: "Modelo A",
                versionId: "vA",
                updatedAt: "2026-12-03T00:00:00.000Z",
                groups: {
                    merged: [
                        {
                            material: { colorHex: 0xff0000, opacity: 1, metalness: 0, roughness: 0.8, emissiveHex: 0 },
                            positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
                            normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
                            indices: new Uint32Array([0, 1, 2])
                        }
                    ],
                    instanced: []
                }
            }
        ],
        [
            "projB:mod2",
            {
                key: "projB:mod2",
                name: "Modelo B",
                versionId: "vB",
                updatedAt: "2026-12-03T01:00:00.000Z",
                groups: {
                    merged: [
                        {
                            material: { colorHex: 0x0000ff, opacity: 1, metalness: 0, roughness: 0.8, emissiveHex: 0 },
                            positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]),
                            normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
                            indices: new Uint32Array([0, 1, 2])
                        }
                    ],
                    instanced: []
                }
            }
        ]
    ]);

    const prevIndexedDb = globalThis.indexedDB;
    globalThis.indexedDB = {
        open() {
            const req = {
                result: {
                    objectStoreNames: { contains: () => true },
                    transaction() {
                        return {
                            objectStore() {
                                return {
                                    get(key) {
                                        const getReq = { result: storeMap.get(key) ?? null };
                                        queueMicrotask(() => getReq.onsuccess?.());
                                        return getReq;
                                    }
                                };
                            }
                        };
                    },
                    close() {}
                }
            };
            queueMicrotask(() => req.onsuccess?.());
            return req;
        }
    };

    try {
        const [resA, resB] = await Promise.all([
            loadSpeckleLocalCopy("https://app.speckle.systems/projects/projA/models/mod1"),
            loadSpeckleLocalCopy("https://app.speckle.systems/projects/projB/models/mod2")
        ]);
        assert.equal(resA.source, "cache");
        assert.equal(resA.versionId, "vA");
        assert.equal(resA.name, "Modelo A");
        assert.equal(resB.source, "cache");
        assert.equal(resB.versionId, "vB");
        assert.equal(resB.name, "Modelo B");

        // 9. Propiedades de optimización de render en la escena normalizada
        let checkedMeshes = 0;
        resA.object3d.traverse((child) => {
            if (child !== resA.object3d) {
                assert.equal(child.matrixAutoUpdate, false);
                assert.equal(child.castShadow, false);
                assert.equal(child.receiveShadow, false);
                assert.equal(child.frustumCulled, true);
            }
            if (child.isMesh) {
                checkedMeshes++;
                assert.ok(child.geometry.boundingSphere !== null);
                assert.ok(child.geometry.boundingBox !== null);
            }
        });
        assert.ok(checkedMeshes > 0);

        disposeSpeckleModel(resA.object3d);
        disposeSpeckleModel(resB.object3d);
    } finally {
        globalThis.indexedDB = prevIndexedDb;
    }
}

// 10. Manejo claro de error 401 / "You are not logged in to this server"
{
    const prevFetch = globalThis.fetch;
    const prevIndexedDb = globalThis.indexedDB;
    globalThis.indexedDB = undefined;

    try {
        // Caso A: HTTP 401 con cuerpo GraphQL
        globalThis.fetch = async () => new Response(
            JSON.stringify({
                errors: [{
                    message: "You are not logged in to this server",
                    extensions: { code: "UNAUTHORIZED" }
                }]
            }),
            { status: 401, headers: { "Content-Type": "application/json" } }
        );

        await assert.rejects(
            () => getLatestSpeckleVersion("https://app.speckle.systems/projects/privProj/models/privMod"),
            (err) => {
                assert.equal(err.isAuthError, true);
                assert.match(err.message, /privado/i);
                assert.match(err.message, /embedToken/i);
                return true;
            }
        );

        // Caso B: HTTP 200 con error GraphQL "You are not logged in" + loadSpeckleModel sin caché ni GLB local
        globalThis.fetch = async (input) => {
            const url = String(input);
            if (url.endsWith("/graphql")) {
                return new Response(
                    JSON.stringify({
                        errors: [{ message: "You are not logged in to this server" }]
                    }),
                    { status: 200, headers: { "Content-Type": "application/json" } }
                );
            }
            return new Response("Not Found", { status: 404 });
        };

        await assert.rejects(
            () => loadSpeckleModel("https://app.speckle.systems/projects/privProj/models/privMod"),
            (err) => {
                assert.equal(err.isAuthError, true);
                assert.match(err.message, /privado/i);
                assert.match(err.message, /embedToken/i);
                assert.ok(!err.message.includes("Falló carga en vivo"), "No debe envolver el error de autenticación");
                return true;
            }
        );
    } finally {
        globalThis.fetch = prevFetch;
        globalThis.indexedDB = prevIndexedDb;
    }
}

// 11. Prioridad del GLB empaquetado optimizado sobre caché IndexedDB de misma versión
{
    const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
    if (typeof globalThis.FileReader === "undefined") {
        globalThis.FileReader = class NodeFileReader {
            readAsArrayBuffer(blob) {
                blob.arrayBuffer().then((buf) => {
                    this.result = buf;
                    this.onloadend?.({ target: this });
                    this.onload?.({ target: this });
                });
            }
        };
    }

    const tempMesh = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: 0x112233 })
    );
    const exporter = new GLTFExporter();
    const glbArrayBuf = await exporter.parseAsync(tempMesh, { binary: true });
    disposeSpeckleModel(tempMesh);

    const storeMap = new Map([
        [
            "projX:testBundled",
            {
                key: "projX:testBundled",
                name: "Cache Crudo",
                versionId: "v100",
                updatedAt: "2026-12-05T10:00:00.000Z",
                groups: {
                    merged: [
                        {
                            material: { colorHex: 0xff0000, opacity: 1, metalness: 0, roughness: 0.8, emissiveHex: 0 },
                            positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
                            normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
                            indices: new Uint32Array([0, 1, 2])
                        }
                    ],
                    instanced: []
                }
            }
        ]
    ]);

    const prevFetch = globalThis.fetch;
    const prevIndexedDb = globalThis.indexedDB;

    globalThis.indexedDB = {
        open() {
            const req = {
                result: {
                    objectStoreNames: { contains: () => true },
                    transaction() {
                        return {
                            objectStore() {
                                return {
                                    get(key) {
                                        const getReq = { result: storeMap.get(key) ?? null };
                                        queueMicrotask(() => getReq.onsuccess?.());
                                        return getReq;
                                    }
                                };
                            }
                        };
                    },
                    close() {}
                }
            };
            queueMicrotask(() => req.onsuccess?.());
            return req;
        }
    };

    globalThis.fetch = async (input) => {
        const u = String(input);
        if (u.includes("models/speckle/testBundled.json")) {
            return new Response(
                JSON.stringify({
                    modelId: "testBundled",
                    versionId: "v100",
                    updatedAt: "2026-12-05T10:00:00.000Z",
                    name: "Bundled Optimizado"
                }),
                { status: 200, headers: { "Content-Type": "application/json" } }
            );
        }
        if (u.includes("models/speckle/testBundled.glb")) {
            return new Response(glbArrayBuf, {
                status: 200,
                headers: { "Content-Type": "model/gltf-binary" }
            });
        }
        return new Response("Not Found", { status: 404 });
    };

    try {
        // Misma versión -> debe priorizar el GLB empaquetado optimizado sobre IndexedDB
        const resSame = await loadSpeckleLocalCopy("https://app.speckle.systems/projects/projX/models/testBundled");
        assert.equal(resSame.source, "bundled");
        assert.equal(resSame.versionId, "v100");
        disposeSpeckleModel(resSame.object3d);

        // Versión más nueva en IndexedDB -> debe usar IndexedDB
        storeMap.set("projX:testBundled", {
            ...storeMap.get("projX:testBundled"),
            versionId: "v200",
            updatedAt: "2026-12-06T00:00:00.000Z"
        });
        const resNewer = await loadSpeckleLocalCopy("https://app.speckle.systems/projects/projX/models/testBundled");
        assert.equal(resNewer.source, "cache");
        assert.equal(resNewer.versionId, "v200");
        disposeSpeckleModel(resNewer.object3d);
    } finally {
        globalThis.fetch = prevFetch;
        globalThis.indexedDB = prevIndexedDb;
    }
}

console.log("Todas las pruebas de speckle-loader pasaron correctamente.");
