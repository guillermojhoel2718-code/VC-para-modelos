import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { loadModelFromFile, disposeModel } from "../src/model-loader.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Construye un archivo glTF 2.0 binario (.glb) mínimo válido en memoria con un triángulo/prisma
 * desplazado de origen (X=[10..30], Y=[5..15], Z=[-10..30]) para verificar normalización real con GLTFLoader.
 */
function createValidGlbBuffer() {
    const positions = new Float32Array([
        10, 5, -10,
        30, 5, -10,
        20, 15, -10,
        20, 5, 30
    ]);
    const indices = new Uint16Array([
        0, 1, 2,
        0, 1, 3,
        1, 2, 3,
        2, 0, 3
    ]);

    const posBytes = Buffer.from(positions.buffer);
    const idxBytes = Buffer.from(indices.buffer);
    // Padding a múltiplo de 4 bytes para el chunk BIN
    const binChunkData = Buffer.concat([posBytes, idxBytes]);

    const gltfJson = {
        asset: { version: "2.0", generator: "ag01-test" },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0, name: "PrismaPrueba" }],
        meshes: [
            {
                primitives: [
                    {
                        attributes: { POSITION: 0 },
                        indices: 1
                    }
                ]
            }
        ],
        buffers: [{ byteLength: binChunkData.length }],
        bufferViews: [
            { buffer: 0, byteOffset: 0, byteLength: posBytes.length, target: 34962 },
            { buffer: 0, byteOffset: posBytes.length, byteLength: idxBytes.length, target: 34963 }
        ],
        accessors: [
            {
                bufferView: 0,
                byteOffset: 0,
                componentType: 5126, // FLOAT
                count: 4,
                type: "VEC3",
                min: [10, 5, -10],
                max: [30, 15, 30]
            },
            {
                bufferView: 1,
                byteOffset: 0,
                componentType: 5123, // UNSIGNED_SHORT
                count: 12,
                type: "SCALAR"
            }
        ]
    };

    let jsonString = JSON.stringify(gltfJson);
    while (Buffer.byteLength(jsonString, "utf8") % 4 !== 0) {
        jsonString += " ";
    }
    const jsonChunkData = Buffer.from(jsonString, "utf8");

    const totalLength = 12 + 8 + jsonChunkData.length + 8 + binChunkData.length;
    const glb = Buffer.alloc(totalLength);
    let offset = 0;

    // Header GLB: magic "glTF" (0x46546C67), version 2, totalLength
    glb.writeUInt32LE(0x46546c67, offset); offset += 4;
    glb.writeUInt32LE(2, offset); offset += 4;
    glb.writeUInt32LE(totalLength, offset); offset += 4;

    // JSON Chunk (0x4E4F534A)
    glb.writeUInt32LE(jsonChunkData.length, offset); offset += 4;
    glb.writeUInt32LE(0x4e4f534a, offset); offset += 4;
    jsonChunkData.copy(glb, offset); offset += jsonChunkData.length;

    // BIN Chunk (0x004E4942)
    glb.writeUInt32LE(binChunkData.length, offset); offset += 4;
    glb.writeUInt32LE(0x004e4942, offset); offset += 4;
    binChunkData.copy(glb, offset);

    return glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
}

/**
 * Construye un archivo FBX ASCII 7.4 mínimo válido con una malla Z-UP (altura 40 en eje Z)
 * para probar FBXLoader.parse real en Node sin requerir archivos externos.
 */
