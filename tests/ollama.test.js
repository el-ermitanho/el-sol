"use strict";
// Ollama como motor opcional: todo simulado, sin red ni Ollama instalado.
const assert = require("assert");
const O = require("../vscode/nucleo/ollama.js");
const S = require("../vscode/nucleo/sol.js");
const E = require("../vscode/nucleo/e2e.js");

const CASO = "Iniciar sesión con Google\n- Debe aparecer el botón «Continuar con Google»\n- Sin internet se muestra un aviso";

/** Respuesta de /api/chat como la devuelve Ollama. */
const chatOk = (contenido, status) => async () => ({ ok: true, status: status || 200, text: async () => JSON.stringify({ model: "m", message: { role: "assistant", content: contenido }, done: true }) });
const ESCENARIO = { titulo: "Login correcto", tipo: "feliz", prioridad: "alta", precondiciones: "", pasos: ["Abrir", "Pulsar"], esperado: "Entra" };

function planDePrueba() {
  const plan = S.normalizarPlan({ titulo: "Login", caso: CASO, e2e: { url: "https://demo.test", appId: "com.demo.app" }, escenarios: [{ id: "E01", titulo: "Entrar", pasos: ["Abrir", "Pulsar"], esperado: "Entra" }] });
  return plan;
}

module.exports = {
  "ollama: solo direcciones locales"() {
    for (const ok of ["http://localhost:11434", "http://127.0.0.1:11434/", "http://[::1]:11434", "HTTP://LOCALHOST:11434", "http://localhost"]) {
      const r = O.validarUrl(ok);
      assert.ok(r.ok, ok + " → " + r.error);
      assert.ok(!r.url.endsWith("/"));
    }
    assert.strictEqual(O.validarUrl("").url, "http://localhost:11434", "vacío = la de siempre");
    assert.strictEqual(O.validarUrl(undefined).url, "http://localhost:11434");
    assert.strictEqual(O.validarUrl("http://127.0.0.1:11434/base/").url, "http://127.0.0.1:11434/base");
    for (const mal of ["http://192.168.1.5:11434", "http://ollama.miempresa.com", "https://example.com", "https://localhost:11434", "http://localhost.evil.com:11434", "http://localhost@evil.com", "http://user:pw@localhost:11434", "ftp://localhost", "no es una url", "http://127.0.0.2:11434", "http://0.0.0.0:11434"]) {
      const r = O.validarUrl(mal);
      assert.strictEqual(r.ok, false, mal + " debería rechazarse");
      assert.ok(r.error && r.error.length > 10);
    }
    assert.ok(/solo usa Ollama en este mismo equipo/.test(O.validarUrl("http://192.168.1.5:11434").error));
  },

  "package.json: los ajustes de Ollama no se cambian desde un repo ajeno"() {
    const props = require("../vscode/package.json").contributes.configuration.properties;
    for (const k of ["elsol.proveedor", "elsol.ollamaUrl", "elsol.ollamaModelo"]) assert.strictEqual(props[k].scope, "machine", k);
    assert.strictEqual(props["elsol.proveedor"].default, "gemini");
  },

  "ollama: proveedor por defecto es gemini"() {
    assert.strictEqual(O.normalizarProveedor(undefined), "gemini");
    assert.strictEqual(O.normalizarProveedor("otra cosa"), "gemini");
    assert.strictEqual(O.normalizarProveedor(" Ollama "), "ollama");
  },

  "ollama: arma la petición /api/chat"() {
    const p = O.armarPeticion({ url: "http://localhost:11434/", modelo: "qwen3.5:4b", prompt: "Hola" });
    assert.strictEqual(p.url, "http://localhost:11434/api/chat");
    assert.strictEqual(p.init.method, "POST");
    assert.deepStrictEqual(JSON.parse(p.init.body), { model: "qwen3.5:4b", stream: false, think: false, messages: [{ role: "user", content: "Hola" }], options: { temperature: 0.2 } });
    const con = JSON.parse(O.armarPeticion({ prompt: "x", formato: "json" }).init.body);
    assert.strictEqual(con.format, "json");
    assert.strictEqual(con.model, "qwen3.5:4b", "modelo por defecto");
    assert.ok(!("format" in JSON.parse(p.init.body)));
    assert.throws(() => O.armarPeticion({ url: "http://10.0.0.5:11434", prompt: "x" }), /solo usa Ollama en este mismo equipo/);
  },

  "ollama: el esquema pasa a JSON Schema normal"() {
    const e = S.esquemaOllama();
    assert.strictEqual(e.type, "object");
    assert.strictEqual(e.properties.escenarios.type, "array");
    assert.strictEqual(e.properties.escenarios.items.properties.pasos.items.type, "string");
    assert.deepStrictEqual(e.properties.escenarios.items.properties.prioridad.enum, ["alta", "media", "baja"]);
    assert.ok(!JSON.stringify(e).match(/"(ARRAY|OBJECT|STRING)"/));
  },

  "ollama: lee la respuesta y los errores"() {
    const cuerpo = (c) => JSON.stringify({ message: { content: c } });
    assert.strictEqual(O.leerRespuesta(200, cuerpo("hola"), "m"), "hola");
    assert.strictEqual(O.leerRespuesta(200, cuerpo("<think>pienso</think>\nrespuesta"), "m"), "respuesta");
    assert.throws(() => O.leerRespuesta(200, cuerpo(""), "m"), /no devolvió texto/);
    assert.throws(() => O.leerRespuesta(200, "no es json", "m"), /no devolvió texto/);
    assert.throws(() => O.leerRespuesta(404, JSON.stringify({ error: "model 'x' not found" }), "x"), /ollama pull x/);
    assert.throws(() => O.leerRespuesta(500, JSON.stringify({ error: "boom" }), "m"), /respondió 500: boom/);
    assert.throws(() => O.leerRespuesta(200, JSON.stringify({ error: "fallo" }), "m"), /error: fallo/);
  },

  async "ollama: chat con fetch simulado y mensajes claros"() {
    let visto = null;
    const f = async (url, op) => { visto = { url, op }; return chatOk("listo")(); };
    assert.strictEqual(await O.chat({ prompt: "p", fetch: f }), "listo");
    assert.strictEqual(visto.url, "http://localhost:11434/api/chat");
    assert.strictEqual(visto.op.redirect, "error", "no sigue redirecciones a otro lado");

    const sinApp = async () => { const e = new TypeError("fetch failed"); e.cause = { code: "ECONNREFUSED" }; throw e; };
    await assert.rejects(() => O.chat({ prompt: "p", fetch: sinApp }), /Abre la app de Ollama/);

    const colgado = (_u, op) => new Promise((_ok, no) => op.signal.addEventListener("abort", () => { const e = new Error("abortado"); e.name = "AbortError"; no(e); }));
    await assert.rejects(() => O.chat({ prompt: "p", fetch: colgado, espera: 20 }), /tardó más de/);
    // el cuerpo también corre dentro del mismo límite: cabecera rápida, cuerpo que nunca llega
    const cuerpoColgado = async (_u, op) => ({ status: 200, text: () => new Promise((_ok, no) => op.signal.addEventListener("abort", () => { const e = new Error("abortado"); e.name = "AbortError"; no(e); })) });
    await assert.rejects(() => O.chat({ prompt: "p", fetch: cuerpoColgado, espera: 20 }), /tardó más de/);

    await assert.rejects(() => O.chat({ prompt: "p", fetch: async () => ({ status: 404, text: async () => JSON.stringify({ error: "model not found" }) }) }), /ollama pull qwen3.5:4b/);
    let llamado = false;
    await assert.rejects(() => O.chat({ url: "http://evil.test:11434", prompt: "p", fetch: async () => { llamado = true; return chatOk("x")(); } }), /mismo equipo/);
    assert.strictEqual(llamado, false, "con una dirección remota ni siquiera se hace la petición");
  },

  async "ollama: genera escenarios con los mismos prompts, sin clave"() {
    let pedido = null;
    const f = async (url, op) => { pedido = { url, cuerpo: JSON.parse(op.body) }; return chatOk(JSON.stringify({ escenarios: [ESCENARIO, { titulo: "Sin pasos", tipo: "feliz", prioridad: "alta", pasos: [], esperado: "x" }] }))(); };
    const r = await S.generarEscenarios(CASO, { proveedor: "ollama", fetch: f });
    assert.strictEqual(r.fuente, "ollama");
    assert.strictEqual(r.aviso, null);
    assert.deepStrictEqual(r.escenarios.map((e) => e.titulo), ["Login correcto"]);
    assert.strictEqual(pedido.url, "http://localhost:11434/api/chat");
    assert.strictEqual(pedido.cuerpo.model, "qwen3.5:4b");
    assert.strictEqual(pedido.cuerpo.stream, false);
    assert.strictEqual(pedido.cuerpo.think, false);
    assert.deepStrictEqual(pedido.cuerpo.options, { temperature: 0.2 });
    assert.strictEqual(pedido.cuerpo.format.type, "object", "salida estructurada con el esquema");
    assert.strictEqual(pedido.cuerpo.messages[0].content, S.instruccionesGemini(CASO, {}), "el mismo prompt que va a Gemini");
    assert.ok(!JSON.stringify(pedido).includes("x-goog-api-key"));

    // también acepta un arreglo suelto y respeta modelo y URL elegidos
    const r2 = await S.generarEscenarios(CASO, { proveedor: "ollama", ollamaModelo: "otro:1b", ollamaUrl: "http://127.0.0.1:9999", existentes: ["Otro"], fetch: async (u, op) => { pedido = { url: u, cuerpo: JSON.parse(op.body) }; return chatOk("```json\n" + JSON.stringify([ESCENARIO]) + "\n```")(); } });
    assert.strictEqual(r2.fuente, "ollama");
    assert.strictEqual(pedido.url, "http://127.0.0.1:9999/api/chat");
    assert.strictEqual(pedido.cuerpo.model, "otro:1b");
    assert.ok(pedido.cuerpo.messages[0].content.includes("NO los repitas"));
  },

  async "ollama: si falla, usa la plantilla con un aviso claro"() {
    const sinApp = async () => { throw new TypeError("fetch failed"); };
    const casos = [
      [{ fetch: sinApp }, /Abre la app de Ollama/],
      [{ fetch: chatOk("esto no es json") }, /no devolvió escenarios que se puedan leer/],
      [{ fetch: chatOk(JSON.stringify({ escenarios: [] })) }, /no devolvió escenarios/],
      [{ fetch: chatOk(JSON.stringify({ escenarios: [{ titulo: "x", pasos: [], esperado: "" }] })) }, /no devolvió escenarios/],
      [{ fetch: async () => ({ status: 404, text: async () => JSON.stringify({ error: "model not found" }) }) }, /ollama pull/],
      [{ fetch: chatOk("{}"), ollamaUrl: "http://192.168.0.9:11434" }, /mismo equipo/],
    ];
    for (const [op, re] of casos) {
      const r = await S.generarEscenarios(CASO, Object.assign({ proveedor: "ollama" }, op));
      assert.strictEqual(r.fuente, "plantilla");
      assert.ok(re.test(r.aviso), r.aviso);
      assert.ok(r.escenarios.length >= 5);
    }
  },

  async "gemini sigue igual cuando el proveedor no es ollama"() {
    let url = "";
    const f = async (u) => { url = u; return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify([ESCENARIO]) }] } }] }) }; };
    const r = await S.generarEscenarios(CASO, { clave: "k", fetch: f });
    assert.strictEqual(r.fuente, "gemini");
    assert.ok(url.startsWith("https://generativelanguage.googleapis.com/"));
    const sin = await S.generarEscenarios(CASO, { proveedor: "gemini" });
    assert.ok(/Sin clave de Gemini/.test(sin.aviso));
  },

  async "ollama: pruebas automáticas (solo texto, validadas igual)"() {
    const plan = planDePrueba();
    let pedido = null;
    const f = (codigo) => async (_u, op) => { pedido = JSON.parse(op.body); return chatOk(codigo)(); };
    const web = "import { test, expect } from '@playwright/test';\ntest('Entrar', async ({ page }) => { await page.goto('/'); });";
    const codigo = await E.generarCodigo("web", plan.escenarios[0], plan, { proveedor: "ollama", fetch: f("```ts\n" + web + "\n```"), pagina: { url: "https://demo.test", snapshot: "- button \"Entrar\"" } });
    assert.ok(codigo.includes("test('E01 · Entrar'"));
    assert.ok(!("format" in pedido), "el código va en texto libre");
    assert.ok(!("images" in pedido.messages[0]), "nunca se mandan imágenes");
    assert.ok(pedido.messages[0].content.includes("- button \"Entrar\""));
    const yaml = "appId: com.demo.app\nname: E01\n---\n- launchApp\n- assertVisible: \"Inicio\"\n";
    assert.strictEqual(await E.generarCodigo("android", plan.escenarios[0], plan, { proveedor: "ollama", fetch: f(yaml) }), yaml);
    await assert.rejects(() => E.generarCodigo("web", plan.escenarios[0], plan, { proveedor: "ollama", fetch: f("console.log(1)") }), /Ollama no devolvió una prueba de Playwright/);
    await assert.rejects(() => E.generarCodigo("web", plan.escenarios[0], plan, { proveedor: "ollama", ollamaUrl: "http://nube.test", fetch: f(web) }), /mismo equipo/);
    // con Ollama no se exige clave de Gemini
    await assert.doesNotReject(() => E.generarCodigo("android", plan.escenarios[0], plan, { proveedor: "ollama", fetch: f(yaml) }));
  },

  "el plan y el informe reconocen la fuente ollama"() {
    assert.strictEqual(S.normalizarPlan({ titulo: "x", fuente: "ollama", escenarios: [] }).fuente, "ollama");
    assert.strictEqual(S.normalizarPlan({ titulo: "x", fuente: "nube", escenarios: [] }).fuente, "plantilla");
    assert.strictEqual(E.normalizarAutomatizacion({ plataforma: "web", archivo: "a.spec.ts", origen: "ollama" }).origen, "ollama");
  },
};
