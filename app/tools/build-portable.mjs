import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const appDir = path.resolve(__dirname, "..");
const distDir = path.resolve(appDir, "dist");
const portableDir = path.resolve(appDir, "../portable");
const portableAppDir = path.resolve(portableDir, "app");
const portableNodeDir = path.resolve(portableDir, "node");

const withNode = process.argv.includes("--with-node");

console.log("==================================================");
console.log("  Generador de Paquete Portable - Centro San Luis");
console.log("==================================================");

// 0. Sincronizar contenidos (planos y documentos) de forma tolerante si existe sync-content.mjs
const syncContentPath = path.resolve(appDir, "tools/sync-content.mjs");
if (fs.existsSync(syncContentPath)) {
    console.log("\n[0/5] Sincronizando contenidos con sync-content.mjs...");
    try {
        execSync(`node "${syncContentPath}"`, {
            cwd: appDir,
            stdio: "inherit"
        });
        console.log("  sync-content.mjs finalizado exitosamente.");
    } catch (err) {
        console.warn("  [ADVERTENCIA] Error al ejecutar sync-content.mjs:", err.message);
    }
} else {
    console.log("\n[0/5] sync-content.mjs no presente, continuando con la compilaciÃ³n.");
}

// 1. Ejecutar vite build
console.log("\n[1/5] Ejecutando compilaciÃ³n con Vite...");
execSync("npx vite build", {
    cwd: appDir,
    stdio: "inherit"
});

if (!fs.existsSync(distDir)) {
    console.error("[ERROR] No se encontrÃ³ el directorio dist/ tras la compilaciÃ³n.");
    process.exit(1);
}

// 2. Preparar carpeta portable/app/
console.log("\n[2/5] Copiando dist/ a portable/app/ ...");
if (fs.existsSync(portableAppDir)) {
    fs.rmSync(portableAppDir, { recursive: true, force: true });
}
fs.mkdirSync(portableAppDir, { recursive: true });

// Los modelos de ejemplo y modelos.json ya no forman parte del paquete.
const publicDir = path.resolve(appDir, "public");
const speckleJsonSrc = path.resolve(publicDir, "models/speckle.json");
const speckleDirSrc = path.resolve(publicDir, "models/speckle");
function copyFiles(src, dest) {
    if (!fs.existsSync(src)) return;
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        if (entry.name.startsWith("temp_")) continue;
        const from = path.join(src, entry.name), to = path.join(dest, entry.name);
        if (entry.isDirectory()) { fs.mkdirSync(to, { recursive: true }); copyFiles(from, to); }
        else if (!entry.name.toLowerCase().endsWith(".fbx")) fs.copyFileSync(from, to);
    }
}
copyFiles(distDir, portableAppDir);
if (fs.existsSync(speckleJsonSrc)) {
    const dest = path.resolve(portableAppDir, "models/speckle.json");
    fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(speckleJsonSrc, dest);
}
if (fs.existsSync(speckleDirSrc)) {
    const dest = path.resolve(portableAppDir, "models/speckle");
    fs.mkdirSync(dest, { recursive: true }); copyFiles(speckleDirSrc, dest);
}

console.log("  Archivos copiados a portable/app/ exitosamente.");

