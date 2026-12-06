import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { normalizeSensitivityConfig, SENSITIVITY_DEFAULTS } from "./sensitivity.js";

export const CAMERA_DEFAULTS = {
    IDLE_RECENTER_MS: 2000,
    FOV: 50,
    NEAR: 0.1,
    FAR: 5000,
    INITIAL_POSITION: new THREE.Vector3(24, 18, 28),
    INITIAL_TARGET: new THREE.Vector3(0, 0, 0),
    DAMPING_FACTOR: 0.06,
    ROTATE_SPEED: 0.75,
    ZOOM_SPEED: 1.1,
    PAN_SPEED: 0.85,
    MIN_DISTANCE: 2,
    MAX_DISTANCE: 400,
    ZOOM_MIN_RADIUS_FACTOR: 0.002,
    ZOOM_MIN_ABSOLUTE: 0.05,
    ZOOM_MAX_RADIUS_FACTOR: 4.5,
    PAN_BOUNDS_SCALE: 3.0,
    // Limitar inclinación para evitar que la cámara cruce por debajo del terreno
    MIN_POLAR_ANGLE: 0.08,
    MAX_POLAR_ANGLE: Math.PI * 0.48
};

export function createCamera(aspect = 1) {
    const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
    const camera = new THREE.PerspectiveCamera(
        CAMERA_DEFAULTS.FOV,
        safeAspect,
        CAMERA_DEFAULTS.NEAR,
        CAMERA_DEFAULTS.FAR
    );

    camera.position.copy(CAMERA_DEFAULTS.INITIAL_POSITION);
    camera.lookAt(CAMERA_DEFAULTS.INITIAL_TARGET);

    return camera;
}

