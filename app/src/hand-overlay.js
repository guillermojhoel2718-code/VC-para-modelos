/**
 * @file hand-overlay.js
 * Visualización en canvas 2D de landmarks (21 puntos), conexiones óseas de la mano,
 * resaltado específico para pulgar e índice, línea conectora de pellizco con intensidad
 * dinámica (verde neón #39ff88) y etiqueta del gesto activo.
 */

export const HAND_CONNECTIONS = Object.freeze([
    // Pulgar
    [0, 1], [1, 2], [2, 3], [3, 4],
    // Índice
    [0, 5], [5, 6], [6, 7], [7, 8],
    // Medio
    [9, 10], [10, 11], [11, 12],
    // Anular
    [13, 14], [14, 15], [15, 16],
    // Meñique
    [0, 17], [17, 18], [18, 19], [19, 20],
    // Base de palma / nudillos
    [5, 9], [9, 13], [13, 17]
]);

const HAND_THEMES = [
    {
        // Mano principal: Cyan / Celeste vibrante
        stroke: "rgba(56, 189, 248, 0.85)",
        joint: "#38bdf8",
        jointCore: "#f0f9ff",
        badgeBg: "rgba(15, 23, 42, 0.90)",
        badgeBorder: "#38bdf8",
        badgeText: "#38bdf8"
    },
    {
        // Respaldo por si se visualiza otra mano
        stroke: "rgba(251, 191, 36, 0.85)",
        joint: "#fbbf24",
        jointCore: "#fffbeb",
        badgeBg: "rgba(15, 23, 42, 0.90)",
        badgeBorder: "#fbbf24",
        badgeText: "#fbbf24"
    }
];

const GESTURE_LABELS = {
    rotating: "Rotar",
    zooming: "Zoom",
    carousel: "Carrusel",
    "one-hand": "Rotar",
    "two-hands": "Zoom"
};

/**
 * Determina si el canvas tiene aplicado un reflejo horizontal vía CSS (scaleX(-1)).
 * @param {HTMLCanvasElement} canvas
 * @returns {boolean}
 */
function isCanvasCssMirrored(canvas) {
    if (typeof window === "undefined" || !canvas) return false;
    const style = window.getComputedStyle?.(canvas);
    if (!style) return false;
    const tr = style.transform || "";
    return tr !== "none" && (tr.includes("matrix(-1") || tr.includes("scaleX(-1)"));
}

/**
 * Crea el controlador del overlay visual sobre el canvas.
 * @param {HTMLCanvasElement|null} canvas
 * @param {HTMLVideoElement|null} video
 */