// 3. Generar portable/serve.mjs
console.log("\n[3/5] Generando portable/serve.mjs ...");
const serveScriptContent = `import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exec } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 5173;
const HOST = "127.0.0.1";
const STATIC_ROOT = path.resolve(__dirname, "app");

const MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".fbx": "application/octet-stream",
    ".task": "application/octet-stream",
    ".bin": "application/octet-stream",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".ico": "image/x-icon"
};

const server = http.createServer((req, res) => {
    // Cabeceras CORS universales
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "*");

    if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Method Not Allowed");
        return;
    }

    try {
        const parsedUrl = new URL(req.url, \`http://\${HOST}:\${PORT}\`);
        let pathname = parsedUrl.pathname;
        try {
            pathname = decodeURIComponent(pathname);
        } catch {
            // usar pathname tal cual si la secuencia URI no es decodificable
        }

        if (pathname.endsWith("/")) {
            pathname += "index.html";
        }

        let relativePath = pathname;
        while (relativePath.startsWith("/") || relativePath.startsWith("\\\\")) {
            relativePath = relativePath.slice(1);
        }
        const filePath = path.normalize(path.join(STATIC_ROOT, relativePath));

        // ProtecciÃ³n contra path traversal (comparaciÃ³n case-insensitive para Windows)
        if (!filePath.toLowerCase().startsWith(STATIC_ROOT.toLowerCase())) {
            res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Forbidden");
            return;
        }

        fs.stat(filePath, (err, stats) => {
            if (err || !stats.isFile()) {
                res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
                res.end("404 Not Found");
                return;
            }

            const ext = path.extname(filePath).toLowerCase();
            const contentType = MIME_TYPES[ext] || "application/octet-stream";
            const range = req.headers.range;

            // Soporte de solicitudes Range (HTTP 206) para visores de PDF, multimedia y modelos
            if (range) {
                const parts = range.replace(/bytes=/, "").split("-");
                const start = parseInt(parts[0], 10);
                const end = parts[1] ? parseInt(parts[1], 10) : stats.size - 1;

                if (isNaN(start) || isNaN(end) || start >= stats.size || end >= stats.size || start > end) {
                    res.writeHead(416, {
                        "Content-Range": \`bytes */\${stats.size}\`,
                        "Content-Type": "text/plain; charset=utf-8"
                    });
                    res.end("Range Not Satisfiable");
                    return;
                }

                res.writeHead(206, {
                    "Content-Range": \`bytes \${start}-\${end}/\${stats.size}\`,
                    "Accept-Ranges": "bytes",
                    "Content-Length": (end - start) + 1,
                    "Content-Type": contentType,
                    "Cache-Control": "no-cache"
                });

                if (req.method === "HEAD") {
                    res.end();
                    return;
                }

                const stream = fs.createReadStream(filePath, { start, end });
                stream.pipe(res);
                stream.on("error", () => {
                    if (!res.headersSent) {
                        res.writeHead(500);
                        res.end();
                    }
                });
                return;
            }

            res.writeHead(200, {
                "Content-Type": contentType,
                "Content-Length": stats.size,
                "Accept-Ranges": "bytes",
                "Cache-Control": "no-cache"
            });

            if (req.method === "HEAD") {
                res.end();
                return;
            }

            const stream = fs.createReadStream(filePath);
            stream.pipe(res);
            stream.on("error", (streamErr) => {
                console.error("Error al transmitir archivo:", streamErr);
                if (!res.headersSent) {
                    res.writeHead(500);
                    res.end("Internal Server Error");
                }
            });
        });
    } catch (parseError) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Bad Request");
    }
});

server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
        console.error(\`[ERROR] El puerto \${PORT} ya estÃ¡ en uso en \${HOST}.\`);
        console.error("DetÃ©n el proceso que estÃ¡ usando el puerto antes de iniciar.");
    } else {
        console.error("Error del servidor portable:", err);
    }
});

server.listen(PORT, HOST, () => {
    const url = \`http://\${HOST}:\${PORT}\`;
    console.log("==================================================");
    console.log("  Centro Comunitario San Luis - Servidor Portable");
    console.log(\`  URL: \${url}\`);
    console.log("  Presiona Ctrl+C para detener el servidor.");
    console.log("==================================================");

    if (!process.env.NO_OPEN) {
        const openCmd =
            process.platform === "win32"
                ? \`start "" "\${url}"\`
                : process.platform === "darwin"
                ? \`open "\${url}"\`
                : \`xdg-open "\${url}"\`;

        exec(openCmd, () => {});
    }
});
`;

fs.writeFileSync(path.join(portableDir, "serve.mjs"), serveScriptContent, "utf8");
console.log("  portable/serve.mjs generado.");

// 4. Generar portable/iniciar.bat y portable/LEEME.txt
console.log("\n[4/5] Generando portable/iniciar.bat y portable/LEEME.txt ...");
const iniciarBatContent = `@echo off
setlocal
title Centro Comunitario San Luis - Visor 3D

cd /d "%~dp0"

echo ====================================================
echo   Centro Comunitario San Luis - Visor 3D Portable
echo ====================================================
echo.

if exist "%~dp0node\\node.exe" (
    echo Iniciando con Node.js embebido...
    "%~dp0node\\node.exe" "%~dp0serve.mjs"
    goto :end
)

where node >nul 2>nul
if %ERRORLEVEL% equ 0 (
    echo Iniciando con Node.js del sistema...
    node "%~dp0serve.mjs"
    goto :end
)

echo [ERROR] No se encontro Node.js en el sistema ni en portable\\node\\node.exe.
echo.
echo Para ejecutar esta aplicacion portable se requiere Node.js (v18 o superior).
echo Puedes descargarlo e instalarlo desde: https://nodejs.org/
echo O copiar node.exe dentro de la carpeta: "%~dp0node\\"
echo.
pause

:end
`;

fs.writeFileSync(path.join(portableDir, "iniciar.bat"), iniciarBatContent, "utf8");