export function createCameraControls(camera, domElement) {
    if (!camera || !domElement) {
        throw new Error("Se requieren camera y domElement para inicializar OrbitControls.");
    }

    const controls = new OrbitControls(camera, domElement);
    controls.enableDamping = true;
    controls.dampingFactor = CAMERA_DEFAULTS.DAMPING_FACTOR;
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.screenSpacePanning = false;

    controls.rotateSpeed = CAMERA_DEFAULTS.ROTATE_SPEED;
    controls.zoomSpeed = CAMERA_DEFAULTS.ZOOM_SPEED;
    controls.panSpeed = CAMERA_DEFAULTS.PAN_SPEED;

    controls.minDistance = CAMERA_DEFAULTS.MIN_DISTANCE;
    controls.maxDistance = CAMERA_DEFAULTS.MAX_DISTANCE;
    controls.minPolarAngle = CAMERA_DEFAULTS.MIN_POLAR_ANGLE;
    controls.maxPolarAngle = CAMERA_DEFAULTS.MAX_POLAR_ANGLE;

    controls.target.copy(CAMERA_DEFAULTS.INITIAL_TARGET);
    controls.update();

    let homePosition = CAMERA_DEFAULTS.INITIAL_POSITION.clone();
    let homeTarget = CAMERA_DEFAULTS.INITIAL_TARGET.clone();
    let activeTransition = null;
    let interactionSerial = 0;
    let panBounds = null;
    let modelRadius = 1;
    let wheelDollyPending = false;
    let wheelDollyFrames = 0;
    let sensitivity = { ...SENSITIVITY_DEFAULTS };

    const clampedTargetScratch = new THREE.Vector3();
    const panDeltaScratch = new THREE.Vector3();
    const dollyDirectionScratch = new THREE.Vector3();

    function applySensitivity(next) {
        sensitivity = normalizeSensitivityConfig(next, sensitivity);
        controls.rotateSpeed = CAMERA_DEFAULTS.ROTATE_SPEED * sensitivity.rotation;
        controls.panSpeed = CAMERA_DEFAULTS.PAN_SPEED * sensitivity.pan;
        controls.zoomSpeed = CAMERA_DEFAULTS.ZOOM_SPEED * sensitivity.zoom;
        return { ...sensitivity };
    }

    function getSensitivity() {
        return { ...sensitivity };
    }

    applySensitivity(sensitivity);

    const handleControlStart = () => {
        // Cancelar transición automática si el usuario toma control con el mouse
        activeTransition = null;
        interactionSerial++;
    };

    const handleWheel = () => { wheelDollyPending = true; wheelDollyFrames = 10; };
    domElement.addEventListener("wheel", handleWheel, { passive: true });

    controls.addEventListener("start", handleControlStart);

    function startTransition(endPos, endTarget) {
        activeTransition = {
            endPos: endPos.clone(),
            endTarget: endTarget.clone(),
            alpha: 0,
            duration: 1,
            startPos: camera.position.clone(),
            startTarget: controls.target.clone()
        };
    }

    function recenter({ duration = 1 } = {}) {
        if (!panBounds) return false;
        const direction = camera.position.clone().sub(controls.target).normalize();
        if (direction.lengthSq() < 1e-8) direction.set(0.7, 0.45, 0.7).normalize();
        const fovRad = THREE.MathUtils.degToRad(camera.fov);
        const fitDistance = (panBounds.radius / Math.sin(fovRad / 2)) * 1.25;
        const center = panBounds.center.clone();
        const pos = center.clone().addScaledVector(direction, fitDistance);
        activeTransition = { endPos: pos, endTarget: center, alpha: 0, duration: Math.max(0.01, duration), startPos: camera.position.clone(), startTarget: controls.target.clone(), isIdleRecenter: true };
        return true;
    }

    function cancelIdleRecenter() {
        if (activeTransition?.isIdleRecenter) {
            activeTransition = null;
            return true;
        }
        return false;
    }

    function getInteractionSerial() { return interactionSerial; }
    function isTransitioning() { return Boolean(activeTransition); }

    /**
     * Recalcula límites de zoom (minDistance / maxDistance) y caja de desplazamiento
     * (1.5× tamaño del modelo) según las dimensiones reales del objeto 3D.
     */
    function updateBoundsFromObject(object) {
        if (!object) return null;

        object.updateMatrixWorld?.(true);
        const box = new THREE.Box3().setFromObject(object);
        if (box.isEmpty()) return null;

        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        const radius = Math.max(sphere.radius, 0.5);

        modelRadius = radius;
        controls.minDistance = Math.max(CAMERA_DEFAULTS.ZOOM_MIN_ABSOLUTE, radius * CAMERA_DEFAULTS.ZOOM_MIN_RADIUS_FACTOR);
        controls.maxDistance = Math.max(
            controls.minDistance * 4,
            radius * CAMERA_DEFAULTS.ZOOM_MAX_RADIUS_FACTOR
        );

        camera.near = Math.max(0.01, Math.min(radius * 0.01, controls.minDistance * 0.5));
        camera.far = Math.max(100, radius * 20);
        camera.updateProjectionMatrix();

        const panScale = CAMERA_DEFAULTS.PAN_BOUNDS_SCALE;
        const halfX = Math.max(size.x * panScale * 0.5, radius * 1.5);
        const halfY = Math.max(size.y * panScale * 0.5, radius * 1.25);
        const halfZ = Math.max(size.z * panScale * 0.5, radius * 1.5);

        panBounds = {
            min: new THREE.Vector3(
                center.x - halfX,
                Math.min(box.min.y, center.y - halfY * 0.5),
                center.z - halfZ
            ),
            max: new THREE.Vector3(
                center.x + halfX,
                center.y + halfY,
                center.z + halfZ
            ),
            radius,
            center: center.clone(),
            size: size.clone()
        };

        return panBounds;
    }

    function clampPanTarget() {
        if (!panBounds || activeTransition) return;
        clampedTargetScratch.copy(controls.target).clamp(panBounds.min, panBounds.max);
        panDeltaScratch.subVectors(clampedTargetScratch, controls.target);
        if (panDeltaScratch.lengthSq() > 1e-8) {
            controls.target.copy(clampedTargetScratch);
            camera.position.add(panDeltaScratch);
        }
    }

    function update(dt = 0.016) {
        if (activeTransition) {
            activeTransition.alpha = Math.min(activeTransition.alpha + dt / activeTransition.duration, 1);
            const ease = 1 - Math.pow(1 - activeTransition.alpha, 3);

            camera.position.lerpVectors(activeTransition.startPos, activeTransition.endPos, ease);
            controls.target.lerpVectors(activeTransition.startTarget, activeTransition.endTarget, ease);

            const posDone = camera.position.distanceTo(activeTransition.endPos) < 0.05;
            const targetDone = controls.target.distanceTo(activeTransition.endTarget) < 0.05;

            if (activeTransition.alpha >= 1 || (posDone && targetDone)) {
                camera.position.copy(activeTransition.endPos);
                controls.target.copy(activeTransition.endTarget);
                activeTransition = null;
            }
        }

        const before = camera.position.distanceTo(controls.target);
        controls.update();
        const after = camera.position.distanceTo(controls.target);
        const zoomedInToLimit = wheelDollyFrames > 0 && after <= controls.minDistance * 1.02 && before <= controls.minDistance * 1.5;
        if (zoomedInToLimit) {
            camera.getWorldDirection(dollyDirectionScratch);
            const step = Math.min(modelRadius * 0.025, Math.max(0.02, modelRadius * 0.025)) * sensitivity.zoom;
            camera.position.addScaledVector(dollyDirectionScratch, step);
            controls.target.addScaledVector(dollyDirectionScratch, step);
        }
        if (wheelDollyFrames > 0) wheelDollyFrames--;
        if (!wheelDollyFrames) wheelDollyPending = false;
        const distance = camera.position.distanceTo(controls.target);
        const nextNear = THREE.MathUtils.clamp(distance * 0.01, 0.01, Math.max(0.02, modelRadius * 0.01));
        const nextFar = Math.max(CAMERA_DEFAULTS.FAR, modelRadius * 20);
        if (Math.abs(nextNear - camera.near) > 1e-4 || Math.abs(nextFar - camera.far) > 1e-3) {
            camera.near = nextNear;
            camera.far = nextFar;
            camera.updateProjectionMatrix();
        }
        clampPanTarget();
    }

    function fitToObject(object, { animate = true } = {}) {
        const computed = updateBoundsFromObject(object);
        if (!computed) return;

        const { center, radius } = computed;
        const fovRad = THREE.MathUtils.degToRad(camera.fov);
        const fitDistance = (radius / Math.sin(fovRad / 2)) * 1.25;

        const viewDirection = new THREE.Vector3(0.7, 0.45, 0.7).normalize();
        const nextPosition = center.clone().addScaledVector(viewDirection, fitDistance);

        homePosition = nextPosition.clone();
        homeTarget = center.clone();

        if (animate) {
            startTransition(nextPosition, center);
        } else {
            activeTransition = null;
            camera.position.copy(nextPosition);
            controls.target.copy(center);
            controls.update();
        }
    }

    function reset({ animate = true } = {}) {
        if (animate) {
            startTransition(homePosition, homeTarget);
        } else {
            activeTransition = null;
            camera.position.copy(homePosition);
            controls.target.copy(homeTarget);
            controls.update();
        }
    }

    function resize(width, height) {
        if (!width || !height) return;
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
    }

    function setInteractionEnabled(enabled) {
        controls.enabled = Boolean(enabled);
    }

    function getBounds() {
        if (!panBounds) return null;
        return {
            minDistance: controls.minDistance,
            maxDistance: controls.maxDistance,
            minPan: panBounds.min.clone(),
            maxPan: panBounds.max.clone(),
            radius: panBounds.radius
        };
    }

    function dispose() {
        controls.removeEventListener("start", handleControlStart);
        domElement.removeEventListener("wheel", handleWheel);
        controls.dispose();
    }

    return {
        controls,
        update,
        fitToObject,
        updateBoundsFromObject,
        getBounds,
        reset,
        recenter,
        cancelIdleRecenter,
        getInteractionSerial,
        isTransitioning,
        resize,
        setInteractionEnabled,
        setSensitivity: applySensitivity,
        getSensitivity,
        dispose
    };
}
