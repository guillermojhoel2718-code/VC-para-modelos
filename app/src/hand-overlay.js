/**
 * @file hand-overlay.js
 * Visualización en canvas 2D de landmarks (21 puntos) y conexiones óseas de manos
 * detectadas por MediaPipe, con color diferenciado por mano y etiqueta del gesto activo.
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
        // Mano 1: Cyan / Celeste vibrante
        stroke: "rgba(56, 189, 248, 0.9)",
        joint: "#38bdf8",
        jointCore: "#f0f9ff",
        badgeBg: "rgba(15, 23, 42, 0.88)",
        badgeBorder: "#38bdf8",
        badgeText: "#38bdf8"
    },
    {
        // Mano 2: Ámbar / Dorado cálido
        stroke: "rgba(251, 191, 36, 0.9)",
        joint: "#fbbf24",
        jointCore: "#fffbeb",
        badgeBg: "rgba(15, 23, 42, 0.88)",
        badgeBorder: "#fbbf24",
        badgeText: "#fbbf24"
    }
];

const GESTURE_LABELS = {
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
     * Dibuja los landmarks, conexiones y etiquetas de gesto de las manos detectadas.
     * @param {Object} params
     * @param {Array<Array<{x: number, y: number, z?: number}>>} params.hands
     * @param {string} params.mode - "no-hand" | "one-hand" | "two-hands"
     */
    function draw({ hands = [], mode = "no-hand" } = {}) {
        if (!ctx || !canvas) return;
        clear();

        if (!Array.isArray(hands) || hands.length === 0) return;

        const width = canvas.width;
        const height = canvas.height;
        if (!width || !height) return;

        const cssMirrored = isCanvasCssMirrored(canvas);
        const gestureText = GESTURE_LABELS[mode] || null;

        hands.forEach((landmarks, handIndex) => {
            if (!Array.isArray(landmarks) || landmarks.length < 21) return;

            const theme = HAND_THEMES[handIndex % HAND_THEMES.length];

            // Mapeo de coordenadas normalizadas (0..1) a píxeles en canvas.
            // Si el canvas no está espejado por CSS, invertimos X en píxeles
            // para que coincida visualmente con el video espejado (#webcam scaleX(-1)).
            const points = landmarks.map((pt) => {
                const normX = cssMirrored ? pt.x : 1 - pt.x;
                return {
                    x: normX * width,
                    y: pt.y * height
                };
            });

            // 1. Dibujar conexiones óseas
            ctx.save();
            ctx.beginPath();
            ctx.lineWidth = 2.5;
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

            // 2. Dibujar nodos / landmarks
            points.forEach((pt, idx) => {
                const isImportant = idx === 0 || idx === 4 || idx === 8 || idx === 12 || idx === 16 || idx === 20;
                const radius = isImportant ? 4.5 : 3;

                ctx.save();
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
                ctx.fillStyle = theme.joint;
                ctx.fill();

                ctx.beginPath();
                ctx.arc(pt.x, pt.y, radius * 0.45, 0, Math.PI * 2);
                ctx.fillStyle = theme.jointCore;
                ctx.fill();
                ctx.restore();
            });

            // 3. Dibujar etiqueta del gesto activo sobre la mano
            if (gestureText) {
                // Posicionar la etiqueta cerca de la muñeca o del punto superior de la mano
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

                // Si el canvas tiene CSS scaleX(-1), volteamos el contexto alrededor
                // del centro de la etiqueta para que el texto sea perfectamente legible (no invertido)
                if (cssMirrored) {
                    ctx.translate(badgeX, badgeY);
                    ctx.scale(-1, 1);
                    ctx.translate(-badgeX, -badgeY);
                }

                // Fondo de la píldora
                ctx.beginPath();
                const rx = badgeX - badgeWidth / 2;
                const ry = badgeY - badgeHeight / 2;
                const r = badgeHeight / 2;
                ctx.roundRect(rx, ry, badgeWidth, badgeHeight, r);
                ctx.fillStyle = theme.badgeBg;
                ctx.fill();
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = theme.badgeBorder;
                ctx.stroke();

                // Texto del gesto
                ctx.fillStyle = theme.badgeText;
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
