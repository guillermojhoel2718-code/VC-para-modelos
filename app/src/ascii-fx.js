/**
 * ascii-fx.js — Efectos visuales ASCII futuristas, sobrios y de alto rendimiento.
 * 
 * Incluye:
 * - createAsciiBackground: Fondo ondulante sutil a ~15 fps para el visor 3D.
 * - createAsciiLogo: Conversión en tiempo real de logo a arte ASCII para pantalla de carga.
 * - formatAsciiProgressBar: Barra de progreso en texto estilo terminal.
 * - scrambleText: Efecto de decodificación de texto para títulos (~400 ms).
 */

const ASCII_RAMP = "  ..::++**##%%@@";
const ASCII_GLYPHS = "0123456789ABCDEF!@#$%&*+-=<>_/:";

/**
 * Crea el fondo ASCII ondulante detrás del modelo 3D.
 * Funciona a ~15 fps, sin consumir CPU en reposo o al cambiar de pestaña.
 */
export function createAsciiBackground(container) {
  if (!container) return null;

  const canvas = document.createElement("canvas");
  canvas.className = "ascii-bg-canvas";
  canvas.setAttribute("aria-hidden", "true");
  container.prepend(canvas);

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return null;

  let animationFrameId = null;
  let lastDrawTime = 0;
  let time = 0;
  let isRunning = false;
  let isPaused = false;
  let width = 0;
  let height = 0;

  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Configuración de cuadrícula monoespaciada
  const CHAR_W = 14;
  const CHAR_H = 18;
  const FPS_INTERVAL = 1000 / 15; // ~66 ms (15 fps)

  function resize() {
    width = container.clientWidth || window.innerWidth;
    height = container.clientHeight || window.innerHeight;
    canvas.width = width;
    canvas.height = height;

    if (prefersReducedMotion.matches) {
      drawStatic();
    }
  }

  function drawWave(t) {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    ctx.font = '12px "Cascadia Mono", Consolas, monospace';
    ctx.textBaseline = "top";

    const cols = Math.ceil(width / CHAR_W);
    const rows = Math.ceil(height / CHAR_H);

    // Color azul principal sutil
    ctx.fillStyle = "rgba(21, 96, 130, 0.32)";

    for (let r = 0; r < rows; r++) {
      const y = r * CHAR_H;
      for (let c = 0; c < cols; c++) {
        // Onda sinusoidal bidimensional suave
        const nx = c * 0.08;
        const ny = r * 0.08;
        const wave = Math.sin(nx + t * 0.8) * Math.cos(ny + t * 0.6) + Math.sin((nx + ny) * 0.5 - t * 0.4);
        
        // Mapear el valor de la onda a un carácter del ramp
        const norm = (wave + 2) / 4; // 0..1
        const charIdx = Math.floor(norm * (ASCII_RAMP.length - 1));
        const char = ASCII_RAMP[Math.max(0, Math.min(ASCII_RAMP.length - 1, charIdx))];

        if (char && char !== " ") {
          ctx.fillText(char, c * CHAR_W, y);
        }
      }
    }
  }

  function drawStatic() {
    if (!ctx) return;
    drawWave(0);
  }

  function tick(timestamp) {
    if (!isRunning || isPaused) return;

    if (timestamp - lastDrawTime >= FPS_INTERVAL) {
      lastDrawTime = timestamp;
      time += 0.04;
      drawWave(time);
    }

    animationFrameId = requestAnimationFrame(tick);
  }

  function start() {
    if (isRunning) return;
    isRunning = true;
    isPaused = false;
    resize();

    if (prefersReducedMotion.matches) {
      drawStatic();
      return;
    }

    lastDrawTime = performance.now();
    animationFrameId = requestAnimationFrame(tick);
  }

  function pause() {
    isPaused = true;
    if (animationFrameId) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
  }

  function resume() {
    if (!isRunning || !isPaused) return;
    if (prefersReducedMotion.matches) {
      drawStatic();
      return;
    }
    isPaused = false;
    lastDrawTime = performance.now();
    animationFrameId = requestAnimationFrame(tick);
  }

  function destroy() {
    pause();
    isRunning = false;
    canvas.remove();
  }

  // Escuchar cambios de preferencia de movimiento
  prefersReducedMotion.addEventListener("change", () => {
    if (prefersReducedMotion.matches) {
      pause();
      drawStatic();
    } else if (isRunning && !isPaused) {
      resume();
    }
  });

  start();

  return {
    canvas,
    resize,
    pause,
    resume,
    start,
    destroy
  };
}

