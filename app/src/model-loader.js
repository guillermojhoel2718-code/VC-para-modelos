import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

export const COMPLEX_MODEL_PATH = "/models/complejo/centro_san_luis_complejo_v1.fbx";
export const EDUCATION_MODEL_PATH = "/models/educacion/educacion_detalle_v1.fbx";
export const COMPLEX_GLB_PATH = "/models/complejo/centro_san_luis_complejo_v1.glb";
export const EDUCATION_GLB_PATH = "/models/educacion/educacion_detalle_v1.glb";

// Constantes de calibración geométrica para los modelos (Z-UP Revit -> Y-UP Three.js)
export const MODEL_CONFIGS = {
    complejo: {
        glbPath: COMPLEX_GLB_PATH,
        fbxPath: COMPLEX_MODEL_PATH,
        path: COMPLEX_MODEL_PATH, // compatibilidad
        targetSize: 18,
        scaleMultiplier: 1.0,
        positionOffset: { x: 0, y: 0, z: 0 },
        rotationOffset: { x: 0, y: 0, z: 0 },
        centerOnGround: true
    },
    educacion: {
        glbPath: EDUCATION_GLB_PATH,
        fbxPath: EDUCATION_MODEL_PATH,
        path: EDUCATION_MODEL_PATH, // compatibilidad
        targetSize: 14,
        scaleMultiplier: 1.0,
        positionOffset: { x: 0, y: 0, z: 0 },
        rotationOffset: { x: 0, y: 0, z: 0 },
        centerOnGround: true
    }
};

const fbxLoader = new FBXLoader();
const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);

/**
 * Optimiza la jerarquía de la escena:
 * - Desactiva sombras innecesarias (castShadow/receiveShadow = false)
 * - Congela matrices de objetos estáticos (matrixAutoUpdate = false)
 * - Reutiliza instancias idénticas de materiales para reducir draw-calls
 */
function optimizeHierarchy(rootObject) {
    const materialMap = new Map();

    rootObject.traverse((child) => {
        child.castShadow = false;
        child.receiveShadow = false;

        if (child.isMesh) {
            // Congelar matrices para mallas estáticas
            child.matrixAutoUpdate = false;
            child.updateMatrix();

            // Reutilización de materiales idénticos
            if (child.material) {
                if (Array.isArray(child.material)) {
                    child.material = child.material.map((mat) => {
                        const key = mat.uuid || `${mat.type}_${mat.color?.getHex()}`;
                        if (materialMap.has(key)) return materialMap.get(key);
                        materialMap.set(key, mat);
                        return mat;
                    });
                } else {
                    const mat = child.material;
                    const key = mat.uuid || `${mat.type}_${mat.color?.getHex()}`;
                    if (materialMap.has(key)) {
                        child.material = materialMap.get(key);
                    } else {
                        materialMap.set(key, mat);
                    }
                }
            }
        }
    });
}

/**
 * Normaliza escala, centra horizontalmente y asienta el modelo sobre el suelo (Y=0)
 */
function normalizeModelTransform(sourceObject, config) {
    const rootGroup = new THREE.Group();
    rootGroup.name = "loadedModelRoot";
    rootGroup.add(sourceObject);

    // Aplicar optimizaciones antes de calcular envolventes finales
    optimizeHierarchy(sourceObject);

    rootGroup.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(rootGroup);
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);

    const maxDimension = Math.max(rawSize.x, rawSize.y, rawSize.z);
    const baseScale = maxDimension > 0 && config.targetSize > 0
        ? config.targetSize / maxDimension
        : 1;
    const finalScale = baseScale * (config.scaleMultiplier ?? 1);

    sourceObject.scale.multiplyScalar(finalScale);
    rootGroup.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(sourceObject);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);

    const posOffset = config.positionOffset ?? { x: 0, y: 0, z: 0 };
    sourceObject.position.x -= scaledCenter.x - posOffset.x;
    sourceObject.position.z -= scaledCenter.z - posOffset.z;

    if (config.centerOnGround) {
        sourceObject.position.y -= scaledBox.min.y - posOffset.y;
    } else {
        sourceObject.position.y -= scaledCenter.y - posOffset.y;
    }

    const rotOffset = config.rotationOffset ?? { x: 0, y: 0, z: 0 };
    rootGroup.rotation.set(rotOffset.x, rotOffset.y, rotOffset.z);
    rootGroup.updateMatrixWorld(true);

    const finalBox = new THREE.Box3().setFromObject(rootGroup);
    const finalSize = new THREE.Vector3();
    const finalCenter = new THREE.Vector3();
    finalBox.getSize(finalSize);
    finalBox.getCenter(finalCenter);

    return {
        model: rootGroup,
        rawModel: sourceObject,
        bounds: {
            box: finalBox,
            size: finalSize,
            center: finalCenter,
            scale: finalScale
        }
    };
}

