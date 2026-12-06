/**
 * ui.js — Gestión de interfaz en pestañas accesibles, subida de modelos en sesión,
 * estados de visión por computadora y carrusel 3D unificado de Planos y Documentos.
 */

import { createCarousel } from "./carousel.js";
import { createAsciiLogo, formatAsciiProgressBar, scrambleText } from "./ascii-fx.js";
import { resolvePublicAssetUrl, resolveContentFileUrl } from "./model-loader.js";
import { parseSpeckleUrl } from "./speckle-loader.js";
import { IDLE_SECONDS_DEFAULT, normalizeIdleSeconds } from "./idle-recenter.js";

export const SPECKLE_STORAGE_PREFIX = "sanluis.speckle.url.";
export const SPECKLE_URL_INVALID_MESSAGE =
  "Link de Speckle no válido. Debe ser como https://app.speckle.systems/projects/<id>/models/<id>";
export const SPECKLE_UNCONFIGURED_MESSAGE =
  "Vínculo de Speckle no configurado — edite app/public/models/speckle.json";

function getDefaultStorage() {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function getSpeckleStorageKey(modelKey) {
  const clean = String(modelKey || "").trim();
  return clean ? `${SPECKLE_STORAGE_PREFIX}${clean}` : "";
}

export function readStoredSpeckleUrl(modelKey, storage = getDefaultStorage()) {
  const key = getSpeckleStorageKey(modelKey);
  if (!key || !storage || typeof storage.getItem !== "function") return "";
  try {
    return String(storage.getItem(key) || "").trim();
  } catch {
    return "";
  }
}

export function writeStoredSpeckleUrl(modelKey, url, storage = getDefaultStorage()) {
  const key = getSpeckleStorageKey(modelKey);
  if (!key || !storage || typeof storage.setItem !== "function") return false;
  try {
    storage.setItem(key, String(url || "").trim());
    return true;
  } catch {
    return false;
  }
}

export function clearStoredSpeckleUrl(modelKey, storage = getDefaultStorage()) {
  const key = getSpeckleStorageKey(modelKey);
  if (!key || !storage || typeof storage.removeItem !== "function") return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function resolveEffectiveSpeckleUrl(entry, storage = getDefaultStorage()) {
  const defaultUrl = String(entry?.url || "").trim();
  const storedUrl = entry?.key ? readStoredSpeckleUrl(entry.key, storage) : "";
  if (storedUrl) {
    if (defaultUrl) {
      try {
        const stored = parseSpeckleUrl(storedUrl);
        const configured = parseSpeckleUrl(defaultUrl);
        const sameModel = stored.projectId === configured.projectId && stored.modelId === configured.modelId;
        if (sameModel && !stored.token && configured.token) {
          return { url: defaultUrl, isCustom: false, defaultUrl };
        }
      } catch {
        // Conserva la URL personalizada si alguna de las dos no se puede comparar.
      }
    }
    return { url: storedUrl, isCustom: true, defaultUrl };
  }
  return { url: defaultUrl, isCustom: false, defaultUrl };
}

export function validateSpeckleUrlInput(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { valid: false, url: "", error: SPECKLE_URL_INVALID_MESSAGE };
  }
  try {
    const urlObj = new URL(trimmed);
    if (!/^https?:$/i.test(urlObj.protocol)) {
      return { valid: false, url: trimmed, error: SPECKLE_URL_INVALID_MESSAGE };
    }
    const parsed = parseSpeckleUrl(trimmed);
    return { valid: true, url: trimmed, parsed, error: "" };
  } catch {
    return { valid: false, url: trimmed, error: SPECKLE_URL_INVALID_MESSAGE };
  }
}

export const HAND_MESSAGES = {
  idle: "Sin movimiento · girando automáticamente",
  loading: "Preparando visión por computadora…",
  "no-hand": "Sin movimiento · girando automáticamente",
  "one-hand": "Mano abierta · rotando",
  "two-hands": "2 puños · separar acerca, juntar aleja",
  rotating: "Mano abierta · rotando",
  panning: "Puño · desplazando",
  zooming: "2 puños · separar acerca, juntar aleja",
  carousel: "Control gestual en carrusel activo",
  detail: "Modo detalle · mover, zoom o cerrar",
  error: "⚠ Cámara no disponible · usa el mouse"
};

function formatWarningText(message, fallback) {
  const base = (message && String(message).trim()) || fallback;
  return base.startsWith("⚠") ? base : `⚠ ${base}`;
}

export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function hasDraggedFiles(dataTransfer) {
  if (!dataTransfer) return false;
  const types = Array.from(dataTransfer.types || []);
  return types.includes("Files");
}

export { resolveContentFileUrl };

export function initUI({
  models = null,
  initialModelKey = null,
  onSelectModel = () => {},
  onUploadFile = () => {},
  onSelectSessionModel = () => {},
  onFileDragStateChange = () => {},
  onStartCamera = () => {},
  onSelectCameraDevice = () => {},
  onRefreshCameras = () => {},
  onResetCamera = () => {},
  onReturnToModel = () => {},
  onSectionChange = () => {},
  onDetailChange = () => {},
  onLoadSpeckle = () => {},
  speckleModels = [],
  onLoadManualModel = () => {},
  idleSeconds = IDLE_SECONDS_DEFAULT,
  onIdleSecondsChange = () => {},
  sensitivity = { zoom: 1, pan: 1, rotation: 1 },
  onSensitivityChange = () => {}
} = {}) {
  // Navegación principal por pestañas (role="tablist")
  const tablist = document.getElementById("main-tablist");
  const tabButtons = tablist ? [...tablist.querySelectorAll('[role="tab"]')] : [];
  const sessionUploadCountBadge = document.getElementById("session-upload-count");

  // Controles en el visor 3D
  const scene = document.getElementById("scene");
  const viewportHud = document.getElementById("viewport-hud");
  const activeSessionPill = document.getElementById("active-session-pill");
  const viewportDropOverlay = document.getElementById("viewport-drop-overlay");
  const resetCameraBtn = document.getElementById("reset-camera");
  const idleTimerControl = document.getElementById("idle-timer-control");
  const idleAutoCheckbox = document.getElementById("idle-auto-checkbox");
  const idleSecondsInput = document.getElementById("idle-seconds-input");
  const guideIdleSeconds = document.getElementById("guide-idle-seconds");
  const sensitivityControl = document.querySelector(".sensitivity-control");
  const sensitivityToggle = document.getElementById("sensitivity-toggle");
  const sensitivityPanel = document.getElementById("sensitivity-panel");
  const speckleControl = document.querySelector(".speckle-control");
  const specklePanel = document.getElementById("speckle-panel");
  const specklePanelToggle = document.getElementById("speckle-panel-toggle");
  const sensitivityReset = document.getElementById("sensitivity-reset");
  const sensitivityInputs = {
    zoom: document.getElementById("sensitivity-zoom"),
    pan: document.getElementById("sensitivity-pan"),
    rotation: document.getElementById("sensitivity-rotation")
  };
  const sensitivityValues = {
    zoom: document.getElementById("sensitivity-zoom-value"),
    pan: document.getElementById("sensitivity-pan-value"),
    rotation: document.getElementById("sensitivity-rotation-value")
  };

  // Pestaña "Subir modelo"
  const uploadSection = document.getElementById("upload-section");
  const speckleUrlInput = document.getElementById("speckle-url-input");
  const speckleLoadUrlButton = document.getElementById("speckle-load-url");
  const speckleResetUrlButton = document.getElementById("speckle-reset-url");
  const speckleUrlError = document.getElementById("speckle-url-error");
  const speckleStatusText = document.getElementById("speckle-status");
  const speckleProgress = document.getElementById("speckle-progress");
  const speckleUpdateButton = document.getElementById("speckle-update");
  const speckleManualButton = document.getElementById("speckle-manual");
  let currentSpeckleUrl = "";
  let currentSpeckleVersion = null;
  let isSpecklePanelOpen = false;
  let specklePanelTimer = null;
  let specklePointerInside = false;
  let speckleFocusInside = false;

  function cancelSpecklePanelTimer() {
    if (specklePanelTimer !== null) window.clearTimeout(specklePanelTimer);
    specklePanelTimer = null;
  }

  function alignSpecklePanel() {
    if (!specklePanel || !speckleControl) return;
    specklePanel.style.left = "";
    specklePanel.classList.remove("is-align-right");
    const rect = specklePanel.getBoundingClientRect();
    if (rect.right > window.innerWidth - 8) {
      const shift = Math.max(-(rect.left - 8), (window.innerWidth - 8) - rect.right);
      specklePanel.style.left = `${Math.round(shift)}px`;
    }
  }

  function setSpecklePanelOpen(open) {
    if (!specklePanel || !specklePanelToggle) return;
    isSpecklePanelOpen = Boolean(open);
    if (isSpecklePanelOpen && sensitivityPanel && !sensitivityPanel.hidden) {
      setSensitivityPanelOpen(false);
    }
    if (!isSpecklePanelOpen) speckleFocusInside = false;
    cancelSpecklePanelTimer();
    specklePanel.classList.toggle("is-open", isSpecklePanelOpen);
    specklePanelToggle.setAttribute("aria-expanded", String(isSpecklePanelOpen));
    specklePanel.setAttribute("aria-hidden", String(!isSpecklePanelOpen));
    specklePanel.inert = !isSpecklePanelOpen;
    if (isSpecklePanelOpen) {
      alignSpecklePanel();
      requestAnimationFrame(alignSpecklePanel);
    }
  }

  function scheduleSpecklePanelFade(delay = 3000) {
    cancelSpecklePanelTimer();
    if (!isSpecklePanelOpen || specklePointerInside || speckleFocusInside) return;
    if (speckleUrlError && !speckleUrlError.hidden) return;
    if (["loading", "error", "unavailable", "unconfigured"].includes(specklePanelToggle?.dataset.state)) return;
    specklePanelTimer = window.setTimeout(() => setSpecklePanelOpen(false), delay);
  }

  specklePanelToggle?.addEventListener("click", () => {
    setSpecklePanelOpen(!isSpecklePanelOpen);
  });
  speckleControl?.addEventListener("pointerenter", () => { specklePointerInside = true; cancelSpecklePanelTimer(); });
  speckleControl?.addEventListener("pointerleave", () => { specklePointerInside = false; scheduleSpecklePanelFade(); });
  specklePanel?.addEventListener("focusin", () => { speckleFocusInside = true; cancelSpecklePanelTimer(); });
  specklePanel?.addEventListener("focusout", (event) => {
    if (!specklePanel.contains(event.relatedTarget)) {
      speckleFocusInside = false;
      scheduleSpecklePanelFade();
    }
  });
  window.addEventListener("resize", () => { if (isSpecklePanelOpen) alignSpecklePanel(); });
  const uploadTitle = document.getElementById("upload-title");
  const uploadDropzone = document.getElementById("upload-dropzone");
  const chooseModelBtn = document.getElementById("choose-model-btn");
  const modelFileInput = document.getElementById("model-file-input");
  const uploadFeedback = document.getElementById("upload-feedback");
  const sessionModelsEmpty = document.getElementById("session-models-empty");
  const sessionModelsList = document.getElementById("session-models-list");

  // Pestaña "Planos y documentos"
  const contentSection = document.getElementById("content-section");
  const contentItems = document.getElementById("content-items");
  const contentTitle = document.getElementById("content-title");
  const filterButtons = [...document.querySelectorAll("[data-content-filter]")];
  const closeContentBtn = document.getElementById("close-content-btn");
  const appHeading = document.getElementById("app-heading");
  const imageViewer = document.getElementById("image-viewer");
  const imageViewerTitle = document.getElementById("image-viewer-title");
  const imageViewerViewport = document.getElementById("image-viewer-viewport");
  const imageViewerContent = document.getElementById("image-viewer-content");
  const imageZoomInBtn = document.getElementById("image-zoom-in");
  const imageZoomOutBtn = document.getElementById("image-zoom-out");
  const imageZoomResetBtn = document.getElementById("image-zoom-reset");
  const imageZoomLevel = document.getElementById("image-zoom-level");

  // Barra de estado y panel de cámara
  const status = document.getElementById("status");
  const cameraError = document.getElementById("camera-error");
  const webcam = document.getElementById("webcam");
  const webcamContainer = document.querySelector(".webcam-container");
  const gestureGuide = document.getElementById("gesture-guide");
  const guideModeTag = document.getElementById("guide-mode-tag");
  const modelGuideGroup = document.querySelector('[data-guide-group="model"]');
  const carouselGuideGroup = document.querySelector('[data-guide-group="carousel"]');
  const detailGuideGroup = document.querySelector('[data-guide-group="detail"]');
  const startCameraBtn = document.getElementById("start-camera");
  const cameraDeviceSelect = document.getElementById("camera-device-select");
  const refreshCamerasBtn = document.getElementById("refresh-cameras");
  const ruleElements = document.querySelectorAll(".gesture-rule");

  // Pantalla de carga ASCII
  const loadingPanel = document.getElementById("loading-panel");
  const loadingAsciiLogo = document.getElementById("loading-ascii-logo");
  const loadingAsciiBar = document.getElementById("loading-ascii-bar");
  const loadingLabel = document.getElementById("loading-label");
  const progressBar = document.getElementById("loading-progress");

  let currentSection = "speckle-1";
  let currentActiveModelKey = initialModelKey;
  let currentSessionUploads = [];
  let isCurrentlyLoading = false;
  let activeCarousel = null;
  let activePdfViewer = null;
  let activePdfCancel = null;
  let activeDetailPanZoom = null;
  let pdfjsModulePromise = null;
  let fadeOutTimeout = null;
  let lastErrorSource = null;

  // Catálogo unificado en caché de planos (10) + documentos (4)
  let unifiedCatalogCache = null;
  let catalogLoadPromise = null;
  let activeCatalogFilter = "all";

  const orderedSpeckleModels = [...speckleModels].sort((a, b) => Number(a.orden) - Number(b.orden));
  const speckleEntryByTab = new Map();
  orderedSpeckleModels.forEach((entry, index) => {
    const tabId = `speckle-${index + 1}`;
    const tab = tablist?.querySelector(`[data-tab="${tabId}"]`);
    if (tab) {
      tab.dataset.modelKey = entry.key;
      const label = tab.querySelector(".nav-tab-label");
      if (label) label.textContent = entry.nombre || entry.key;
      speckleEntryByTab.set(tabId, entry);
    }
  });
  function showSpeckleUrlError(message) {
    cancelSpecklePanelTimer();
    setSpecklePanelOpen(true);
    if (!speckleUrlError) return;
    speckleUrlError.textContent = message;
    speckleUrlError.hidden = false;
  }

  function clearSpeckleUrlError() {
    if (!speckleUrlError) return;
    speckleUrlError.textContent = "";
    speckleUrlError.hidden = true;
  }

  function updateResetButtonState(entry) {
    if (!speckleResetUrlButton || !entry) return;
    const { isCustom, defaultUrl } = resolveEffectiveSpeckleUrl(entry);
    const typed = String(speckleUrlInput?.value || "").trim();
    speckleResetUrlButton.disabled = !isCustom && typed === defaultUrl;
  }

  function syncSpeckleUrlControls(entry) {
    if (!entry) return;
    const { url } = resolveEffectiveSpeckleUrl(entry);
    if (speckleUrlInput) speckleUrlInput.value = url;
    clearSpeckleUrlError();
    updateResetButtonState(entry);
  }

  const firstSpeckleEntry = speckleEntryByTab.get("speckle-1");
  currentSpeckleUrl = firstSpeckleEntry ? resolveEffectiveSpeckleUrl(firstSpeckleEntry).url : "";
  if (firstSpeckleEntry) syncSpeckleUrlControls(firstSpeckleEntry);

  function submitSpeckleUrl() {
    const entry = speckleEntryByTab.get(currentSection);
    if (!entry || !speckleUrlInput) return;
    const validation = validateSpeckleUrlInput(speckleUrlInput.value);
    if (!validation.valid) {
      showSpeckleUrlError(validation.error);
      return;
    }
    clearSpeckleUrlError();
    writeStoredSpeckleUrl(entry.key, validation.url);
    speckleUrlInput.value = validation.url;
    currentSpeckleUrl = validation.url;
    updateResetButtonState(entry);
    if (specklePanel?.contains(document.activeElement)) document.activeElement.blur();
    if (speckleUpdateButton) speckleUpdateButton.disabled = false;
    onLoadSpeckle(validation.url, { staleWhileRevalidate: true, tabKey: entry.key, forceReload: true });
  }

  function resetSpeckleUrl() {
    const entry = speckleEntryByTab.get(currentSection);
    if (!entry) return;
    clearStoredSpeckleUrl(entry.key);
    clearSpeckleUrlError();
    const defaultUrl = String(entry.url || "").trim();
    if (speckleUrlInput) speckleUrlInput.value = defaultUrl;
    currentSpeckleUrl = defaultUrl;
    updateResetButtonState(entry);
    if (specklePanel?.contains(document.activeElement)) document.activeElement.blur();
    if (defaultUrl) {
      if (speckleUpdateButton) speckleUpdateButton.disabled = false;
      onLoadSpeckle(defaultUrl, { staleWhileRevalidate: true, tabKey: entry.key });
    } else {
      if (speckleUpdateButton) speckleUpdateButton.disabled = true;
      onLoadSpeckle("", { tabKey: entry.key });
      setSpeckleStatus({ state: "unconfigured", message: SPECKLE_UNCONFIGURED_MESSAGE });
    }
  }

  speckleLoadUrlButton?.addEventListener("click", submitSpeckleUrl);
  speckleResetUrlButton?.addEventListener("click", resetSpeckleUrl);
  speckleUrlInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submitSpeckleUrl();
    }
  });
  speckleUrlInput?.addEventListener("input", () => {
    clearSpeckleUrlError();
    const entry = speckleEntryByTab.get(currentSection);
    if (entry) updateResetButtonState(entry);
  });
  speckleUpdateButton?.addEventListener("click", () => {
    if (specklePanel?.contains(document.activeElement)) document.activeElement.blur();
    const entry = speckleEntryByTab.get(currentSection);
    if (currentSpeckleUrl) onLoadSpeckle(currentSpeckleUrl, { checkUpdate: true, tabKey: entry?.key });
  });
  speckleManualButton?.addEventListener("click", () => { showSection("subir"); onLoadManualModel(); });

  function setSpeckleStatus({ source, versionId, updatedAt, state = "idle", message = "", progress } = {}) {
    const sourceLabels = { live: "En vivo", cache: "Copia local (sin conexión)", bundled: "Copia empaquetada" };
    currentSpeckleVersion = versionId || currentSpeckleVersion;
    const date = updatedAt ? new Date(updatedAt).toLocaleString("es-MX") : "";
    const statusLabel = message || [sourceLabels[source], versionId && `Versión ${versionId}`, date && `Actualizada: ${date}`].filter(Boolean).join(" · ") || "Sin modelo Speckle cargado.";
    if (speckleStatusText) {
      speckleStatusText.textContent = statusLabel;
      speckleStatusText.dataset.state = state;
    }
    if (speckleProgress) {
      speckleProgress.hidden = state !== "loading";
      if (Number.isFinite(progress)) speckleProgress.value = Math.max(0, Math.min(1, progress));
      else if (state === "loading") speckleProgress.removeAttribute("value");
    }
    if (speckleUpdateButton) speckleUpdateButton.disabled = !currentSpeckleUrl || state === "loading";
    if (speckleManualButton) speckleManualButton.hidden = !["error", "unavailable", "unconfigured"].includes(state);
    if (specklePanelToggle) {
      specklePanelToggle.dataset.state = state;
      specklePanelToggle.title = `Link Speckle · ${statusLabel}`;
    }
    if (["error", "unavailable", "unconfigured"].includes(state)) setSpecklePanelOpen(true);
    else if (isSpecklePanelOpen) scheduleSpecklePanelFade(state === "loading" ? 3000 : 2200);
  }

  // Generar arte ASCII del logo para la pantalla de carga una sola vez
  const logoUrl = resolvePublicAssetUrl("brand/logo-chichimecas.png");
  createAsciiLogo(logoUrl, { targetCols: 36, targetRows: 16 }).then((asciiArt) => {
    if (loadingAsciiLogo && asciiArt) {
      loadingAsciiLogo.textContent = asciiArt;
    }
  });

  // =========================================================================
  // Pestañas accesibles (role="tablist", flechas de teclado)
  // =========================================================================
  function syncTabsAria(activeTabId) {
    for (const tab of tabButtons) {
      const isSelected = tab.dataset.tab === activeTabId;
      tab.classList.toggle("is-active", isSelected);
      tab.setAttribute("aria-selected", String(isSelected));
      tab.tabIndex = isSelected ? 0 : -1;
    }
  }

  function activateTab(targetTab) {
    if (targetTab === "subir" || targetTab === "documentacion") setSpecklePanelOpen(false);
    showSection(targetTab);
    const entry = speckleEntryByTab.get(targetTab);
    if (entry) {
      syncSpeckleUrlControls(entry);
      const { url: effectiveUrl } = resolveEffectiveSpeckleUrl(entry);
      currentSpeckleUrl = effectiveUrl;
      if (effectiveUrl) {
        onLoadSpeckle(effectiveUrl, { staleWhileRevalidate: true, tabKey: entry.key });
      } else {
        onLoadSpeckle("", { tabKey: entry.key });
        setSpeckleStatus({ state: "unconfigured", message: SPECKLE_UNCONFIGURED_MESSAGE });
      }
    } else if (targetTab === "subir" || targetTab === "documentacion") {
      currentSpeckleUrl = "";
    }
  }

  tabButtons.forEach((tab) => tab.addEventListener("click", () => activateTab(tab.dataset.tab || "speckle-1")));

  tablist?.addEventListener("keydown", (e) => {
    if (document.activeElement === idleSecondsInput || document.activeElement?.matches?.("input, textarea, select, [contenteditable=true]")) return;
    if (!tabButtons.length) return;
    const currentIdx = tabButtons.indexOf(document.activeElement);
    if (currentIdx === -1) return;

    let nextIdx = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      nextIdx = (currentIdx + 1) % tabButtons.length;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      nextIdx = (currentIdx - 1 + tabButtons.length) % tabButtons.length;
    } else if (e.key === "Home") {
      e.preventDefault();
      nextIdx = 0;
    } else if (e.key === "End") {
      e.preventDefault();
      nextIdx = tabButtons.length - 1;
    }

    if (nextIdx >= 0) {
      const targetBtn = tabButtons[nextIdx];
      targetBtn?.focus();
      if (targetBtn?.dataset.tab) {
        activateTab(targetBtn.dataset.tab);
      }
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isSpecklePanelOpen) {
      e.preventDefault();
      e.stopImmediatePropagation();
      setSpecklePanelOpen(false);
      specklePanelToggle?.focus();
      return;
    }
    if (document.activeElement === idleSecondsInput || document.activeElement?.matches?.("input, textarea, select, [contenteditable=true]")) return;
    if (e.key === "Escape") {
      if (imageViewer?.open) {
        imageViewer.close();
        return;
      }
      if (activePdfViewer) {
        clearActivePdfViewer();
        if (contentItems) contentItems.hidden = false;
        return;
      }
      if (currentSection !== "speckle-1") activateTab("speckle-1");
    }
  });

  // =========================================================================
  // Subida de modelos (input + arrastrar y soltar en zona y sobre el visor)
  // =========================================================================
  if (chooseModelBtn && modelFileInput) {
    chooseModelBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      modelFileInput.click();
    });
  }

  if (uploadDropzone && modelFileInput) {
    uploadDropzone.addEventListener("click", (e) => {
      if (e.target.closest("button") || e.target === modelFileInput) return;
      modelFileInput.click();
    });
  }

  if (modelFileInput) {
    modelFileInput.addEventListener("change", () => {
      const file = modelFileInput.files?.[0];
      if (file) {
        onUploadFile(file);
      }
      modelFileInput.value = "";
    });
  }

  let isWindowDraggingFile = false;

  function setFileDragActive(active) {
    const next = Boolean(active);
    if (isWindowDraggingFile !== next) {
      isWindowDraggingFile = next;
      onFileDragStateChange(next);
    }
    if (viewportDropOverlay) {
      viewportDropOverlay.hidden = !(next && currentSection.startsWith("speckle-"));
    }
    if (!next && uploadDropzone) {
      uploadDropzone.classList.remove("is-dragover");
    }
  }

  window.addEventListener("dragenter", (e) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    setFileDragActive(true);
    if (uploadDropzone?.contains(e.target)) {
      uploadDropzone.classList.add("is-dragover");
    }
  });

  window.addEventListener("dragover", (e) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
    setFileDragActive(true);
    if (uploadDropzone) {
      uploadDropzone.classList.toggle("is-dragover", uploadDropzone.contains(e.target));
    }
  });

  window.addEventListener("dragleave", (e) => {
    if (!isWindowDraggingFile) return;
    if (uploadDropzone && !uploadDropzone.contains(e.relatedTarget)) {
      uploadDropzone.classList.remove("is-dragover");
    }
    if (!e.relatedTarget || !document.documentElement.contains(e.relatedTarget)) {
      setFileDragActive(false);
    }
  });

  window.addEventListener("drop", (e) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    setFileDragActive(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      onUploadFile(file);
    }
  });

  function showUploadFeedback(message) {
    if (!uploadFeedback) return;
    const formatted = formatWarningText(message, "No se pudo procesar el archivo seleccionado.");
    uploadFeedback.textContent = formatted;
    uploadFeedback.hidden = false;
  }

  function clearUploadFeedback() {
    if (!uploadFeedback) return;
    uploadFeedback.hidden = true;
    uploadFeedback.textContent = "";
  }

  function renderSessionUploads() {
    const count = currentSessionUploads.length;

    if (sessionUploadCountBadge) {
      sessionUploadCountBadge.textContent = String(count);
      sessionUploadCountBadge.hidden = count === 0;
    }

    if (sessionModelsEmpty) {
      sessionModelsEmpty.hidden = count > 0;
    }
    if (!sessionModelsList) return;

    sessionModelsList.hidden = count === 0;
    sessionModelsList.replaceChildren();

    for (const item of currentSessionUploads) {
      const isItemActive = item.id === currentActiveModelKey;
      const li = document.createElement("li");
      li.className = "session-model-item";
      li.classList.toggle("is-active", isItemActive);
      li.dataset.sessionModelId = item.id;

      const meta = document.createElement("div");
      meta.className = "session-model-meta";

      const formatBadge = document.createElement("span");
      formatBadge.className = "card-badge badge-pdf";
      formatBadge.textContent = String(item.format || "3D").toUpperCase();

      const nameSpan = document.createElement("span");
      nameSpan.className = "session-model-name";
      nameSpan.textContent = item.fileName || item.name;
      nameSpan.title = item.fileName || item.name;

      const sizeSpan = document.createElement("span");
      sizeSpan.className = "session-model-size";
      sizeSpan.textContent = formatFileSize(item.sizeBytes);

      meta.append(formatBadge, nameSpan, sizeSpan);

      const actionBtn = document.createElement("button");
      actionBtn.type = "button";
      actionBtn.className = "button session-model-btn";
      actionBtn.disabled = isCurrentlyLoading;
      actionBtn.textContent = isItemActive ? "En el visor" : "Mostrar en visor";
      actionBtn.addEventListener("click", () => {
        onSelectSessionModel(item.id);
      });

      li.append(meta, actionBtn);
      sessionModelsList.appendChild(li);
    }
  }

  function setSessionUploads(entries, activeKey = undefined) {
    currentSessionUploads = Array.isArray(entries) ? [...entries] : [];
    if (activeKey !== undefined) {
      currentActiveModelKey = activeKey;
    }
    renderSessionUploads();
  }

  // =========================================================================
  // Control de Modelos y Estados
  // =========================================================================
  function setModels(nextModels, activeKey = undefined) {
    if (activeKey !== undefined) {
      currentActiveModelKey = activeKey;
    }
    void nextModels;
  }

  function setActiveModel(key, { sessionLabel = null } = {}) {
    currentActiveModelKey = key;

    const allDomModelButtons = document.querySelectorAll("[data-model-key]");
    for (const button of allDomModelButtons) {
      const active = button.dataset.modelKey === key;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }

    if (activeSessionPill) {
      const matchedSession = !sessionLabel
        ? currentSessionUploads.find((u) => u.id === key)
        : null;
      const resolvedSessionLabel = sessionLabel || matchedSession?.fileName || null;
      if (resolvedSessionLabel) {
        activeSessionPill.textContent = `Sesión: ${resolvedSessionLabel}`;
        activeSessionPill.title = resolvedSessionLabel;
        activeSessionPill.hidden = false;
      } else {
        activeSessionPill.hidden = true;
        activeSessionPill.textContent = "";
      }
    }

    renderSessionUploads();

    if (appHeading) {
      scrambleText(appHeading, "Centro Comunitario San Luis", 350);
    }
  }

  function setLoading(progress, customLabel = null) {
    const loading = progress !== null && progress !== undefined;
    isCurrentlyLoading = loading;
    if (chooseModelBtn) {
      chooseModelBtn.disabled = loading;
    }
    renderSessionUploads();

    if (loading) {
      if (fadeOutTimeout) {
        clearTimeout(fadeOutTimeout);
        fadeOutTimeout = null;
      }
      if (loadingPanel) {
        loadingPanel.hidden = false;
        loadingPanel.classList.remove("fade-out");
      }

      const asciiBarText = formatAsciiProgressBar(progress);
      if (loadingAsciiBar) loadingAsciiBar.innerHTML = asciiBarText;
      if (loadingLabel) {
        const baseLabel = customLabel || "CARGANDO MODELO 3D";
        if (Number.isFinite(progress)) {
          loadingLabel.textContent = `${baseLabel} [${Math.round(progress * 100)}%]`;
        } else {
          loadingLabel.textContent = baseLabel;
        }
      }
      if (progressBar) {
        if (Number.isFinite(progress)) {
          progressBar.value = Math.max(0, Math.min(1, progress));
        } else {
          progressBar.removeAttribute("value");
        }
      }
    } else if (loadingPanel && !loadingPanel.hidden) {
      loadingPanel.classList.add("fade-out");
      fadeOutTimeout = setTimeout(() => {
        if (loadingPanel.classList.contains("fade-out")) {
          loadingPanel.hidden = true;
        }
      }, 350);
    }
  }

  function setHandStatus({ state = "idle", message } = {}) {
    const resolvedState = HAND_MESSAGES[state] ? state : (state || "error");
    if (status) {
      status.dataset.state = resolvedState;
      const statusText = status.querySelector(".status-text");
      if (statusText) {
        const rawText = message || HAND_MESSAGES[state] || HAND_MESSAGES.error;
        statusText.textContent = resolvedState === "error"
          ? formatWarningText(rawText, HAND_MESSAGES.error)
          : rawText;
      }
    }

    ruleElements.forEach((rule) => {
      const primaryRule = rule.dataset.rule;
      const altRule = rule.dataset.altRule;
      const isMatch = primaryRule === state || altRule === state ||
        (state === "no-hand" && primaryRule === "no-hand");
      rule.classList.toggle("is-active", Boolean(isMatch));
      rule.setAttribute("aria-current", String(Boolean(isMatch)));
    });
  }

  function setCameraActive(active) {
    if (startCameraBtn) {
      startCameraBtn.disabled = false;
      if (active) {
        startCameraBtn.textContent = "Apagar cámara";
        startCameraBtn.classList.add("is-active");
      } else {
        startCameraBtn.textContent = "Activar cámara";
        startCameraBtn.classList.remove("is-active");
      }
    }

    if (webcamContainer) {
      webcamContainer.dataset.active = String(active);
    }
    if (webcam) {
      webcam.dataset.active = String(active);
    }
    if (gestureGuide) {
      gestureGuide.hidden = !active;
    }
    if (active && cameraError && lastErrorSource === "camera") {
      cameraError.hidden = true;
      lastErrorSource = null;
    }
  }

  function setCameraLoading(loading) {
    if (startCameraBtn) {
      startCameraBtn.disabled = Boolean(loading);
      if (loading) {
        startCameraBtn.textContent = "Iniciando cámara…";
      }
    }
  }

  function setCameraDevices(devices = [], selectedDeviceId = "", activeDeviceId = "") {
    if (!cameraDeviceSelect) return;

    const validDevices = Array.from(devices || []).filter((device) => device?.deviceId);
    const activeDevice = validDevices.find((device) => device.deviceId === activeDeviceId);
    const automaticOption = document.createElement("option");
    automaticOption.value = "";
    automaticOption.textContent = activeDevice && !selectedDeviceId
      ? `Auto · ${activeDevice.label || "Cámara activa"}`
      : "Cámara: Automática";

    cameraDeviceSelect.replaceChildren(automaticOption);
    for (const device of validDevices) {
      const option = document.createElement("option");
      option.value = device.deviceId;
      const label = device.label || "Cámara";
      const hasVirtualMarker = /virtual|phone|enlace/i.test(label);
      option.textContent = device.isVirtual && !hasVirtualMarker ? `${label} (virtual)` : label;
      cameraDeviceSelect.append(option);
    }

    const availableIds = new Set(validDevices.map((device) => device.deviceId));
    cameraDeviceSelect.value = selectedDeviceId && availableIds.has(selectedDeviceId) ? selectedDeviceId : "";
  }

  function setCameraRefreshLoading(loading) {
    if (refreshCamerasBtn) refreshCamerasBtn.disabled = Boolean(loading);
  }

  function showError(message, { preserveCamera = false } = {}) {
    const formatted = formatWarningText(
      message,
      "La cámara no está disponible. Puedes explorar el modelo con el mouse."
    );
    lastErrorSource = preserveCamera ? "model" : "camera";
    if (cameraError) {
      cameraError.hidden = false;
      cameraError.textContent = formatted;
    }
    setHandStatus({ state: "error", message: formatted });
    if (!preserveCamera) {
      setCameraActive(false);
    }
  }

  function clearError({ onlyModelError = true } = {}) {
    if (onlyModelError && lastErrorSource !== "model") return;
    lastErrorSource = null;
    if (cameraError) {
      cameraError.hidden = true;
    }
    if (status?.dataset.state === "error") {
      const isCamActive = webcamContainer?.dataset.active === "true";
      setHandStatus({ state: isCamActive ? "no-hand" : "idle" });
    }
  }

  // =========================================================================
  // Catálogo Unificado: Planos (10) + Documentos (4) en un solo carrusel
  // =========================================================================
  function getPdfJs() {
    if (!pdfjsModulePromise) {
      pdfjsModulePromise = Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url")
      ]).then(([pdfjsLib, workerMod]) => {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
        return pdfjsLib;
      });
    }
    return pdfjsModulePromise;
  }

  function createDetailPanZoom({ viewport, content, zoomLabel = null, alignTopOnOverflow = false } = {}) {
    if (!viewport || !content) return null;

    const MIN_SCALE = 1;
    const MAX_SCALE = 8;
    let scale = 1;
    let tx = 0;
    let ty = 0;
    let baseW = 0;
    let baseH = 0;
    let explicitSize = false;
    let isDragging = false;
    let lastX = 0;
    let lastY = 0;

    function clamp(val, min, max) {
      return Math.min(max, Math.max(min, val));
    }

    function measureContent() {
      if (!explicitSize) {
        baseW = content.offsetWidth || viewport.clientWidth || 1;
        baseH = content.offsetHeight || viewport.clientHeight || 1;
      }
    }

    function clampPan() {
      const vw = viewport.clientWidth || 1;
      const vh = viewport.clientHeight || 1;
      const scaledW = baseW * scale;
      const scaledH = baseH * scale;

      if (scaledW <= vw) {
        tx = (vw - scaledW) / 2;
      } else {
        tx = clamp(tx, vw - scaledW, 0);
      }

      if (scaledH <= vh) {
        ty = (vh - scaledH) / 2;
      } else {
        ty = clamp(ty, vh - scaledH, 0);
      }
    }

    function apply() {
      content.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${scale.toFixed(4)})`;
      if (zoomLabel) {
        zoomLabel.textContent = `${Math.round(scale * 100)}%`;
      }
    }

    function reset() {
      scale = 1;
      measureContent();
      const vw = viewport.clientWidth || 1;
      const vh = viewport.clientHeight || 1;
      tx = (vw - baseW) / 2;
      ty = alignTopOnOverflow && baseH > vh ? 0 : (vh - baseH) / 2;
      clampPan();
      apply();
    }

    function refreshBounds() {
      measureContent();
      clampPan();
      apply();
    }

    function setBaseSize(w, h) {
      explicitSize = true;
      baseW = Math.max(1, Number(w) || 1);
      baseH = Math.max(1, Number(h) || 1);
    }

    function zoomBy(factor, normX = 0.5, normY = 0.5) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      measureContent();
      const vw = viewport.clientWidth || 1;
      const vh = viewport.clientHeight || 1;
      const nx = clamp(Number.isFinite(normX) ? normX : 0.5, 0, 1);
      const ny = clamp(Number.isFinite(normY) ? normY : 0.5, 0, 1);

      const px = nx * vw;
      const py = ny * vh;
      const cx = (px - tx) / scale;
      const cy = (py - ty) / scale;

      const nextScale = clamp(scale * factor, MIN_SCALE, MAX_SCALE);
      tx = px - cx * nextScale;
      ty = py - cy * nextScale;
      scale = nextScale;
      clampPan();
      apply();
    }

    function panByFraction(dxFrac, dyFrac) {
      measureContent();
      const vw = viewport.clientWidth || 1;
      const vh = viewport.clientHeight || 1;
      const dx = (Number.isFinite(dxFrac) ? dxFrac : 0) * vw;
      const dy = (Number.isFinite(dyFrac) ? dyFrac : 0) * vh;
      tx += dx;
      ty += dy;
      clampPan();
      apply();
    }

    function onWheel(e) {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const nx = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      const ny = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomBy(factor, nx, ny);
    }

    function onPointerDown(e) {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      isDragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      viewport.classList.add("is-dragging");
      viewport.setPointerCapture?.(e.pointerId);
    }

    function onPointerMove(e) {
      if (!isDragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      tx += dx;
      ty += dy;
      clampPan();
      apply();
    }

    function onPointerUp(e) {
      if (!isDragging) return;
      isDragging = false;
      viewport.classList.remove("is-dragging");
      viewport.releasePointerCapture?.(e.pointerId);
    }

    function onDoubleClick(e) {
      if (scale > 1.05) {
        reset();
      } else {
        const rect = viewport.getBoundingClientRect();
        const nx = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
        const ny = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
        zoomBy(2.5, nx, ny);
      }
    }

    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("pointerdown", onPointerDown);
    viewport.addEventListener("pointermove", onPointerMove);
    viewport.addEventListener("pointerup", onPointerUp);
    viewport.addEventListener("pointercancel", onPointerUp);
    viewport.addEventListener("dblclick", onDoubleClick);

    reset();

    function destroy() {
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("pointermove", onPointerMove);
      viewport.removeEventListener("pointerup", onPointerUp);
      viewport.removeEventListener("pointercancel", onPointerUp);
      viewport.removeEventListener("dblclick", onDoubleClick);
      viewport.classList.remove("is-dragging");
      content.style.transform = "";
    }

    return {
      reset,
      refreshBounds,
      setBaseSize,
      zoomBy,
      panByFraction,
      destroy,
      getState: () => ({ scale, tx, ty, baseW, baseH })
    };
  }

  function syncGuideGroups(mode) {
    if (guideModeTag) {
      if (mode === "detail") guideModeTag.textContent = "MODO DETALLE";
      else if (mode === "carousel") guideModeTag.textContent = "MODO CARRUSEL";
      else guideModeTag.textContent = "MODO 3D";
    }
    if (modelGuideGroup) modelGuideGroup.hidden = mode !== "model";
    if (carouselGuideGroup) carouselGuideGroup.hidden = mode !== "carousel";
    if (detailGuideGroup) detailGuideGroup.hidden = mode !== "detail";
  }

  function syncDetailModeUI(isOpen) {
    const mode = isOpen ? "detail" : (currentSection === "documentacion" ? "carousel" : "model");
    syncGuideGroups(mode);
    onDetailChange(Boolean(isOpen));
  }

  function clearActiveDetailPanZoom() {
    if (activeDetailPanZoom) {
      activeDetailPanZoom.destroy();
      activeDetailPanZoom = null;
    }
  }

  function clearActivePdfViewer() {
    if (activePdfCancel) {
      activePdfCancel();
      activePdfCancel = null;
    }
    if (activePdfViewer) {
      clearActiveDetailPanZoom();
      activePdfViewer.remove();
      activePdfViewer = null;
    }
  }

  function closeDetail() {
    let closed = false;
    if (imageViewer?.open) {
      imageViewer.close();
      closed = true;
    }
    if (activePdfViewer) {
      clearActivePdfViewer();
      if (contentItems && currentSection === "documentacion") {
        contentItems.hidden = false;
      }
      syncDetailModeUI(false);
      closed = true;
    }
    return closed;
  }

  async function fetchJsonListSafe(relPath) {
    const url = resolvePublicAssetUrl(relPath);
    const res = await fetch(url);
    const contentType = res.headers?.get?.("content-type") || "";
    if (!res.ok || contentType.includes("text/html")) {
      throw new Error(`No se pudo leer ${relPath} (HTTP ${res.status})`);
    }
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  }

  function loadUnifiedCatalog() {
    if (unifiedCatalogCache) {
      return Promise.resolve(unifiedCatalogCache);
    }
    if (catalogLoadPromise) {
      return catalogLoadPromise;
    }

    catalogLoadPromise = Promise.allSettled([
      fetchJsonListSafe("planos/planos.json"),
      fetchJsonListSafe("documentos/documentos.json")
    ])
      .then(([planosRes, docsRes]) => {
        const planosRaw = planosRes.status === "fulfilled" ? planosRes.value : [];
        const docsRaw = docsRes.status === "fulfilled" ? docsRes.value : [];

        if (planosRes.status === "rejected" && docsRes.status === "rejected") {
          throw planosRes.reason || new Error("No se pudieron leer planos ni documentos");
        }

        const planosItems = planosRaw.map((item) => ({
          ...item,
          categoria: "plano",
          isPlans: true
        }));
        const docItems = docsRaw.map((item) => ({
          ...item,
          categoria: "documento",
          isPlans: false
        }));

        const combined = [...planosItems, ...docItems];
        unifiedCatalogCache = {
          all: combined,
          planos: planosItems,
          documentos: docItems
        };
        updateFilterCounts(unifiedCatalogCache);
        return unifiedCatalogCache;
      })
      .finally(() => {
        catalogLoadPromise = null;
      });

    return catalogLoadPromise;
  }

  function updateFilterCounts(catalog) {
    if (!catalog) return;
    const countAll = document.querySelector('[data-filter-count="all"]');
    const countPlanos = document.querySelector('[data-filter-count="planos"]');
    const countDocs = document.querySelector('[data-filter-count="documentos"]');
    if (countAll) countAll.textContent = String(catalog.all.length);
    if (countPlanos) countPlanos.textContent = String(catalog.planos.length);
    if (countDocs) countDocs.textContent = String(catalog.documentos.length);
  }

  function syncFilterButtons() {
    for (const btn of filterButtons) {
      const active = btn.dataset.contentFilter === activeCatalogFilter;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
  }

  function getFilteredCatalogItems(catalog) {
    if (!catalog) return [];
    if (activeCatalogFilter === "planos") return catalog.planos;
    if (activeCatalogFilter === "documentos") return catalog.documentos;
    return catalog.all;
  }

  function setCatalogFilter(filter = "all") {
    const normalized = filter === "planos" || filter === "documentos" ? filter : "all";
    activeCatalogFilter = normalized;
    syncFilterButtons();

    clearActivePdfViewer();
    if (contentItems) contentItems.hidden = false;

    if (unifiedCatalogCache && currentSection === "documentacion") {
      const items = getFilteredCatalogItems(unifiedCatalogCache);
      if (activeCarousel) {
        activeCarousel.setItems(items);
      } else {
        renderCarousel(items);
      }
    }
  }

  filterButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      setCatalogFilter(btn.dataset.contentFilter || "all");
    });
  });

  function showSection(rawSection) {
    let normalizedSection = rawSection;
      if (rawSection === "planos") {
      normalizedSection = "documentacion";
      activeCatalogFilter = "planos";
    } else if (rawSection === "documentos") {
      normalizedSection = "documentacion";
      activeCatalogFilter = "documentos";
    } else if (!speckleEntryByTab.has(rawSection) && rawSection !== "subir" && rawSection !== "documentacion") {
      normalizedSection = "speckle-1";
    } else if (rawSection === "documentacion" && currentSection !== "documentacion") {
      // Al entrar desde la pestaña principal se muestran los 14 elementos juntos ("Todos")
      activeCatalogFilter = "all";
    }

    syncFilterButtons();
    currentSection = normalizedSection;
    if (currentSection === "subir" || currentSection === "documentacion") setSpecklePanelOpen(false);
    syncTabsAria(currentSection);

    const isCarouselView = currentSection === "documentacion";
    const isModelTab = currentSection.startsWith("speckle-");
    const isUploadTab = currentSection === "subir";

    clearActivePdfViewer();
    if (imageViewer?.open) {
      imageViewer.close();
    }
    if (viewportDropOverlay) {
      viewportDropOverlay.hidden = true;
    }

    // Conservar #scene montado y renderizando en "Modelo" y "Subir modelo" sin destruir WebGL
    if (scene) {
      scene.hidden = isCarouselView || isUploadTab;
      scene.setAttribute("aria-hidden", String(isCarouselView));
    }
    if (viewportHud) {
      viewportHud.hidden = !isModelTab;
    }
    if (uploadSection) {
      uploadSection.hidden = !isUploadTab;
    }
    if (contentSection) {
      contentSection.hidden = !isCarouselView;
    }

    // Modo de gestos: carrusel documental o exploración 3D.
    syncGuideGroups(isCarouselView ? "carousel" : "model");

    onSectionChange(currentSection);

    if (!isCarouselView) {
      if (activeCarousel) {
        activeCarousel.destroy();
        activeCarousel = null;
      }
      if (isUploadTab && uploadTitle) {
        scrambleText(uploadTitle, "Subir Modelo 3D", 380);
      } else if (isModelTab && appHeading) {
        scrambleText(appHeading, "Centro Comunitario San Luis", 350);
      }
      onReturnToModel();
      return;
    }

    if (contentTitle) {
      scrambleText(contentTitle, "Planos y Documentos", 400);
    }

    if (contentItems) {
      contentItems.hidden = false;
      contentItems.replaceChildren();
      const loadingMsg = document.createElement("p");
      loadingMsg.className = "empty-state";
      loadingMsg.textContent = "Cargando planos y documentos…";
      contentItems.appendChild(loadingMsg);
    }

    loadUnifiedCatalog()
      .then((catalog) => {
        if (currentSection !== "documentacion") return;
        renderCarousel(getFilteredCatalogItems(catalog));
      })
      .catch((err) => {
        console.error("Error al cargar catálogo de planos y documentos:", err);
        if (currentSection !== "documentacion") return;
        renderEmpty("Aún no hay planos ni documentos disponibles");
      });
  }

  function renderEmpty(message) {
    if (!contentItems) return;
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = message;
    contentItems.replaceChildren(empty);
  }

  function renderCarousel(items) {
    if (!contentItems) return;
    contentItems.hidden = false;
    clearActivePdfViewer();

    if (activeCarousel) {
      activeCarousel.destroy();
      activeCarousel = null;
    }

    if (!items.length) {
      renderEmpty("No hay elementos disponibles en este filtro");
      return;
    }

    activeCarousel = createCarousel(contentItems, items, {
      ariaLabel: "Carrusel de planos y documentos",
      onOpen: (item) => {
        const itemIsPlans = Boolean(item.isPlans);
        const isPdf = item.tipo === "pdf" || (!item.tipo && item.archivo?.toLowerCase().endsWith(".pdf"));
        if (isPdf) {
          openPdfViewer(item, itemIsPlans);
        } else {
          openImageViewer(item, itemIsPlans);
        }
      }
    });
  }

  function openImageViewer(item, isPlans = true) {
    if (!imageViewer || !item) return;
    const resolvedIsPlans = typeof item.isPlans === "boolean" ? item.isPlans : Boolean(isPlans);
    const rawFile = item.archivo || "";
    const localPath = item.url || resolveContentFileUrl(resolvedIsPlans, rawFile);

    clearActivePdfViewer();
    clearActiveDetailPanZoom();

    if (imageViewerTitle) {
      imageViewerTitle.textContent = item.titulo || "Plano";
    }

    const img = imageViewer.querySelector("img");
    imageViewer.showModal();

    activeDetailPanZoom = createDetailPanZoom({
      viewport: imageViewerViewport,
      content: imageViewerContent,
      zoomLabel: imageZoomLevel,
      alignTopOnOverflow: false
    });

    const fitImageToViewport = () => {
      if (!img || !imageViewerViewport || !activeDetailPanZoom) return;
      const vw = imageViewerViewport.clientWidth || 1;
      const vh = imageViewerViewport.clientHeight || 1;
      const natW = img.naturalWidth || vw;
      const natH = img.naturalHeight || vh;
      const fitScale = Math.min(vw / natW, vh / natH);
      const baseW = Math.max(1, Math.round(natW * fitScale));
      const baseH = Math.max(1, Math.round(natH * fitScale));
      img.style.width = `${baseW}px`;
      img.style.height = `${baseH}px`;
      activeDetailPanZoom.setBaseSize(baseW, baseH);
      activeDetailPanZoom.reset();
    };

    if (img) {
      img.style.width = "";
      img.style.height = "";
      img.alt = item.titulo || "Plano";
      img.onload = () => fitImageToViewport();
      img.src = localPath;
      if (img.complete && img.naturalWidth > 0) {
        fitImageToViewport();
      }
    }

    syncDetailModeUI(true);
  }

  function openPdfViewer(item, isPlans = false) {
    if (!contentSection || !contentItems || !item) return;
    clearActivePdfViewer();
    if (imageViewer?.open) {
      imageViewer.close();
    }

    const resolvedIsPlans = typeof item.isPlans === "boolean" ? item.isPlans : Boolean(isPlans);
    const rawFile = item.archivo || "";
    const localPath = item.url || resolveContentFileUrl(resolvedIsPlans, rawFile);
    const sizeStr = Number.isFinite(item.tamanoMB)
      ? `${item.tamanoMB.toFixed(1)} MB`
      : (item.tamanoMB ? `${item.tamanoMB} MB` : "");

    const container = document.createElement("div");
    container.className = "pdf-viewer-container";

    const toolbar = document.createElement("div");
    toolbar.className = "pdf-viewer-toolbar";

    const leftGroup = document.createElement("div");
    leftGroup.className = "pdf-viewer-info";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "button button-light";
    backBtn.textContent = "← Volver al carrusel";
    backBtn.addEventListener("click", () => closeDetail());

    const docHeading = document.createElement("h3");
    docHeading.className = "pdf-viewer-title";
    docHeading.textContent = item.titulo;

    leftGroup.append(backBtn, docHeading);

    const zoomControls = document.createElement("div");
    zoomControls.className = "detail-zoom-controls";
    zoomControls.setAttribute("role", "group");
    zoomControls.setAttribute("aria-label", "Controles de zoom");

    const zoomOutBtn = document.createElement("button");
    zoomOutBtn.type = "button";
    zoomOutBtn.className = "button button-light button-sm";
    zoomOutBtn.setAttribute("aria-label", "Alejar");
    zoomOutBtn.textContent = "−";

    const zoomLevel = document.createElement("span");
    zoomLevel.className = "detail-zoom-level";
    zoomLevel.textContent = "100%";

    const zoomInBtn = document.createElement("button");
    zoomInBtn.type = "button";
    zoomInBtn.className = "button button-light button-sm";
    zoomInBtn.setAttribute("aria-label", "Acercar");
    zoomInBtn.textContent = "+";

    const zoomResetBtn = document.createElement("button");
    zoomResetBtn.type = "button";
    zoomResetBtn.className = "button button-light button-sm";
    zoomResetBtn.textContent = "Ajustar";

    zoomControls.append(zoomOutBtn, zoomLevel, zoomInBtn, zoomResetBtn);

    const rightGroup = document.createElement("div");
    rightGroup.className = "pdf-viewer-actions";

    if (sizeStr) {
      const sizeBadge = document.createElement("span");
      sizeBadge.className = "card-badge badge-pdf";
      sizeBadge.textContent = sizeStr;
      rightGroup.appendChild(sizeBadge);
    }

    const openNewTabLink = document.createElement("a");
    openNewTabLink.href = localPath;
    openNewTabLink.target = "_blank";
    openNewTabLink.rel = "noopener";
    openNewTabLink.className = "button button-primary";
    openNewTabLink.textContent = "Abrir en pestaña nueva";
    rightGroup.append(zoomControls, openNewTabLink);

    toolbar.append(leftGroup, rightGroup);

    const viewport = document.createElement("div");
    viewport.className = "detail-panzoom-viewport";

    const pagesStage = document.createElement("div");
    pagesStage.className = "detail-panzoom-content pdf-pages-stage";

    const loadingNotice = document.createElement("p");
    loadingNotice.className = "pdf-loading-state";
    loadingNotice.textContent = "Cargando documento PDF…";

    viewport.append(pagesStage, loadingNotice);
    container.append(toolbar, viewport);
    contentItems.hidden = true;
    contentSection.appendChild(container);
    activePdfViewer = container;

    activeDetailPanZoom = createDetailPanZoom({
      viewport,
      content: pagesStage,
      zoomLabel: zoomLevel,
      alignTopOnOverflow: true
    });

    zoomInBtn.addEventListener("click", () => activeDetailPanZoom?.zoomBy?.(1.25, 0.5, 0.5));
    zoomOutBtn.addEventListener("click", () => activeDetailPanZoom?.zoomBy?.(0.8, 0.5, 0.5));
    zoomResetBtn.addEventListener("click", () => activeDetailPanZoom?.reset?.());

    syncDetailModeUI(true);

    let cancelled = false;
    let loadingTask = null;
    activePdfCancel = () => {
      cancelled = true;
      try {
        loadingTask?.destroy?.();
      } catch {
        // Ignorar errores al cancelar carga PDF
      }
    };

    (async () => {
      try {
        const pdfjsLib = await getPdfJs();
        if (cancelled || activePdfViewer !== container) return;

        loadingTask = pdfjsLib.getDocument({ url: localPath });
        const pdfDoc = await loadingTask.promise;
        if (cancelled || activePdfViewer !== container) {
          pdfDoc?.destroy?.();
          return;
        }

        loadingNotice.remove();
        const targetDisplayWidth = Math.max(320, Math.min((viewport.clientWidth || 900) - 32, 920));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderMultiplier = dpr * 1.5;

        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
          if (cancelled || activePdfViewer !== container) break;

          const page = await pdfDoc.getPage(pageNum);
          if (cancelled || activePdfViewer !== container) break;

          const baseViewport = page.getViewport({ scale: 1 });
          const displayScale = targetDisplayWidth / baseViewport.width;
          const cssViewport = page.getViewport({ scale: displayScale });
          const renderViewport = page.getViewport({ scale: displayScale * renderMultiplier });

          const canvas = document.createElement("canvas");
          canvas.className = "pdf-page-canvas";
          canvas.width = Math.max(1, Math.floor(renderViewport.width));
          canvas.height = Math.max(1, Math.floor(renderViewport.height));
          canvas.style.width = `${Math.round(cssViewport.width)}px`;
          canvas.style.height = `${Math.round(cssViewport.height)}px`;

          const ctx = canvas.getContext("2d", { alpha: false });
          pagesStage.appendChild(canvas);
          await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;

          if (cancelled || activePdfViewer !== container) break;

          if (pageNum === 1) {
            activeDetailPanZoom?.reset?.();
          } else {
            activeDetailPanZoom?.refreshBounds?.();
          }
        }
      } catch (err) {
        if (cancelled || activePdfViewer !== container) return;
        console.error("Error al renderizar PDF con pdf.js:", err);
        clearActiveDetailPanZoom();
        viewport.remove();
        const missingMsg = document.createElement("p");
        missingMsg.className = "empty-state";
        missingMsg.textContent = `⚠ El archivo "${rawFile}" no está disponible localmente.`;
        container.appendChild(missingMsg);
      }
    })();
  }

  // =========================================================================
  // Asignación de eventos en botones del DOM
  // =========================================================================
  if (closeContentBtn) {
    closeContentBtn.addEventListener("click", () => {
      activateTab("speckle-1");
    });
  }

  if (resetCameraBtn) {
    resetCameraBtn.addEventListener("click", onResetCamera);
  }

  let currentIdleSeconds = normalizeIdleSeconds(idleSeconds);
  let lastEnabledIdleSeconds = currentIdleSeconds > 0 ? currentIdleSeconds : IDLE_SECONDS_DEFAULT;

  function syncIdleControls(sec, { updateInputValue = true } = {}) {
    currentIdleSeconds = normalizeIdleSeconds(sec);
    const enabled = currentIdleSeconds > 0;
    if (enabled) lastEnabledIdleSeconds = currentIdleSeconds;
    if (idleAutoCheckbox) idleAutoCheckbox.checked = enabled;
    if (idleSecondsInput && updateInputValue) idleSecondsInput.value = String(currentIdleSeconds);
    if (idleTimerControl) idleTimerControl.classList.toggle("is-disabled", !enabled);
    if (guideIdleSeconds) guideIdleSeconds.textContent = enabled ? String(currentIdleSeconds) : "0";
  }

  syncIdleControls(currentIdleSeconds);

  const normalizeSensitivityValue = (value) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return 1;
    return Math.round(Math.min(3, Math.max(0.2, number)) * 10) / 10;
  };
  let currentSensitivity = { zoom: 1, pan: 1, rotation: 1 };

  function setSensitivity(config = {}, { notify = false } = {}) {
    for (const key of Object.keys(currentSensitivity)) {
      const value = normalizeSensitivityValue(config?.[key] ?? currentSensitivity[key]);
      currentSensitivity[key] = value;
      if (sensitivityInputs[key]) sensitivityInputs[key].value = String(value);
      if (sensitivityValues[key]) sensitivityValues[key].textContent = `${value.toFixed(1)}×`;
    }
    if (notify) onSensitivityChange({ ...currentSensitivity });
  }

  function setSensitivityPanelOpen(open) {
    if (!sensitivityPanel || !sensitivityToggle) return;
    if (open && isSpecklePanelOpen) setSpecklePanelOpen(false);
    sensitivityPanel.hidden = !open;
    sensitivityToggle.setAttribute("aria-expanded", String(open));
  }

  setSensitivity(sensitivity);
  for (const [key, input] of Object.entries(sensitivityInputs)) {
    input?.addEventListener("input", () => {
      setSensitivity({ [key]: input.value }, { notify: true });
    });
  }
  sensitivityReset?.addEventListener("click", () => {
    setSensitivity({ zoom: 1, pan: 1, rotation: 1 }, { notify: true });
  });
  sensitivityToggle?.addEventListener("click", () => {
    setSensitivityPanelOpen(sensitivityPanel?.hidden ?? true);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!sensitivityControl?.contains(event.target)) setSensitivityPanelOpen(false);
    if (!speckleControl?.contains(event.target)) setSpecklePanelOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isSpecklePanelOpen) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setSpecklePanelOpen(false);
      specklePanelToggle?.focus();
      return;
    }
    if (event.key === "Escape" && sensitivityPanel && !sensitivityPanel.hidden) {
      setSensitivityPanelOpen(false);
      sensitivityToggle?.focus();
      event.stopPropagation();
      event.stopImmediatePropagation();
    }
  });

  idleAutoCheckbox?.addEventListener("change", () => {
    const next = idleAutoCheckbox.checked ? lastEnabledIdleSeconds : 0;
    const applied = onIdleSecondsChange(next);
    syncIdleControls(Number.isFinite(applied) ? applied : next);
  });

  function commitIdleSeconds() {
    const raw = idleSecondsInput?.value.trim() ?? "";
    const parsed = raw === "" ? lastEnabledIdleSeconds : normalizeIdleSeconds(raw.replace(",", "."));
    const applied = onIdleSecondsChange(parsed);
    syncIdleControls(Number.isFinite(applied) ? applied : parsed);
  }

  idleSecondsInput?.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      commitIdleSeconds();
      idleSecondsInput.blur();
    }
  });
  idleSecondsInput?.addEventListener("blur", commitIdleSeconds);

  if (startCameraBtn) {
    startCameraBtn.addEventListener("click", async () => {
      if (cameraError) cameraError.hidden = true;
      try {
        await onStartCamera();
      } catch (error) {
        showError(error?.message);
      }
    });
  }

  cameraDeviceSelect?.addEventListener("change", () => {
    onSelectCameraDevice(cameraDeviceSelect.value);
  });
  refreshCamerasBtn?.addEventListener("click", () => {
    onRefreshCameras();
  });

  if (imageViewer) {
    const viewerClose = imageViewer.querySelector(".viewer-close");
    if (viewerClose) {
      viewerClose.addEventListener("click", () => imageViewer.close());
    }
    imageZoomInBtn?.addEventListener("click", () => activeDetailPanZoom?.zoomBy?.(1.25, 0.5, 0.5));
    imageZoomOutBtn?.addEventListener("click", () => activeDetailPanZoom?.zoomBy?.(0.8, 0.5, 0.5));
    imageZoomResetBtn?.addEventListener("click", () => activeDetailPanZoom?.reset?.());
    imageViewer.addEventListener("close", () => {
      clearActiveDetailPanZoom();
      syncDetailModeUI(false);
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && activePdfViewer && !imageViewer?.open) {
      e.preventDefault();
      closeDetail();
    }
  });

  webcam?.addEventListener("error", () => {
    if (webcam.srcObject) {
      showError();
    }
  });

  return {
    setSensitivity: (config) => setSensitivity(config),
    getSensitivity: () => ({ ...currentSensitivity }),
    setActiveModel,
    setModels,
    getModels: () => [],
    setSessionUploads,
    setLoading,
    setSpeckleStatus,
    setHandStatus,
    setCameraActive,
    setCameraLoading,
    setCameraDevices,
    setCameraRefreshLoading,
    showError,
    clearError,
    showUploadFeedback,
    clearUploadFeedback,
    showSection,
    getSection: () => currentSection,
    setCatalogFilter,
    getCarousel: () => activeCarousel,
    openImageViewer,
    openPdfViewer,
    closeDetail,
    panDetail: (dx, dy) => activeDetailPanZoom?.panByFraction?.(dx, dy),
    zoomDetail: (factor, cx, cy) => activeDetailPanZoom?.zoomBy?.(factor, cx, cy),
    nextCarousel: () => activeCarousel?.next?.(),
    prevCarousel: () => activeCarousel?.prev?.(),
    openCurrentCarousel: () => activeCarousel?.openCurrent?.(),
    isDetailOpen: () => Boolean(activePdfViewer || imageViewer?.open),
    getMode: () => {
      if (activePdfViewer || imageViewer?.open) return "detail";
      return currentSection === "documentacion" ? "carousel" : "model";
    }
  };
}