/**
 * Convierte una imagen a arte ASCII muestreando luminancia en un canvas offscreen.
 * Genera un bloque <pre> de texto preformateado.
 */
export async function createAsciiLogo(imgSrc, { targetCols = 36, targetRows = 18 } = {}) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const offscreen = document.createElement("canvas");
      offscreen.width = targetCols;
      offscreen.height = targetRows;
      const oCtx = offscreen.getContext("2d", { willReadFrequently: true });
      if (!oCtx) {
        resolve("");
        return;
      }

      // Fondo transparente o negro
      oCtx.drawImage(img, 0, 0, targetCols, targetRows);
      const imgData = oCtx.getImageData(0, 0, targetCols, targetRows);
      const pixels = imgData.data;

      const DENSE_RAMP = "  ..::--==++**##%%@@";
      let ascii = "";

      for (let y = 0; y < targetRows; y++) {
        let line = "";
        for (let x = 0; x < targetCols; x++) {
          const idx = (y * targetCols + x) * 4;
          const r = pixels[idx];
          const g = pixels[idx + 1];
          const b = pixels[idx + 2];
          const a = pixels[idx + 3] / 255;

          if (a < 0.2) {
            line += " ";
            continue;
          }

          // Luminancia estándar (ITU-R BT.601)
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) * a;
          const rampIdx = Math.floor((lum / 255) * (DENSE_RAMP.length - 1));
          line += DENSE_RAMP[Math.max(0, Math.min(DENSE_RAMP.length - 1, rampIdx))];
        }
        ascii += line + "\n";
      }

      resolve(ascii);
    };

    img.onerror = () => {
      resolve("");
    };

    img.src = imgSrc;
  });
}

/**
 * Genera una barra de progreso de texto tipo [██████░░░░] 62%
 */
export function formatAsciiProgressBar(progress, totalBlocks = 20) {
  if (progress === null || progress === undefined || !Number.isFinite(progress)) {
    // Modo indeterminado / pulsante
    const tick = Math.floor((performance.now() / 150) % totalBlocks);
    let bar = "";
    for (let i = 0; i < totalBlocks; i++) {
      bar += Math.abs(i - tick) <= 2 ? "█" : "░";
    }
    return `[${bar}] <span class="loading-bar-percent">CARGANDO</span>`;
  }

  const clamped = Math.max(0, Math.min(1, progress));
  const percent = Math.round(clamped * 100);
  const filled = Math.round(clamped * totalBlocks);
  const empty = Math.max(0, totalBlocks - filled);
  const bar = "█".repeat(filled) + "░".repeat(empty);

  return `[${bar}] <span class="loading-bar-percent">${String(percent).padStart(3, " ")}%</span>`;
}

/**
 * Efecto de decodificación de texto ("scramble/glitch") progresivo (~400 ms).
 */
const activeScrambles = new WeakMap();

export function scrambleText(element, targetText, duration = 400) {
  if (!element || typeof targetText !== "string") return;

  // Cancelar animación previa si existe en este elemento
  if (activeScrambles.has(element)) {
    cancelAnimationFrame(activeScrambles.get(element));
    activeScrambles.delete(element);
  }

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    element.textContent = targetText;
    return;
  }

  const startTime = performance.now();
  const len = targetText.length;

  function frame(now) {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / duration);
    const resolvedCount = Math.floor(progress * len);

    let output = "";
    for (let i = 0; i < len; i++) {
      if (i < resolvedCount) {
        output += targetText[i];
      } else if (targetText[i] === " " || targetText[i] === "\n") {
        output += targetText[i];
      } else {
        const randIdx = Math.floor(Math.random() * ASCII_GLYPHS.length);
        output += ASCII_GLYPHS[randIdx];
      }
    }

    element.textContent = output;

    if (progress < 1) {
      const frameId = requestAnimationFrame(frame);
      activeScrambles.set(element, frameId);
    } else {
      element.textContent = targetText;
      activeScrambles.delete(element);
    }
  }

  const initialFrameId = requestAnimationFrame(frame);
  activeScrambles.set(element, initialFrameId);
}