export function createHandOverlay(canvas, video) {
    if (!canvas) {
        return {
            resize() {},
            draw() {},
            clear() {},
            dispose() {}
        };
    }

    const ctx = canvas.getContext("2d");

    function resize() {
        if (!canvas || !video) return;
        const width = video.videoWidth || 640;
        const height = video.videoHeight || 480;
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
    }

    function clear() {
        if (!ctx || !canvas) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    /**
     * Dibuja landmarks, esqueleto, indicador de pellizco entre pulgar e índice y badge.
     * @param {Object} params
     * @param {Array<Array<{x: number, y: number, z?: number}>>} params.hands
     * @param {string} params.mode - "no-hand" | "rotating" | "zooming" | "carousel" | "one-hand" | "two-hands"
     * @param {number} [params.pinchRatio=1.0] - Distancia pulgar-índice normalizada
     */
    function draw({ hands = [], mode = "no-hand", pinchRatio = 1.0 } = {}) {
        if (!ctx || !canvas) return;
        clear();

        if (!Array.isArray(hands) || hands.length === 0) return;

        const width = canvas.width;
        const height = canvas.height;
        if (!width || !height) return;

        const cssMirrored = isCanvasCssMirrored(canvas);
        const gestureText = GESTURE_LABELS[mode] || null;

        // Calcular factor de intensidad del pellizco: 0 (abierto/tenue) a 1 (cerrado/neón brillante)
        // Rango de transición: entre 0.62 (abierto) y 0.42 (cerrado)
        const safePinch = Number.isFinite(pinchRatio) ? pinchRatio : 1.0;
        const pinchFactor = Math.max(0, Math.min(1, (0.62 - safePinch) / (0.62 - 0.42)));

        hands.forEach((landmarks, handIndex) => {
            if (!Array.isArray(landmarks) || landmarks.length < 21) return;

            const theme = HAND_THEMES[handIndex % HAND_THEMES.length];

            // Mapeo a píxeles. Si el canvas no está espejado por CSS, invertimos X en píxeles.
            const points = landmarks.map((pt) => {
                const normX = cssMirrored ? pt.x : 1 - pt.x;
                return {
                    x: normX * width,
                    y: pt.y * height
                };
            });

            // 1. Conexiones óseas base
            ctx.save();
            ctx.beginPath();
            ctx.lineWidth = 2.2;
            ctx.strokeStyle = theme.stroke;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";

            for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
                const p1 = points[startIdx];
                const p2 = points[endIdx];
                if (p1 && p2) {
                    ctx.moveTo(p1.x, p1.y);
                    ctx.lineTo(p2.x, p2.y);
                }
            }
            ctx.stroke();
            ctx.restore();

            // 2. Línea de pellizco entre pulgar (4) e índice (8)
            const thumbTip = points[4];
            const indexTip = points[8];
            if (thumbTip && indexTip) {
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(thumbTip.x, thumbTip.y);
                ctx.lineTo(indexTip.x, indexTip.y);

                const lineAlpha = (0.22 + 0.78 * pinchFactor).toFixed(2);
                ctx.strokeStyle = `rgba(57, 255, 136, ${lineAlpha})`;
                ctx.lineWidth = 1.8 + 2.4 * pinchFactor;
                ctx.lineCap = "round";

                if (pinchFactor > 0.4) {
                    ctx.shadowColor = "#39ff88";
                    ctx.shadowBlur = 10 * pinchFactor;
                }
                ctx.stroke();
                ctx.restore();
            }

            // 3. Nodos / landmarks con resaltado especial en pulgar (1..4) e índice (5..8)
            points.forEach((pt, idx) => {
                const isThumbTip = idx === 4;
                const isIndexTip = idx === 8;
                const isThumbOrIndex = idx >= 1 && idx <= 8;
                const isJointRoot = idx === 0 || idx === 9 || idx === 13 || idx === 17;

                ctx.save();
                ctx.beginPath();

                if (isThumbTip || isIndexTip) {
                    // Puntas de pellizco: resaltadas con paleta verde neón #39ff88
                    const tipRadius = 4.5 + 2.5 * pinchFactor;
                    ctx.arc(pt.x, pt.y, tipRadius, 0, Math.PI * 2);
                    const tipAlpha = (0.45 + 0.55 * pinchFactor).toFixed(2);
                    ctx.fillStyle = `rgba(57, 255, 136, ${tipAlpha})`;
                    if (pinchFactor > 0.3) {
                        ctx.shadowColor = "#39ff88";
                        ctx.shadowBlur = 8 * pinchFactor;
                    }
                    ctx.fill();

                    // Núcleo blanco
                    ctx.beginPath();
                    ctx.arc(pt.x, pt.y, 2.2, 0, Math.PI * 2);
                    ctx.fillStyle = "#ffffff";
                    ctx.fill();
                } else if (isThumbOrIndex) {
                    // Falanges de dedos activos
                    ctx.arc(pt.x, pt.y, 3.5, 0, Math.PI * 2);
                    ctx.fillStyle = "#38bdf8";
                    ctx.fill();

                    ctx.beginPath();
                    ctx.arc(pt.x, pt.y, 1.8, 0, Math.PI * 2);
                    ctx.fillStyle = "#f0f9ff";
                    ctx.fill();
                } else {
                    // Demás puntos
                    const radius = isJointRoot ? 3.5 : 2.5;
                    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
                    ctx.fillStyle = theme.joint;
                    ctx.fill();

                    ctx.beginPath();
                    ctx.arc(pt.x, pt.y, radius * 0.45, 0, Math.PI * 2);
                    ctx.fillStyle = theme.jointCore;
                    ctx.fill();
                }
                ctx.restore();
            });

            // 4. Etiqueta / badge del gesto activo
            if (gestureText) {
                const minY = Math.min(...points.map((p) => p.y));
                const wrist = points[0];
                const badgeX = wrist.x;
                const badgeY = Math.max(22, minY - 18);

                ctx.save();
                ctx.font = "bold 12px system-ui, -apple-system, sans-serif";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";

                const paddingX = 10;
                const paddingY = 4;
                const textMetrics = ctx.measureText(gestureText);
                const badgeWidth = textMetrics.width + paddingX * 2;
                const badgeHeight = 22;

                if (cssMirrored) {
                    ctx.translate(badgeX, badgeY);
                    ctx.scale(-1, 1);
                    ctx.translate(-badgeX, -badgeY);
                }

                ctx.beginPath();
                const rx = badgeX - badgeWidth / 2;
                const ry = badgeY - badgeHeight / 2;
                const r = badgeHeight / 2;
                ctx.roundRect(rx, ry, badgeWidth, badgeHeight, r);

                // Si está en zoom/pellizco activo, usar borde verde neón en el badge
                if (mode === "zooming" || pinchFactor > 0.6) {
                    ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
                    ctx.fill();
                    ctx.lineWidth = 1.8;
                    ctx.strokeStyle = "#39ff88";
                    ctx.stroke();
                    ctx.fillStyle = "#39ff88";
                } else {
                    ctx.fillStyle = theme.badgeBg;
                    ctx.fill();
                    ctx.lineWidth = 1.5;
                    ctx.strokeStyle = theme.badgeBorder;
                    ctx.stroke();
                    ctx.fillStyle = theme.badgeText;
                }

                ctx.fillText(gestureText, badgeX, badgeY);
                ctx.restore();
            }
        });
    }

    function dispose() {
        clear();
    }

    return {
        resize,
        draw,
        clear,
        dispose
    };
}
