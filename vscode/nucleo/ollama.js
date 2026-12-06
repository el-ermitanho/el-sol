"use strict";
/**
 * XIX · El Sol — Ollama como motor opcional (modelo local: gratis y nada sale de tu PC).
 *
 * Funciones puras (validar la dirección, armar la petición, leer la respuesta) más una llamada
 * delgada con `fetch` inyectable, para probarlo todo sin red. No conoce VS Code.
 */

const URL_POR_DEFECTO = "http://localhost:11434";
const MODELO_POR_DEFECTO = "qwen3.5:4b";
const ESPERA_POR_DEFECTO = 300000; // Ollama en CPU tarda entre 30 y 180 s

const HOSTS_LOCALES = ["localhost", "127.0.0.1", "[::1]"];

/** Error con un mensaje listo para el probador. */
class ErrorOllama extends Error {
  constructor(mensaje, codigo) {
    super(mensaje);
    this.name = "ErrorOllama";
    this.codigo = codigo || "ollama";
  }
}

/** "ollama" solo si lo pidieron; cualquier otra cosa es Gemini (el comportamiento de siempre). */
function normalizarProveedor(v) {
  return String(v || "").trim().toLowerCase() === "ollama" ? "ollama" : "gemini";
}

/**
 * Acepta solo direcciones del propio equipo (localhost, 127.0.0.1, [::1]) para que el texto del caso
 * no salga a otra máquina. Devuelve { ok, url, error } con la URL base sin barra final.
 */
function validarUrl(entrada) {
  const texto = String(entrada == null || String(entrada).trim() === "" ? URL_POR_DEFECTO : entrada).trim();
  let u;
  try {
    u = new URL(texto);
  } catch (e) {
    return { ok: false, url: "", error: "La dirección de Ollama («" + texto.slice(0, 80) + "») no es válida. Ejemplo: " + URL_POR_DEFECTO };
  }
  if (u.protocol !== "http:") {
    return { ok: false, url: "", error: "La dirección de Ollama debe empezar con http:// (Ollama local no usa https; ejemplo: " + URL_POR_DEFECTO + ")." };
  }
  if (u.username || u.password) {
    return { ok: false, url: "", error: "La dirección de Ollama no debe llevar usuario ni contraseña." };
  }
  if (!HOSTS_LOCALES.includes(u.hostname.toLowerCase())) {
    return { ok: false, url: "", error: "Por seguridad, El Sol solo usa Ollama en este mismo equipo (localhost, 127.0.0.1 o [::1]); «" + u.hostname + "» se rechazó para que el caso no salga de tu PC." };
  }
  return { ok: true, url: (u.origin + u.pathname).replace(/\/+$/, ""), error: null };
}

/** Pasa un esquema en el dialecto de Gemini (tipos en mayúsculas) a JSON Schema normal. */
function aEsquemaJson(e) {
  if (Array.isArray(e)) return e.map(aEsquemaJson);
  if (!e || typeof e !== "object") return e;
  const salida = {};
  for (const [k, v] of Object.entries(e)) salida[k] = k === "type" && typeof v === "string" ? v.toLowerCase() : aEsquemaJson(v);
  return salida;
}

/**
 * Arma la petición a POST {url}/api/chat. o: { url, modelo, prompt, formato, temperatura }.
 * `formato` es un esquema JSON o la palabra "json" (se omite si no se pide salida estructurada).
 * Devuelve { url, init: { method, headers, body } } o lanza ErrorOllama si la dirección no es local.
 */
function armarPeticion(o) {
  const op = o || {};
  const v = validarUrl(op.url);
  if (!v.ok) throw new ErrorOllama(v.error, "url");
  const cuerpo = {
    model: String(op.modelo || "").trim() || MODELO_POR_DEFECTO,
    stream: false,
    think: false,
    messages: [{ role: "user", content: String(op.prompt || "") }],
    options: { temperature: typeof op.temperatura === "number" ? op.temperatura : 0.2 },
  };
  if (op.formato) cuerpo.format = op.formato;
  return {
    url: v.url + "/api/chat",
    init: { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo), redirect: "error" },
  };
}