function loadGltfPromise(url, onProgress) {
    return new Promise((resolve, reject) => {
        gltfLoader.load(
            url,
            (gltf) => resolve(gltf),
            onProgress,
            (error) => reject(error)
        );
    });
}

function loadFbxPromise(url, onProgress) {
    return new Promise((resolve, reject) => {
        fbxLoader.load(
            url,
            (fbxGroup) => resolve(fbxGroup),
            onProgress,
            (error) => reject(error)
        );
    });
}

/**
 * Carga un modelo por su identificador ('complejo' o 'educacion').
 * Intenta primero el archivo .glb optimizado con Meshopt; si no está disponible,
 * recurre al archivo .fbx como respaldo seguro.
 */
export async function loadModel(key, { onProgress, configOverride } = {}) {
    const baseConfig = MODEL_CONFIGS[key];
    if (!baseConfig) {
        throw new Error(`[model-loader] Clave de modelo desconocida: "${key}". Disponibles: ${Object.keys(MODEL_CONFIGS).join(", ")}`);
    }

    const config = {
        ...baseConfig,
        ...configOverride,
        positionOffset: {
            ...baseConfig.positionOffset,
            ...(configOverride?.positionOffset ?? {})
        },
        rotationOffset: {
            ...baseConfig.rotationOffset,
            ...(configOverride?.rotationOffset ?? {})
        }
    };

    // 1. Intentar carga con GLTF/GLB + Meshopt
    const glbUrl = config.glbPath;
    if (glbUrl) {
        try {
            const gltf = await loadGltfPromise(glbUrl, onProgress);
            const result = normalizeModelTransform(gltf.scene, config);
            result.model.userData.modelKey = key;
            result.model.userData.format = "glb";
            return result;
        } catch (glbError) {
            console.warn(
                `[model-loader] No se pudo cargar el GLB (${glbUrl}). Usando FBX de respaldo...`,
                glbError
            );
        }
    }

    // 2. Respaldo: carga con FBXLoader
    const fbxUrl = config.fbxPath || config.path;
    const fbxGroup = await loadFbxPromise(fbxUrl, onProgress);
    const result = normalizeModelTransform(fbxGroup, config);
    result.model.userData.modelKey = key;
    result.model.userData.format = "fbx";
    return result;
}

/**
 * Compatibilidad con la API previa de FBX directo
 */
export async function loadFbxModel(modelKey, options = {}) {
    return loadModel(modelKey, options);
}

/**
 * Compatibilidad para cargar el complejo por defecto
 */
export async function loadComplexModel(options = {}) {
    return loadModel("complejo", options);
}

/**
 * Libera de forma recursiva geometrías, materiales y texturas
 */
export function disposeModel(object3d) {
    if (!object3d) return;

    object3d.traverse((child) => {
        if (child.geometry) {
            child.geometry.dispose();
        }
        if (child.material) {
            const materials = Array.isArray(child.material)
                ? child.material
                : [child.material];
            for (const material of materials) {
                if (!material) continue;
                for (const value of Object.values(material)) {
                    if (value && value.isTexture) {
                        value.dispose();
                    }
                }
                material.dispose();
            }
        }
    });
}
