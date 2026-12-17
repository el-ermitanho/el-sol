"use strict";
/**
 * XIX · El Sol — lanzar programas SIN consola (cmd.exe) en Windows.
 *
 * Copia del lanzador de XXI El Mundo (nucleo/proceso.js, auditoría de seguridad del 14 dic 2026), que
 * sigue a cross-spawn 8 (MIT) y el arreglo de Rust para BatBadBut (CVE-2024-24576):
 *   - El programa se busca en PATH/PATHEXT sin la carpeta actual ni la del proyecto (Windows mira ahí
 *     primero: un npx.cmd o maestro.bat plantado en el repo ganaría).
 *   - .exe directo; npx con node + npx-cli.js; .cmd/.bat (maestro.bat) por cmd.exe en System32 con
 *     /d /q /e:on /v:off /s /c, ruta entre comillas y cada argumento con "" y % neutralizado.
 * Antes se armaba una línea para la consola: una ruta de sol.json, una URL o un valor de e2e/.env
 * con & " % podía cortar el comando o ejecutar otro.
 */
const fs = require("fs");
const path = require("path");

const EXT_POR_DEFECTO = [".COM", ".EXE", ".BAT", ".CMD"];

function invalido(mensaje) {
  return Object.assign(new TypeError(mensaje), { code: "ERR_INVALID_ARG_VALUE" });
}

/** Comillas al estilo de Microsoft C runtime (qntm.org/cmd), con `comillaInterna` para las comillas del texto. */
function entreComillas(arg, comillaInterna) {
  let r = '"';
  let barras = 0;
  for (const c of String(arg)) {
    if (c === "\\") {
      barras++;
      continue;
    }
    r += c === '"' ? "\\".repeat(barras * 2) + comillaInterna : "\\".repeat(barras) + c;
    barras = 0;
  }
  return `${r}${"\\".repeat(barras * 2)}"`;
}

/** %VAR% se expande incluso entre comillas: %%cd:~,% es una subcadena vacía que corta la expansión. */
const sinPorcentaje = (s) => s.replace(/%/g, "%%cd:~,%");

/** Argumento para un .cmd/.bat: entre comillas (con "" adentro) y % neutralizado. */
function argumentoLote(arg) {
  const s = String(arg);
  if (/[\r\n\0]/.test(s)) throw invalido("argumento con salto de línea o NUL: no se puede pasar por cmd.exe con seguridad");
  return sinPorcentaje(entreComillas(s, '""'));
}

