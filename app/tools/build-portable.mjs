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

// 1. Ejecutar vite build
console.log("\n[1/5] Ejecutando compilación con Vite...");
execSync("npx vite build", {
    cwd: appDir,
    stdio: "inherit"
});

if (!fs.existsSync(distDir)) {
    console.error("[ERROR] No se encontró el directorio dist/ tras la compilación.");
    process.exit(1);
}

// 2. Preparar carpeta portable/app/
console.log("\n[2/5] Copiando dist/ a portable/app/ ...");
if (fs.existsSync(portableAppDir)) {
    fs.rmSync(portableAppDir, { recursive: true, force: true });
}
fs.mkdirSync(portableAppDir, { recursive: true });

function copyDirExcludingFbxWhenGlbExists(src, dest) {
    const entries = fs.readdirSync(src, { withFileTypes: true });

    for (const entry of entries) {
        // Ignorar archivos temporales
        if (entry.name.startsWith("temp_")) {
            continue;
        }

        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);

        if (entry.isDirectory()) {
            fs.mkdirSync(destPath, { recursive: true });
            copyDirExcludingFbxWhenGlbExists(srcPath, destPath);
        } else {
            const isFbx = entry.name.toLowerCase().endsWith(".fbx");
            if (isFbx) {
                const matchingGlbName = entry.name.replace(/\.fbx$/i, ".glb");
                const matchingGlbEntry = entries.find(
                    (e) => e.name.toLowerCase() === matchingGlbName.toLowerCase()
                );
                if (matchingGlbEntry) {
                    const glbStats = fs.statSync(path.join(src, matchingGlbEntry.name));
                    if (glbStats.size > 1000) {
                        console.log(`  [omitido por .glb] ${path.relative(distDir, srcPath)}`);
                        continue;
                    }
                }
            }
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

copyDirExcludingFbxWhenGlbExists(distDir, portableAppDir);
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

const PORT = 5173;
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
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".ico": "image/x-icon"
};

const server = http.createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Method Not Allowed");
        return;
    }

    try {
        const parsedUrl = new URL(req.url, \`http://\${HOST}:\${PORT}\`);
        let reqPath = decodeURIComponent(parsedUrl.pathname);

        if (reqPath.endsWith("/")) {
            reqPath += "index.html";
        }

        const normalizedPath = path.normalize(reqPath).replace(/^(\\\\.\\\\|[\\\\\\/])+/, "");
        const filePath = path.join(STATIC_ROOT, normalizedPath);

        // Protección contra path traversal
        if (!filePath.startsWith(STATIC_ROOT)) {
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

            res.writeHead(200, {
                "Content-Type": contentType,
                "Content-Length": stats.size,
                "Cache-Control": "no-cache",
                "Access-Control-Allow-Origin": "*"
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

server.listen(PORT, HOST, () => {
    const url = \`http://\${HOST}:\${PORT}\`;
    console.log("==================================================");
    console.log("  Centro Comunitario San Luis - Servidor Portable");
    console.log(\`  URL: \${url}\`);
    console.log("  Presiona Ctrl+C para detener el servidor.");
    console.log("==================================================");

    const openCmd =
        process.platform === "win32"
            ? \`start "" "\${url}"\`
            : process.platform === "darwin"
            ? \`open "\${url}"\`
            : \`xdg-open "\${url}"\`;

    exec(openCmd, () => {});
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

INSTRUCCIONES DE USO:
1. Haga doble clic en el archivo "iniciar.bat".
2. Se iniciará un servidor web local en http://127.0.0.1:5173 y se abrirá
   automáticamente su navegador predeterminado.
3. Para cerrar la aplicación, cierre el navegador y presione Ctrl+C en la
   ventana de consola negra.

REQUISITOS:
- Windows 10/11 con navegador web moderno (Edge, Chrome, Firefox, etc.).
- Si la carpeta "node/" no contiene "node.exe", se requiere tener instalado
  Node.js (https://nodejs.org/) en el sistema.

INTERACCIÓN Y CONTROLES:
- Mouse:
  * Clic izquierdo + arrastrar: Rotar la vista del modelo.
  * Rueda del ratón: Acercar o alejar (zoom).
  * Clic derecho + arrastrar: Desplazar la cámara (pan).
- Gestos con la cámara (botón "Activar cámara"):
  * Una mano: Mover la palma para rotar el modelo.
  * Dos manos: Separar o juntar las manos para zoom.
  * Sin manos (tras 5 s): Rotación automática suave continua.
- Botones superiores:
  * "Complejo": Carga la maqueta general del conjunto.
  * "Edificio de Educación": Carga el modelo a detalle.
  * "Centrar vista": Restaura la posición inicial de la cámara.

FUNCIONAMIENTO OFFLINE:
Esta aplicación es 100% autónoma. No requiere conexión a internet.
Todos los recursos (modelos 3D, librerías, scripts y estilos) se encuentran
alojados localmente en la carpeta "app/".
`;

fs.writeFileSync(path.join(portableDir, "LEEME.txt"), leemeContent, "utf8");
console.log("  portable/iniciar.bat y portable/LEEME.txt generados.");

// 5. Opción --with-node
if (withNode) {
    console.log("\n[5/5] Copiando Node.js a portable/node/ ...");
    fs.mkdirSync(portableNodeDir, { recursive: true });
    const nodeExecutable = process.execPath;
    const targetNodeExe = path.join(portableNodeDir, "node.exe");
    fs.copyFileSync(nodeExecutable, targetNodeExe);
    console.log(`  Copiado: ${nodeExecutable} -> ${targetNodeExe}`);
} else {
    console.log("\n[5/5] Modo sin --with-node (se usará el node del sistema o el existente en portable/node).");
}

console.log("\n==================================================");
console.log("  Paquete portable generado exitosamente en:");
console.log(`  ${portableDir}`);
console.log("==================================================\n");