/** Quita lo que algunos modelos meten antes de la respuesta (<think>…</think>). */
function sinPensamiento(t) {
  return String(t || "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/^[\s\S]*<\/think>/i, "").trim();
}

/**
 * Lee la respuesta de /api/chat y devuelve el texto de message.content.
 * Lanza ErrorOllama con un mensaje claro si el estado no es 200 o la respuesta viene vacía.
 */
function leerRespuesta(status, cuerpo, modelo) {
  let j = null;
  try { j = typeof cuerpo === "string" ? JSON.parse(cuerpo) : cuerpo; } catch (e) { j = null; }
  const detalle = j && typeof j.error === "string" ? j.error : "";
  if (status < 200 || status >= 300) {
    if (status === 404 || /not found/i.test(detalle)) {
      throw new ErrorOllama("Ollama no tiene el modelo «" + (modelo || MODELO_POR_DEFECTO) + "». Descárgalo con: ollama pull " + (modelo || MODELO_POR_DEFECTO), "modelo");
    }
    throw new ErrorOllama("Ollama respondió " + status + (detalle ? ": " + detalle.slice(0, 200) : "") + ".", "estado");
  }
  if (detalle) throw new ErrorOllama("Ollama devolvió un error: " + detalle.slice(0, 200), "estado");
  const contenido = j && j.message && typeof j.message.content === "string" ? sinPensamiento(j.message.content) : "";
  if (!contenido) throw new ErrorOllama("Ollama no devolvió texto (¿el modelo terminó sin responder?). Vuelve a intentarlo.", "vacio");
  return contenido;
}

/** Texto para cuando no hay nadie escuchando en la dirección (la app de Ollama está cerrada). */
function mensajeSinConexion(url) {
  return "Ollama no responde en " + url + ". Abre la app de Ollama (o ejecuta «ollama serve») y vuelve a intentarlo.";
}

/**
 * Llama a Ollama y devuelve el texto de la respuesta. o: { url, modelo, prompt, formato, temperatura, espera, fetch }.
 * Lanza ErrorOllama con mensajes para el probador (sin conexión, tarda demasiado, modelo faltante…).
 */
async function chat(o) {
  const op = o || {};
  const p = armarPeticion(op);
  const hacerFetch = op.fetch || globalThis.fetch;
  const espera = op.espera || ESPERA_POR_DEFECTO;
  const control = typeof AbortController === "function" ? new AbortController() : null;
  const reloj = control ? setTimeout(() => control.abort(), espera) : null;
  let r;
  let cuerpo;
  try {
    r = await hacerFetch(p.url, Object.assign({}, p.init, { signal: control ? control.signal : undefined }));
    // el cuerpo también corre dentro del mismo límite de tiempo
    cuerpo = typeof r.text === "function" ? await r.text() : JSON.stringify(await r.json());
  } catch (e) {
    if (e && e.name === "AbortError") {
      throw new ErrorOllama("Ollama tardó más de " + Math.round(espera / 1000) + " s en responder. En CPU un modelo grande es lento: prueba uno más pequeño o espera y reintenta.", "tiempo");
    }
    throw new ErrorOllama(mensajeSinConexion(validarUrl(op.url).url), "conexion");
  } finally {
    if (reloj) clearTimeout(reloj);
  }
  return leerRespuesta(r.status, cuerpo, op.modelo);
}

module.exports = {
  URL_POR_DEFECTO, MODELO_POR_DEFECTO, ESPERA_POR_DEFECTO, HOSTS_LOCALES, ErrorOllama,
  normalizarProveedor, validarUrl, aEsquemaJson, armarPeticion, sinPensamiento, leerRespuesta, mensajeSinConexion, chat,
};