const leemeContent = `========================================================================
CENTRO COMUNITARIO SAN LUIS — VISOR 3D INTERACTIVO (PORTABLE)
========================================================================

INICIAR Y CERRAR
- Haga doble clic en iniciar.bat. Se abrirá el navegador en
  http://127.0.0.1:5173.
- No cierre la ventana negra mientras usa la aplicación: mantiene activo
  el servidor local.
- Para salir, vuelva a la ventana negra y presione Ctrl+C.

PESTAÑAS
- Complejo: modelo de Speckle con copia incluida.
- Edificio Educación: segundo modelo de Speckle con copia incluida; puede
  editar el vínculo desde el botón "Link Speckle".
- Subir modelo: cargue un archivo FBX, GLB o GLTF de respaldo desde su equipo.
- Planos y documentos: incluye dos sub-vistas:
  * Planos (activa al entrar): visor PDF directo lámina por lámina (34 láminas)
    con re-renderizado nítido al hacer zoom (1×–8×).
  * Documentos: carrusel 3D con los documentos PDF del proyecto; al abrir
    uno se muestra en el mismo visor lámina por lámina.

CONTROLES DEL MODELO
- Mouse: clic izquierdo y arrastrar para rotar; rueda para acercar o alejar;
  clic derecho y arrastrar para desplazar.
- Bloqueo de cámara a 1 persona: la visión por computadora prioriza y
  bloquea el seguimiento a la persona principal frente a la cámara,
  ignorando manos secundarias de terceros en el fondo.
- Una mano abierta y moverla: rotar.
- Cerrar el puño y mover la mano: desplazar.
- Dos puños cerrados: separarlos para acercar y juntarlos para alejar.
- Dos palmas abiertas: pausar el zoom; cerrar ambos puños reanuda sin salto.
- Mientras haya al menos una mano detectada (aunque esté quieta) o interacción con
  mouse/teclado, la cámara no se recentra ni gira sola.
- Tras 2 segundos sin manos detectadas ni interacción (tiempo configurable en el
  campo de texto "Centrar y girar tras" —admite coma o punto; Enter/blur aplica—,
  o desactivable con la casilla "Auto" / 0),
  la cámara se centra suavemente y comienza a girar.

CONTROLES DE PLANOS Y DOCUMENTOS
- En Planos (vista directa lámina por lámina) y en Documentos abiertos:
  * Teclado / botones: Anterior / Siguiente, selector numérico de lámina (1..34),
    flechas Izquierda/Derecha o RePág/AvPág para cambiar de lámina; + / - / 0,
    rueda del mouse y arrastre para zoom nítido (1×–8×) y desplazamiento.
  * Gestos de mano:
    - 1 mano abierta deslizar izquierda/derecha: cambiar lámina.
    - 1 puño cerrado + mover: desplazar lámina.
    - 2 puños cerrados: zoom (2 palmas abiertas = pausa).
    - Gesto de cerrar: vuelve al carrusel únicamente desde Documentos (en la
      vista directa de Planos no cierra el visor; use Escape o × para volver
      al modelo 3D).
- En Documentos (carrusel 3D):
  * Deslizar cambia de tarjeta; pellizco rápido abre el documento.

CON Y SIN INTERNET
- Las copias incluidas de Complejo y Edificio Educación funcionan sin internet.
- Con internet, use "Buscar actualización" para consultar una versión reciente.
- Un vínculo pegado en la caja de Speckle se guarda solo en ese navegador.
  Para incluir un modelo en el paquete: configure speckle.json y ejecute
  npm run sync-speckle y después npm run build:portable.

REQUISITOS
- Windows 10/11 y un navegador moderno.
- Si portable/node/ no contiene node.exe, se requiere Node.js 18 o superior
  instalado en el sistema.
`;

fs.writeFileSync(path.join(portableDir, "LEEME.txt"), leemeContent, "utf8");
console.log("  portable/iniciar.bat y portable/LEEME.txt generados.");

// 5. OpciÃ³n --with-node
if (withNode) {
    console.log("\n[5/5] Copiando Node.js a portable/node/ ...");
    fs.mkdirSync(portableNodeDir, { recursive: true });
    const nodeExecutable = process.execPath;
    const targetNodeExe = path.join(portableNodeDir, "node.exe");
    fs.copyFileSync(nodeExecutable, targetNodeExe);
    console.log(`  Copiado: ${nodeExecutable} -> ${targetNodeExe}`);
} else {
    console.log("\n[5/5] Modo sin --with-node (se usarÃ¡ el node del sistema o el existente en portable/node).");
}

console.log("\n==================================================");
console.log("  Paquete portable generado exitosamente en:");
console.log(`  ${portableDir}`);
console.log("==================================================\n");