/** Ruta de un .cmd/.bat que va a cmd.exe: sin comillas, ^, %, saltos de línea ni punto o espacio al final. */
function validarRutaLote(ruta) {
  if (/[\r\n\0"^%]/.test(ruta) || /[.\s]$/.test(ruta)) throw invalido(`ruta de comando no segura para cmd.exe: ${JSON.stringify(ruta)}`);
}

const mismaCarpeta = (a, b) => path.win32.resolve(a).replace(/[\\/]+$/, "").toLowerCase() === path.win32.resolve(b).replace(/[\\/]+$/, "").toLowerCase();

/**
 * Ruta de un comando en Windows recorriendo PATH y PATHEXT. Nunca devuelve algo de la carpeta actual,
 * de `excluir` (la carpeta del repo) ni de entradas relativas de PATH. null si no lo encuentra.
 */
function resolverWindows(comando, { PATH = process.env.PATH || process.env.Path || "", PATHEXT = process.env.PATHEXT, excluir = [], existe = esArchivo } = {}) {
  const exts = (PATHEXT ? PATHEXT.split(";") : EXT_POR_DEFECTO).map((e) => e.trim().toUpperCase()).filter((e) => EXT_POR_DEFECTO.includes(e));
  const conExt = (base) => (path.win32.extname(base) && exts.includes(path.win32.extname(base).toUpperCase()) ? [base] : exts.map((e) => base + e.toLowerCase()));
  if (/[\\/]/.test(comando)) {
    if (!path.win32.isAbsolute(comando)) return null; // nada de rutas relativas al repo
    return conExt(comando).find((c) => existe(c)) || null;
  }
  const prohibidas = [process.cwd(), ...excluir];
  for (const dir of PATH.split(";").map((d) => d.trim().replace(/^"(.*)"$/, "$1"))) {
    if (!dir || !path.win32.isAbsolute(dir) || prohibidas.some((p) => mismaCarpeta(dir, p))) continue;
    const hallado = conExt(path.win32.join(dir, comando)).find((c) => existe(c));
    if (hallado) return hallado;
  }
  return null;
}
function esArchivo(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Ruta de un comando en Linux/macOS (PATH, sin la carpeta actual). Sin `sh -c`. */
function buscarEnPath(comando, { PATH = process.env.PATH || "" } = {}) {
  if (process.platform === "win32") return resolverWindows(comando);
  for (const dir of PATH.split(":")) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const p = path.join(dir, comando);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      if (fs.statSync(p).isFile()) return p;
    } catch {}
  }
  return null;
}

/** npx sin npx.cmd: node + node_modules/npm/bin/npx-cli.js junto al node que corre El Mundo. */
function npxDirecto(execPath = process.execPath, existe = fs.existsSync) {
  const cli = path.win32.join(path.win32.dirname(execPath), "node_modules", "npm", "bin", "npx-cli.js");
  return path.win32.isAbsolute(execPath) && existe(cli) ? cli : null;
}

/** cmd.exe por su ruta absoluta (nunca por nombre: se buscaría primero en la carpeta del repo). */
function cmdExe(env = process.env) {
  if (env.ComSpec && path.win32.isAbsolute(env.ComSpec) && /\\cmd\.exe$/i.test(env.ComSpec)) return env.ComSpec;
  return path.win32.join(env.SystemRoot || env.windir || "C:\\Windows", "System32", "cmd.exe");
}

/**
 * Cómo lanzar `comando args` en Windows sin que cmd.exe interprete nada.
 * @returns {{ archivo, args, verbatim }} para spawnSync(archivo, args, { windowsVerbatimArguments: verbatim })
 */
function planWindows(comando, args, { excluir = [], resolver = resolverWindows, execPath = process.execPath, existe = fs.existsSync, env = process.env } = {}) {
  if (comando === "npx") {
    const cli = npxDirecto(execPath, existe);
    if (cli) return { archivo: execPath, args: [cli, ...args], verbatim: false };
  }
  const ruta = resolver(comando, { excluir });
  if (!ruta) throw Object.assign(new Error(`no encontré "${comando}" en PATH (no se busca en la carpeta del repo)`), { code: "ENOENT" });
  if (!/\.(cmd|bat)$/i.test(ruta)) return { archivo: ruta, args, verbatim: false };
  validarRutaLote(ruta);
  const linea = [`"${ruta}"`, ...args.map(argumentoLote)].join(" ");
  return { archivo: cmdExe(env), args: ["/d", "/q", "/e:on", "/v:off", "/s", "/c", `"${linea}"`], verbatim: true };
}


/** Plan para cualquier sistema: en Linux/macOS el programa y sus argumentos tal cual (sin shell). */
function plan(comando, args, opciones) {
  const o = opciones || {};
  if ((o.plataforma || process.platform) !== "win32") return { archivo: comando, args: args.slice(), verbatim: false };
  return planWindows(comando, args, o);
}

/** Para una terminal de VS Code sin shell: shellPath + shellArgs (texto ya armado cuando va por cmd.exe). */
function paraTerminal(comando, args, opciones) {
  const p = plan(comando, args, opciones);
  return { shellPath: p.archivo, shellArgs: p.verbatim ? p.args.join(" ") : p.args };
}

module.exports = { plan, paraTerminal, planWindows, argumentoLote, entreComillas, validarRutaLote, resolverWindows, npxDirecto, cmdExe };