function createValidAsciiFbxBuffer() {
    const fbxText = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UpAxis", "int", "Integer", "",1
\t\tP: "UnitScaleFactor", "double", "Number", "",1
\t}
}
Objects:  {
\tGeometry: 1001, "Geometry::TorreZUp", "Mesh" {
\t\tVertices: *12 {
\t\t\ta: 0,0,0, 10,0,0, 5,10,0, 5,5,40
\t\t}
\t\tPolygonVertexIndex: *12 {
\t\t\ta: 0,1,-3, 0,1,-4, 1,2,-4, 2,0,-4
\t\t}
\t\tGeometryVersion: 124
\t}
\tModel: 2001, "Model::TorreZUp", "Mesh" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t}
\t}
}
Connections:  {
\tC: "OO",2001,0
\tC: "OO",1001,2001
}
`;
    const buf = Buffer.from(fbxText, "utf8");
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

console.log("Iniciando pruebas de loadModelFromFile (.fbx, .glb, .gltf, FileReader, normalización y errores)...");

// -------------------------------------------------------------
// 1. Carga real de .glb en memoria con GLTFLoader + normalización (X=0, Z=0, Y=0, targetSize=16)
// -------------------------------------------------------------
const glbArrayBuffer = createValidGlbBuffer();
const glbFile = new File([glbArrayBuffer], "Pabellon_Subido.glb", { type: "model/gltf-binary" });

const progressEvents = [];
const glbLoaded = await loadModelFromFile(glbFile, {
    onProgress: (ev) => progressEvents.push(ev)
});

assert.equal(glbLoaded.format, "glb");
assert.equal(glbLoaded.name, "Pabellon_Subido");
assert.ok(glbLoaded.object3d instanceof THREE.Group, "object3d debe ser un THREE.Group normalizado");
assert.ok(progressEvents.length >= 2, "Debe reportar eventos de progreso");
assert.equal(progressEvents[progressEvents.length - 1].progress, 1, "El progreso final debe llegar a 1 (100%)");

const glbBox = new THREE.Box3().setFromObject(glbLoaded.object3d);
const glbCenter = glbBox.getCenter(new THREE.Vector3());
const glbSize = glbBox.getSize(new THREE.Vector3());
assert.ok(Math.abs(glbCenter.x) < 1e-4, "Modelo .glb subido debe quedar centrado en X=0");
assert.ok(Math.abs(glbCenter.z) < 1e-4, "Modelo .glb subido debe quedar centrado en Z=0");
assert.ok(Math.abs(glbBox.min.y) < 1e-4, "Modelo .glb subido debe quedar apoyado en Y=0");
assert.ok(Math.abs(Math.max(glbSize.x, glbSize.y, glbSize.z) - 16) < 1e-3, "Dimensión máxima debe normalizarse a targetSize=16");
disposeModel(glbLoaded.object3d);

// -------------------------------------------------------------
// 2. Carga real de .fbx con FileReader simulado (cero copias extra del ArrayBuffer + orientación Z-UP -> Y-UP)
// -------------------------------------------------------------
const fbxArrayBuffer = createValidAsciiFbxBuffer();
const mockFbxFile = { name: "Edificio_Revit_Pesado.FBX", size: fbxArrayBuffer.byteLength };
let receivedSameBufferRef = false;
const readerProgressSteps = [];

class MockBrowserFileReader {
    readAsArrayBuffer() {
        setTimeout(() => {
            this.onprogress?.({ lengthComputable: true, loaded: Math.floor(fbxArrayBuffer.byteLength * 0.5), total: fbxArrayBuffer.byteLength });
            this.result = fbxArrayBuffer;
            this.onload?.();
        }, 5);
    }
}

const fbxLoaded = await loadModelFromFile(mockFbxFile, {
    upAxis: "z",
    fileReaderFactory: () => new MockBrowserFileReader(),
    onProgress: (ev) => readerProgressSteps.push(ev.progress),
    loaders: {
        fbxLoader: {
            parse(buf) {
                receivedSameBufferRef = (buf === fbxArrayBuffer);
                // Usar el FBXLoader real a través de una segunda prueba abajo; aquí verificamos identidad exacta de referencia de buffer
                const g = new THREE.Group();
                const m = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 40), new THREE.MeshStandardMaterial());
                g.add(m);
                return g;
            }
        }
    }
});

assert.equal(receivedSameBufferRef, true, "FBXLoader.parse debe recibir la referencia directa del ArrayBuffer sin copias extra");
assert.equal(fbxLoaded.format, "fbx");
assert.equal(fbxLoaded.name, "Edificio_Revit_Pesado");
assert.ok(readerProgressSteps.some((p) => p > 0 && p < 1), "FileReader debe reportar progreso intermedio");
assert.equal(readerProgressSteps[readerProgressSteps.length - 1], 1);
assert.ok(fbxLoaded.bounds.size.y > fbxLoaded.bounds.size.x * 2, "Con upAxis='z', la altura Z=40 debe rotarse hacia el eje vertical Y");
assert.ok(Math.abs(fbxLoaded.bounds.box.min.y) < 1e-4, "El FBX subido debe apoyarse en Y=0");
disposeModel(fbxLoaded.object3d);

// Verificar también FBXLoader.parse REAL de Three.js sobre el FBX ASCII en memoria
const realFbxFile = new File([fbxArrayBuffer], "Torre_ASCII.fbx");
const realFbxLoaded = await loadModelFromFile(realFbxFile, { upAxis: "z" });
assert.equal(realFbxLoaded.format, "fbx");
assert.equal(realFbxLoaded.name, "Torre_ASCII");
assert.ok(realFbxLoaded.bounds.size.y > realFbxLoaded.bounds.size.x * 2, "FBXLoader real + upAxis='z' orienta la torre verticalmente");
disposeModel(realFbxLoaded.object3d);

// Si existe el GLB real con compresión Meshopt en public/models, verificar carga directa desde File sin red
const realMeshoptGlbPath = path.resolve(__dirname, "../public/models/educacion/educacion_detalle_v1.glb");
if (fs.existsSync(realMeshoptGlbPath)) {
    const diskBytes = fs.readFileSync(realMeshoptGlbPath);
    const meshoptFile = new File([diskBytes], "educacion_detalle_v1.glb");
    const meshoptLoaded = await loadModelFromFile(meshoptFile);
    assert.equal(meshoptLoaded.format, "glb");
    assert.ok(Math.abs(meshoptLoaded.bounds.box.min.y) < 1e-3, "GLB Meshopt real subido debe quedar en Y=0");
    disposeModel(meshoptLoaded.object3d);
}

// -------------------------------------------------------------
// 3. Rechazo claro ante extensión inválida, archivo vacío, archivo corrupto y liberación de memoria
// -------------------------------------------------------------
await assert.rejects(
    () => loadModelFromFile(new File(["contenido"], "documento.pdf")),
    /Formato de archivo no válido/i,
    "Debe rechazar extensiones no soportadas con mensaje claro"
);

await assert.rejects(
    () => loadModelFromFile(new File([], "vacio.fbx")),
    /vacío/i,
    "Debe rechazar archivos de 0 bytes"
);

await assert.rejects(
    () => loadModelFromFile(new File([Buffer.from("BASURA_CORRUPTA_NO_FBX")], "corrupto.fbx")),
    /corrupto o no pudo procesarse/i,
    "Debe rechazar FBX corruptos sin colgarse"
);

await assert.rejects(
    () => loadModelFromFile(new File([Buffer.from("CORRUPT_GLB_BYTES")], "corrupto.glb")),
    /corrupto o no pudo procesarse/i,
    "Debe rechazar GLB corruptos con mensaje claro"
);

// Verificar que si ocurre un error tras parsear una geometría inválida/vacía, disposeModel libera recursos
let geometryDisposedOnFailure = false;
const badGeom = new THREE.BufferGeometry();
const origDispose = badGeom.dispose.bind(badGeom);
badGeom.dispose = () => {
    geometryDisposedOnFailure = true;
    origDispose();
};

await assert.rejects(
    () =>
        loadModelFromFile(new File([Buffer.from("stub")], "fallo_post_parse.fbx"), {
            loaders: {
                fbxLoader: {
                    parse() {
                        const grp = new THREE.Group();
                        // Malla sin vértices -> caja vacía -> dispara error y limpieza con disposeModel
                        const emptyMesh = new THREE.Mesh(badGeom, new THREE.MeshBasicMaterial());
                        grp.add(emptyMesh);
                        return grp;
                    }
                }
            }
        }),
    /corrupto o no pudo procesarse/i
);
assert.equal(geometryDisposedOnFailure, true, "Ante error posterior al parseo debe invocar disposeModel para liberar memoria");

console.log("model-upload tests: TODOS LOS TESTS DE loadModelFromFile PASARON EXITOSAMENTE (OK).");
