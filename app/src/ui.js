/**
 * ui.js — Gestión de interfaz en pestañas accesibles, subida de modelos en sesión,
 * estados de visión por computadora y carrusel 3D unificado de Planos y Documentos.
 */

import { createCarousel } from "./carousel.js";
import { createAsciiLogo, formatAsciiProgressBar, scrambleText } from "./ascii-fx.js";
import { resolvePublicAssetUrl, resolveContentFileUrl } from "./model-loader.js";
import { parseSpeckleUrl } from "./speckle-loader.js";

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
  "two-hands": "2 manos · separar acerca, juntar aleja",
  rotating: "Mano abierta · rotando",
  panning: "Puño · desplazando",
  zooming: "2 manos · separar acerca, juntar aleja",
  carousel: "Control gestual en carrusel activo",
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
  onResetCamera = () => {},
  onReturnToModel = () => {},
  onSectionChange = () => {},
  onLoadSpeckle = () => {},
  speckleModels = [],
  onLoadManualModel = () => {}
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

  // Barra de estado y panel de cámara
  const status = document.getElementById("status");
  const cameraError = document.getElementById("camera-error");
  const webcam = document.getElementById("webcam");
  const webcamContainer = document.querySelector(".webcam-container");
  const gestureGuide = document.getElementById("gesture-guide");
  const guideModeTag = document.getElementById("guide-mode-tag");
  const modelGuideGroup = document.querySelector('[data-guide-group="model"]');
  const carouselGuideGroup = document.querySelector('[data-guide-group="carousel"]');
  const startCameraBtn = document.getElementById("start-camera");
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
    const entry = speckleEntryByTab.get(currentSection);
    if (currentSpeckleUrl) onLoadSpeckle(currentSpeckleUrl, { checkUpdate: true, tabKey: entry?.key });
  });
  speckleManualButton?.addEventListener("click", () => { showSection("subir"); onLoadManualModel(); });

  function setSpeckleStatus({ source, versionId, updatedAt, state = "idle", message = "", progress } = {}) {
    const sourceLabels = { live: "En vivo", cache: "Copia local (sin conexión)", bundled: "Copia empaquetada" };
    currentSpeckleVersion = versionId || currentSpeckleVersion;
    if (speckleStatusText) {
      const date = updatedAt ? new Date(updatedAt).toLocaleString("es-MX") : "";
      speckleStatusText.textContent = message || [sourceLabels[source], versionId && `Versión ${versionId}`, date && `Actualizada: ${date}`].filter(Boolean).join(" · ") || "Sin modelo Speckle cargado.";
      speckleStatusText.dataset.state = state;
    }
    if (speckleProgress) {
      speckleProgress.hidden = state !== "loading";
      if (Number.isFinite(progress)) speckleProgress.value = Math.max(0, Math.min(1, progress));
      else if (state === "loading") speckleProgress.removeAttribute("value");
    }
    if (speckleUpdateButton) speckleUpdateButton.disabled = !currentSpeckleUrl || state === "loading";
    if (speckleManualButton) speckleManualButton.hidden = !["error", "unavailable"].includes(state);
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
  function clearActivePdfViewer() {
    if (activePdfViewer) {
      activePdfViewer.remove();
      activePdfViewer = null;
    }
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
    syncTabsAria(currentSection);

    const isCarouselView = currentSection === "documentacion";
    const isModelTab = currentSection.startsWith("speckle-");
    const isUploadTab = currentSection === "subir";

    clearActivePdfViewer();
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
    if (guideModeTag) {
      guideModeTag.textContent = isCarouselView ? "MODO CARRUSEL" : "MODO 3D";
    }
    if (modelGuideGroup) modelGuideGroup.hidden = isCarouselView;
    if (carouselGuideGroup) carouselGuideGroup.hidden = !isCarouselView;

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

    const img = imageViewer.querySelector("img");
    if (img) {
      img.src = localPath;
      img.alt = item.titulo || "Plano";
    }
    imageViewer.showModal();
  }

  function openPdfViewer(item, isPlans = false) {
    if (!contentSection || !contentItems || !item) return;
    clearActivePdfViewer();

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
    backBtn.innerHTML = `← Volver al carrusel`;
    backBtn.addEventListener("click", () => {
      clearActivePdfViewer();
      contentItems.hidden = false;
    });

    const docHeading = document.createElement("h3");
    docHeading.className = "pdf-viewer-title";
    docHeading.textContent = item.titulo;

    leftGroup.append(backBtn, docHeading);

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
    rightGroup.appendChild(openNewTabLink);

    toolbar.append(leftGroup, rightGroup);

    const iframe = document.createElement("iframe");
    iframe.className = "document-frame";
    iframe.src = localPath;
    iframe.title = item.titulo;

    container.append(toolbar, iframe);
    contentItems.hidden = true;
    contentSection.appendChild(container);
    activePdfViewer = container;

    // Evitar que un archivo PDF ausente cargue index.html recursivamente en Vite SPA fallback
    fetch(localPath, { method: "HEAD" })
      .then((res) => {
        if (activePdfViewer !== container) return;
        const contentType = res.headers?.get?.("content-type") || "";
        if (!res.ok || contentType.includes("text/html")) {
          iframe.src = "about:blank";
          iframe.remove();
          const missingMsg = document.createElement("p");
          missingMsg.className = "empty-state";
          missingMsg.textContent = `⚠ El archivo "${rawFile}" no está disponible localmente.`;
          container.appendChild(missingMsg);
        }
      })
      .catch(() => {
        // Ignorar si el protocolo no admite HEAD
      });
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

  if (imageViewer) {
    const viewerClose = imageViewer.querySelector(".viewer-close");
    if (viewerClose) {
      viewerClose.addEventListener("click", () => imageViewer.close());
    }
  }

  webcam?.addEventListener("error", () => {
    if (webcam.srcObject) {
      showError();
    }
  });

  return {
    setActiveModel,
    setModels,
    getModels: () => [],
    setSessionUploads,
    setLoading,
    setSpeckleStatus,
    setHandStatus,
    setCameraActive,
    setCameraLoading,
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
    nextCarousel: () => activeCarousel?.next?.(),
    prevCarousel: () => activeCarousel?.prev?.(),
    openCurrentCarousel: () => activeCarousel?.openCurrent?.(),
    isDetailOpen: () => Boolean(activePdfViewer || imageViewer?.open),
    getMode: () => (currentSection === "documentacion" ? "carousel" : "model")
  };
}
