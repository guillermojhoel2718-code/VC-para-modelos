import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
    createHandController,
    isLikelyVirtualCamera,
    listVideoDevices,
    sortVideoDevicesForAuto
} from "../src/hand-controls.js";

const originalDocument = globalThis.document;
const originalVision = (await import("@mediapipe/tasks-vision")).HandLandmarker.createFromOptions;
const originalResolver = (await import("@mediapipe/tasks-vision")).FilesetResolver.forVisionTasks;
const visionModule = await import("@mediapipe/tasks-vision");
visionModule.HandLandmarker.createFromOptions = async () => ({ close() {}, detectForVideo() { return { landmarks: [], handednesses: [] }; } });
visionModule.FilesetResolver.forVisionTasks = async () => ({});

const originalNavigator = globalThis.navigator;
function setNavigator(value) {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value });
}
afterEach(() => {
    if (originalNavigator === undefined) delete globalThis.navigator;
    else setNavigator(originalNavigator);
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
});

test("detecta cámaras virtuales y no marca cámaras físicas comunes", () => {
    for (const label of ["Phone Link", "Enlace Móvil", "Enlace movil", "Windows Virtual Camera", "OBS Virtual Camera", "DroidCam"])
        assert.equal(isLikelyVirtualCamera(label), true, label);
    for (const label of ["Logitech C920", "Integrated Camera", "USB HD Webcam"])
        assert.equal(isLikelyVirtualCamera(label), false, label);
});

test("ordena cámaras físicas antes que virtuales sin mutar la lista", () => {
    const devices = [{ label: "Phone Link" }, { label: "Logitech" }, { label: "OBS Virtual Camera" }];
    assert.deepEqual(sortVideoDevicesForAuto(devices).map((d) => d.label), ["Logitech", "Phone Link", "OBS Virtual Camera"]);
    assert.equal(devices[0].label, "Phone Link");
});

function makeTrack(deviceId) {
    return { stopped: false, stop() { this.stopped = true; }, getSettings() { return { deviceId }; } };
}
function makeStream(deviceId) {
    const track = makeTrack(deviceId);
    return { track, active: true, getTracks: () => [track], getVideoTracks: () => [track] };
}
function makeController(mediaDevices) {
    setNavigator({ mediaDevices });
    globalThis.document = {
        createElement() { return { getContext() { return {}; }, width: 0, height: 0 }; }
    };
    const video = {
        readyState: 2, paused: false, dataset: {}, setAttribute() {},
        async play() { this.paused = false; },
        parentElement: null
    };
    return { video, controller: createHandController({ video, camera: null, controls: null }) };
}

test("automático prioriza webcam física cuando Phone Link aparece primero", async () => {
    const calls = [];
    const devices = [
        { kind: "videoinput", deviceId: "phone", label: "Phone Link" },
        { kind: "videoinput", deviceId: "usb-cam", label: "USB HD Webcam" }
    ];
    const physicalStream = makeStream("usb-cam");
    const mediaDevices = {
        async enumerateDevices() { return devices; },
        async getUserMedia(constraints) {
            calls.push(constraints);
            if (constraints.video?.deviceId?.exact === "usb-cam") return physicalStream;
            throw Object.assign(new Error("Could not start video source"), { name: "NotReadableError" });
        },
        addEventListener() {}, removeEventListener() {}
    };
    const { controller } = makeController(mediaDevices);
    await controller.start();
    assert.equal(calls[0].video.deviceId.exact, "usb-cam");
    assert.equal(controller.getActiveDeviceId(), "usb-cam");
    controller.dispose();
});

test("setDeviceId cambia en vivo con constraint exact y detiene pista anterior", async () => {
    const calls = [];
    const first = makeStream("usb-cam-1");
    const second = makeStream("usb-cam-2");
    let count = 0;
    const mediaDevices = {
        async enumerateDevices() { return [
            { kind: "videoinput", deviceId: "usb-cam-1", label: "Camera 1" },
            { kind: "videoinput", deviceId: "usb-cam-2", label: "Camera 2" }
        ]; },
        async getUserMedia(constraints) {
            calls.push(constraints);
            return count++ === 0 ? first : second;
        }, addEventListener() {}, removeEventListener() {}
    };
    const { controller } = makeController(mediaDevices);
    await controller.start();
    await controller.setDeviceId("usb-cam-2");
    assert.equal(first.track.stopped, true);
    assert.equal(calls.at(-1).video.deviceId.exact, "usb-cam-2");
    assert.equal(controller.getSelectedDeviceId(), "usb-cam-2");
    assert.equal(controller.getActiveDeviceId(), "usb-cam-2");
    controller.dispose();
});

test("selección explícita ocupada falla en español sin probar otra cámara", async () => {
    const calls = [];
    const mediaDevices = {
        async enumerateDevices() { return [
            { kind: "videoinput", deviceId: "selected", label: "USB Webcam" },
            { kind: "videoinput", deviceId: "other", label: "Phone Link" }
        ]; },
        async getUserMedia(constraints) {
            calls.push(constraints);
            throw Object.assign(new Error("busy"), { name: "NotReadableError" });
        }, addEventListener() {}, removeEventListener() {}
    };
    const { controller } = makeController(mediaDevices);
    await controller.setDeviceId("selected", { restartIfRunning: false });
    await assert.rejects(controller.start(), /cámara seleccionada está desconectada o en uso/i);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.video.deviceId.exact === "selected"));
    controller.dispose();
});

test("listVideoDevices añade etiquetas legibles antes del permiso", async () => {
    const devices = await listVideoDevices({ enumerateDevices: async () => [
        { kind: "videoinput", deviceId: "a", label: "" },
        { kind: "audioinput", deviceId: "mic", label: "" },
        { kind: "videoinput", deviceId: "b", label: "" }
    ] });
    assert.deepEqual(devices.map((d) => [d.label, d.hasLabel]), [["Cámara 1", false], ["Cámara 2", false]]);
});
