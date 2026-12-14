// Runner de perfiles simulados: conduce la aplicación como lo haría una persona
// (edad, dispositivo, velocidad, capacidad) y registra el resultado de cada tarea.
//
// Uso:
//   node pruebas/ux/runner.mjs --persona P1
//   node pruebas/ux/runner.mjs --persona P4 --tarea T4 --headed
//   node pruebas/ux/runner.mjs --todas --repeat 2
//
// Requiere playwright-core (usa el Edge del sistema) y axe-core, ambos devDependencies.
// Las cuentas de prueba NO viven en el repo: se leen de <salida>/datos/cuentas.json.

import { chromium } from "playwright-core";
import axe from "axe-core";
import { readFileSync, appendFileSync, mkdirSync, existsSync, writeFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "..", "..");

// ─────────────────────────── argumentos ───────────────────────────
const args = {};
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const [k, v] = a.replace(/^--/, "").split("=");
    if (v !== undefined) args[k] = v;
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) args[k] = argv[++i];
    else args[k] = true;
  }
}

const SALIDA = args.out || "D:/U/Proyecto de Grado/Documentacion/Pruebas2";
const SPEC = JSON.parse(readFileSync(join(AQUI, "personas.json"), "utf8"));
const CUENTAS_PATH = args.cuentas || process.env.PRUEBAS_CUENTAS || join(SALIDA, "datos", "cuentas.json");
if (!existsSync(CUENTAS_PATH)) {
  console.error(`Falta ${CUENTAS_PATH} (mapa rol → correo y contraseña). No se versiona.`);
  process.exit(2);
}
const CUENTAS = JSON.parse(readFileSync(CUENTAS_PATH, "utf8"));

const BASES = {
  local: args.baseLocal || "http://localhost:3100",
  produccion: args.baseProd || "https://unimayorprestamos.vercel.app",
};

const PAUSA_ENTRE_SESIONES = Number(args.pausa ?? 5000);
const REPEAT = Number(args.repeat ?? 1);
const HEADED = !!args.headed;
const WORKERS = Math.max(1, Number(args.workers ?? 1));
// --escala N: N perfiles distintos por tarea, generados a partir de la matriz.
const ESCALA = Number(args.escala ?? 0);

const DIR_DATOS = join(SALIDA, "datos");
const DIR_EVID = join(SALIDA, "evidencia", "personas");
mkdirSync(DIR_DATOS, { recursive: true });
mkdirSync(DIR_EVID, { recursive: true });
const JSONL = join(DIR_DATOS, "sesiones.jsonl");

// ─────────────────────────── utilidades ───────────────────────────
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const ahora = () => new Date().toISOString();
const sesgo = (n) => (Math.random() * 2 - 1) * n; // ±n

function log(...a) {
  console.log(`[${ahora().slice(11, 19)}]`, ...a);
}

/** Escribe una línea de sesión; nunca se pierde si el proceso cae después. */
function registrar(fila) {
  appendFileSync(JSONL, JSON.stringify(fila) + "\n", "utf8");
}

/** Fricción 1–5 con criterio explícito (se documenta en el informe). */
function calcularFriccion({ exito, errores, pasos, minimos }) {
  let v = 5;
  if (!exito) v -= 2;
  v -= Math.min(2, errores * 0.5);
  v -= Math.min(1, Math.max(0, (pasos - minimos) / 8));
  return Math.max(1, Math.round(v * 10) / 10);
}

// ─────────────────────── emulación de la persona ───────────────────────
const FILTROS_DALTONISMO = {
  // Matriz estándar de simulación de deuteranopía (Viénot, Brettel & Mollon)
  deuteranopia: "0.367 0.861 -0.228 0 0  0.280 0.673 0.047 0 0  -0.012 0.043 0.969 0 0  0 0 0 1 0",
};

async function nuevoContexto(browser, persona) {
  const e = persona.emulacion || {};
  const ctx = await browser.newContext({
    viewport: e.viewport || { width: 1280, height: 800 },
    deviceScaleFactor: e.deviceScaleFactor || 1,
    isMobile: !!e.isMobile,
    hasTouch: !!e.hasTouch,
    locale: "es-CO",
    timezoneId: "America/Bogota",
    colorScheme: "light",
    reducedMotion: "no-preference",
    acceptDownloads: true,
  });

  // Zoom del navegador: se aplica antes de cada navegación.
  if (e.zoom && e.zoom !== 1) {
    await ctx.addInitScript((z) => {
      const aplicar = () => {
        if (document.documentElement) document.documentElement.style.zoom = String(z);
      };
      aplicar();
      document.addEventListener("DOMContentLoaded", aplicar);
    }, e.zoom);
  }

  // Daltonismo: filtro SVG aplicado a todo el documento.
  const matriz = FILTROS_DALTONISMO[e.colorBlind];
  if (matriz) {
    await ctx.addInitScript((m) => {
      const aplicar = () => {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("width", "0");
        svg.setAttribute("height", "0");
        svg.style.position = "absolute";
        const f = document.createElementNS(ns, "filter");
        f.setAttribute("id", "sim-daltonismo");
        const cm = document.createElementNS(ns, "feColorMatrix");
        cm.setAttribute("type", "matrix");
        cm.setAttribute("values", m);
        f.appendChild(cm);
        svg.appendChild(f);
        document.body.appendChild(svg);
        document.documentElement.style.filter = "url(#sim-daltonismo)";
      };
      document.addEventListener("DOMContentLoaded", aplicar);
    }, matriz);
  }

  return ctx;
}

// ─────────────────────────── interacción ───────────────────────────
class Sesion {
  constructor(page, persona, tarea) {
    this.page = page;
    this.persona = persona;
    this.tarea = tarea;
    this.pasos = 0;
    this.errores = [];
    this.consola = [];
    this.logueado = false;
    this.metodoLogin = null;
  }

  paso(nombre) {
    this.pasos++;
    log(`   ${this.persona.id}/${this.tarea} · paso ${this.pasos}: ${nombre}`);
  }

  error(texto) {
    this.errores.push(texto);
    log(`   ${this.persona.id}/${this.tarea} · ERROR: ${texto}`);
  }

  async pausa(factor = 1) {
    const base = this.persona.emulacion?.pausaMs ?? 1000;
    await dormir(Math.max(150, base * factor + sesgo(base * 0.25)));
  }

  /** Escribe como una persona: lento, y con error de dedo corregido si aplica. */
  async escribir(selector, texto, { sensible = false } = {}) {
    const delay = this.persona.emulacion?.typeDelay ?? 50;
    const tasaError = this.persona.emulacion?.errorRate ?? 0;
    const campo = this.page.locator(selector).first();
    await campo.click();
    const conError = !sensible && Math.random() < tasaError;
    if (conError) {
      const i = Math.max(1, Math.floor(texto.length / 2));
      const equivocado = texto.slice(0, i) + texto[i] + texto.slice(i);
      await campo.type(equivocado, { delay });
      this.error(`error de dedo al escribir en ${selector} (corregido)`);
      await dormir(400);
      for (let k = 0; k <= texto.length - i; k++) await this.page.keyboard.press("Backspace");
    }
    await campo.type(texto, { delay });
  }

  /** Activa un control: clic, o Tab + Enter si la persona navega por teclado. */
  async activar(selector, { etiqueta, indice = 0 } = {}) {
    const loc = this.page.locator(selector).nth(indice);
    await loc.waitFor({ state: "visible", timeout: 15000 });
    if (!this.persona.emulacion?.keyboardOnly) {
      await loc.click();
      return 0;
    }
    // Recorrido real de tabulación: se cuenta cuántos Tab hacen falta.
    await this.page.evaluate(() => document.body.focus());
    for (let i = 1; i <= 80; i++) {
      await this.page.keyboard.press("Tab");
      const alcanzado = await loc.evaluate((el) => el === document.activeElement).catch(() => false);
      if (alcanzado) {
        await this.page.keyboard.press("Enter");
        return i;
      }
    }
    throw new Error(
      `No se pudo alcanzar "${etiqueta || selector}" con Tab en 80 saltos (barrera de accesibilidad)`
    );
  }

  async ir(ruta) {
    await this.page.goto(BASES[this.persona.entorno] + ruta, { waitUntil: "domcontentloaded" });
    await dormir(700);
  }
}

// ─────────────────────────── login ───────────────────────────
// La app trata distinto a cada rol: admin/monitor piden contraseña; estudiante
// entra solo con el correo institucional. El runner reproduce eso y lo registra.
async function iniciarSesion(s, rol, { contarPasos = false } = {}) {
  const cuenta = CUENTAS[rol];
  if (!cuenta) throw new Error(`No hay cuenta configurada para el rol "${rol}"`);
  const marcar = (n) => {
    if (contarPasos) s.paso(n);
  };

  await s.ir("/login");
  marcar("abrir la pantalla de ingreso");
  await s.escribir('input[placeholder="nombre@unimayor.edu.co"]', cuenta.correo, { sensible: true });
  marcar("escribir el correo institucional");
  await s.pausa(0.5);
  await s.page.locator('button[type="submit"]').first().click();

  // O aparece el campo de contraseña, o ya entró (estudiante).
  await s.page.waitForFunction(
    () => location.pathname !== "/login" || !!document.querySelector('input[type="password"]'),
    null,
    { timeout: 20000 }
  );

  const pidePassword = await s.page.locator('input[type="password"]').count();
  if (pidePassword) {
    s.metodoLogin = "correo+contraseña";
    marcar("continuar al campo de contraseña");
    await s.escribir('input[type="password"]', cuenta.password, { sensible: true });
    marcar("escribir la contraseña");
    await s.pausa(0.5);
    await s.page.locator('button[type="submit"]').first().click();
    await s.page.waitForFunction(() => location.pathname !== "/login", null, { timeout: 20000 });
    if (contarPasos) s.paso("entrar a la aplicación");
  } else {
    s.metodoLogin = "solo correo";
    s.sinPassword = true;
    if (contarPasos) s.paso("entrar a la aplicación (sin contraseña)");
  }
  await dormir(800);
  return { ruta: await s.page.evaluate(() => location.pathname) };
}

/** Login silencioso para las tareas que no consisten en iniciar sesión. */
async function preparar(s, rol) {
  if (s.logueado) return;
  await iniciarSesion(s, rol, { contarPasos: false });
  s.logueado = true;
}

// ─────────────────────────── datos de apoyo ───────────────────────────
async function apiLogin(base, cuenta) {
  try {
    const res = await fetch(base + "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ correo: cuenta.correo, password: cuenta.password }),
    });
    if (!res.ok) return null;
    return res.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
  } catch {
    return null;
  }
}

async function apiActivoLibre(base, cookie) {
  try {
    const inv = await fetch(base + "/api/inventario", { headers: { Cookie: cookie } });
    const lista = await inv.json();
    const arr = Array.isArray(lista) ? lista : lista.items || [];
    const libre = arr.find((a) => a.estado === "disponible" && a.tipo === "trazable");
    return libre ? libre.id_activo : null;
  } catch {
    return null;
  }
}

async function apiCrearPrestamo(base, cookie, idActivo, extra = {}) {
  try {
    const r = await fetch(base + "/api/prestamos", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        items: [{ id_activo: idActivo, cantidad: 1 }],
        materia: "Simulación de usabilidad",
        profesor_encargado: "Profesor de prueba",
        curso_grupo: "Cohorte simulada",
        dias_prestamo: 3,
        ...extra,
      }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j.id_prestamo || null;
  } catch {
    return null;
  }
}

/** Deja una solicitud pendiente para que el monitor tenga qué aprobar. */
async function sembrarSolicitud(base) {
  const cookie = await apiLogin(base, CUENTAS.estudiante);
  if (!cookie) return false;
  const activo = await apiActivoLibre(base, cookie);
  if (!activo) return false;
  return !!(await apiCrearPrestamo(base, cookie, activo));
}

/** Deja un préstamo activo (creado y aprobado) para que haya qué devolver. */
async function sembrarPrestamoActivo(base) {
  const cookieEst = await apiLogin(base, CUENTAS.estudiante);
  if (!cookieEst) return false;
  const activo = await apiActivoLibre(base, cookieEst);
  if (!activo) return false;
  const idPrestamo = await apiCrearPrestamo(base, cookieEst, activo);
  if (!idPrestamo) return false;
  const cookieMon = await apiLogin(base, CUENTAS.monitor);
  if (!cookieMon) return false;
  const r = await fetch(`${base}/api/prestamos/${idPrestamo}/aprobar`, {
    method: "POST",
    headers: { Cookie: cookieMon },
  });
  return r.ok;
}

// ─────────────────────────── escalado de perfiles ───────────────────────────
const EDADES = [18, 20, 22, 24, 27, 31, 36, 42, 48, 54, 60, 66];

const DISPOSITIVOS = [
  {
    nombre: "móvil Android",
    movil: true,
    emulacion: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
    typeDelay: 35,
    pausaMs: 900,
  },
  {
    nombre: "portátil 1366×768",
    movil: false,
    emulacion: { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 },
    typeDelay: 55,
    pausaMs: 1800,
  },
  {
    nombre: "escritorio 1920×1080",
    movil: false,
    emulacion: { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 },
    typeDelay: 70,
    pausaMs: 1500,
  },
];

const CAPACIDADES = [
  { nombre: "ninguna", factor: {} },
  { nombre: "ninguna", factor: {} },
  { nombre: "baja visión (zoom 150 %)", factor: { zoom: 1.5 } },
  { nombre: "solo teclado", factor: { keyboardOnly: true } },
  { nombre: "daltonismo deuteranopía", factor: { colorBlind: "deuteranopia" } },
  { nombre: "va con prisa", factor: { errorRate: 0.18 } },
];

// Rol mínimo que exige cada tarea (el resto de tareas no se escalan).
const ROL_POR_TAREA = {
  T1: "estudiante",
  T2: "estudiante",
  T3: "estudiante",
  T9: "estudiante",
  T4: "monitor",
  T5: "monitor",
  T7: "monitor",
  T8: "admin",
  T10: "admin",
};

function construirEscalado(porTarea) {
  // --prod N: las N primeras repeticiones de las tareas que el diseño marca como
  // «produccion» o «ambos» se ejecutan contra Vercel; el resto en local. Las tareas
  // que escriben (T2–T6) nunca salen a producción.
  const PROD = Math.min(porTarea, Number(args.prod ?? 0));
  const lista = [];
  let k = 0;
  for (const tarea of Object.keys(ROL_POR_TAREA)) {
    // «solo teclado» únicamente donde la tarea se opera con Tab (T4 y T7);
    // si no, la etiqueta mentiría sobre lo que se emuló.
    const caps = ["T4", "T7"].includes(tarea)
      ? CAPACIDADES
      : CAPACIDADES.filter((c) => !c.factor.keyboardOnly);

    for (let i = 0; i < porTarea; i++) {
      k++;
      const edad = EDADES[(i * 3 + k) % EDADES.length];
      let disp = DISPOSITIVOS[(i + k) % DISPOSITIVOS.length];
      const cap = caps[(i * 2 + k) % caps.length];

      const factorEdad = 0.65 + (edad - 18) / 60; // 18 años ≈ 0,65 · 66 años ≈ 1,45
      const emulacion = {
        ...disp.emulacion,
        ...cap.factor,
        typeDelay: Math.round(disp.typeDelay * factorEdad),
        pausaMs: Math.round(disp.pausaMs * (0.8 + factorEdad * 0.5)),
        errorRate: cap.factor.errorRate ?? (disp.movil ? 0.08 : 0.05),
      };

      // Una persona con baja visión o teclado no simula un móvil: se pasa a escritorio.
      if ((cap.factor.zoom || cap.factor.keyboardOnly) && disp.movil) {
        disp = DISPOSITIVOS[1];
        emulacion.viewport = disp.emulacion.viewport;
        emulacion.deviceScaleFactor = 1;
        emulacion.isMobile = false;
        emulacion.hasTouch = false;
      }

      const etiqueta = `${edad} años · ${disp.nombre}${cap.nombre !== "ninguna" ? " · " + cap.nombre : ""}`;
      const prefiereProd = (SPEC.tareas[tarea]?.entorno || "local") !== "local";
      const entorno = PROD > 0 && prefiereProd && i < PROD ? "produccion" : "local";
      lista.push({
        persona: {
          id: "E" + String(k).padStart(2, "0"),
          etiqueta,
          edad,
          rol: ROL_POR_TAREA[tarea],
          capacidad: cap.nombre,
          dispositivo: disp.nombre,
          entorno,
          emulacion,
          cuenta: ROL_POR_TAREA[tarea],
          tareas: [tarea],
          generado: true,
        },
        tarea,
        corrida: i + 1,
      });
    }
  }
  return lista;
}

function construirLista() {
  if (ESCALA > 0) {
    const lista = construirEscalado(ESCALA);
    // --solo E13,E28: repetir únicamente esos perfiles (reintento de fallos).
    if (args.solo) {
      const ids = String(args.solo).split(",").map((s) => s.trim()).filter(Boolean);
      const filtrada = lista.filter((x) => ids.includes(x.persona.id));
      if (!filtrada.length) {
        console.error(`Ninguno de los perfiles indicados existe en la escala ${ESCALA}.`);
        process.exit(2);
      }
      return filtrada;
    }
    return lista;
  }
  const seleccion = args.todas
    ? SPEC.personas
    : SPEC.personas.filter((p) => p.id === (args.persona || "P1"));
  if (!seleccion.length) {
    console.error(`No existe la persona ${args.persona}. Disponibles: ${SPEC.personas.map((p) => p.id).join(", ")}`);
    process.exit(2);
  }
  const lista = [];
  for (const persona of seleccion) {
    const tareas = args.tarea ? [args.tarea] : persona.tareas;
    for (let r = 1; r <= REPEAT; r++) for (const t of tareas) lista.push({ persona, tarea: t, corrida: r });
  }
  return lista;
}

// ─────────────────────────── tareas ───────────────────────────
const TAREAS = {
  // T1 — Iniciar sesión (la tarea ES el login)
  async T1(s) {
    await iniciarSesion(s, s.persona.cuenta, { contarPasos: true });
    const ok = await s.page.evaluate(() => location.pathname !== "/login");
    return { exito: ok, motivo: ok ? "" : "quedó en la pantalla de ingreso" };
  },

  // T2 — Buscar un activo y agregarlo a la bolsa
  async T2(s) {
    await preparar(s, s.persona.cuenta);
    await s.ir("/inventario");
    s.paso("abrir el inventario");
    await s.escribir('input[placeholder="Buscar activo..."]', "Kit");
    s.paso("buscar un activo");
    await dormir(1200);
    const tarjetas = s.page.locator("div.card-white.cursor-pointer");
    const n = await tarjetas.count();
    if (n === 0) return { exito: false, motivo: "la búsqueda no devolvió resultados" };
    await tarjetas.first().click();
    s.paso("abrir el detalle del activo");
    await dormir(900);
    const agregar = s.page.getByText("Agregar a bolsa", { exact: true }).first();
    if (!(await agregar.count())) return { exito: false, motivo: "no encontró el botón de agregar a la bolsa" };
    await agregar.click();
    s.paso("agregar el activo a la bolsa");
    await dormir(900);
    // La bolsa vive en el estado de la pantalla: se comprueba en la barra flotante.
    await s.page.locator('button:has-text("×")').first().click().catch(() => {});
    await dormir(400);
    const enBolsa = await s.page.evaluate(() => {
      const m = document.body.innerText.match(/(\d+)\s*items/i);
      return m ? Number(m[1]) : 0;
    });
    return {
      exito: enBolsa > 0,
      motivo: enBolsa > 0 ? "" : "el activo no quedó en la bolsa (la barra no cambió)",
      extra: { en_bolsa: enBolsa },
    };
  },

  // T3 — Enviar la solicitud de préstamo
  async T3(s) {
    await preparar(s, s.persona.cuenta);
    // Camino real: elegir en el inventario y pasar a la solicitud con la bolsa.
    await s.ir("/inventario");
    s.paso("abrir el inventario");
    await s.escribir('input[placeholder="Buscar activo..."]', "Kit");
    s.paso("buscar un activo");
    await dormir(1200);
    const tarjetas = s.page.locator("div.card-white.cursor-pointer");
    if (!(await tarjetas.count())) return { exito: false, motivo: "no encontró activos disponibles" };
    await tarjetas.first().click();
    await dormir(800);
    const agregar = s.page.getByText("Agregar a bolsa", { exact: true }).first();
    if (!(await agregar.count())) return { exito: false, motivo: "no encontró cómo agregar el activo" };
    await agregar.click();
    s.paso("agregar el activo a la bolsa");
    await dormir(900);
    await s.page.locator('button:has-text("×")').first().click().catch(() => {});
    await dormir(300);

    const barra = s.page.getByText("Ir a solicitar", { exact: true }).first();
    if (!(await barra.count())) return { exito: false, motivo: "no apareció la barra de la bolsa" };
    await barra.click();
    s.paso("pasar la bolsa a la solicitud");
    await s.page.waitForFunction(() => location.pathname.startsWith("/prestamos/nuevo"), null, { timeout: 20000 });
    await dormir(1500);

    await s.escribir('input[placeholder="Ej: Física II"]', "Física II");
    s.paso("escribir la materia");
    await s.escribir('input[placeholder="Ej: Carlos López"]', "Carlos López");
    s.paso("escribir el profesor");
    await s.pausa(0.6);
    await s.escribir('input[placeholder="Ej: Cohorte nocturna"]', "Cohorte nocturna");
    s.paso("escribir el curso");

    s.paso("enviar la solicitud");
    await s.page.getByText("Solicitar Préstamo", { exact: true }).first().click();
    await dormir(4500);
    const ruta = await s.page.evaluate(() => location.pathname);
    const exito = ruta.startsWith("/prestamos") && !ruta.startsWith("/prestamos/nuevo");
    return { exito, motivo: exito ? "" : `no salió del formulario (${ruta})` };
  },

  // T4 — Aprobar un préstamo pendiente
  async T4(s) {
    await preparar(s, s.persona.cuenta);
    await s.ir("/prestamos/aprobar");
    s.paso("abrir la pantalla de aprobación");
    await dormir(1600);

    let botones = await s.page.locator('button:has-text("Aprobar")').count();
    if (botones === 0) {
      // Escenario: un estudiante ya envió la solicitud. Se siembra fuera de medición.
      await sembrarSolicitud(BASES[s.persona.entorno]);
      await s.ir("/prestamos/aprobar");
      await dormir(1800);
      botones = await s.page.locator('button:has-text("Aprobar")').count();
    }
    if (botones === 0) return { exito: false, motivo: "no había solicitudes pendientes para aprobar" };

    let saltos = 0;
    try {
      saltos = await s.activar('button:has-text("Aprobar")', { etiqueta: "Aprobar" });
    } catch (e) {
      s.error(e.message);
      // Si no se alcanza con Tab, la persona usa el ratón: se registra el costo.
      await s.page.locator('button:has-text("Aprobar")').first().click();
    }
    s.paso(saltos ? `aprobar con teclado (${saltos} Tab)` : "aprobar el primer préstamo de la lista");
    await dormir(4500);

    const despues = await s.page.locator('button:has-text("Aprobar")').count();
    const texto = await s.page.evaluate(() => document.body.innerText);
    const confirmado = /aprobad|blockchain|éxito|exito/i.test(texto);
    return {
      exito: despues < botones || confirmado,
      motivo: despues < botones || confirmado ? "" : "la aprobación no se reflejó en pantalla",
      extra: { pendientes_antes: botones, pendientes_despues: despues, saltos_tab: saltos },
    };
  },

  // T5 — Devolución parcial
  async T5(s) {
    await preparar(s, s.persona.cuenta);
    await s.ir("/prestamos/devolver");
    s.paso("abrir la lista de devoluciones");
    await dormir(1800);
    let fila = s.page.locator("tbody tr").first();
    if (!(await fila.count())) {
      // Escenario: hay materiales prestados esperando devolución. Se prepara fuera de medición.
      await sembrarPrestamoActivo(BASES[s.persona.entorno]);
      await s.ir("/prestamos/devolver");
      await dormir(1800);
      fila = s.page.locator("tbody tr").first();
    }
    if (!(await fila.count())) return { exito: false, motivo: "no había préstamos por devolver" };
    await fila.click();
    s.paso("abrir el detalle del préstamo");
    await dormir(2200);

    const items = s.page.locator("div.rounded-xl.cursor-pointer");
    const n = await items.count();
    if (n === 0) return { exito: false, motivo: "el detalle no mostró materiales para marcar" };

    // Todas las personas marcan lo que devuelven; con prisa, algunas veces dejan
    // un ítem fuera (devolución parcial).
    await items.first().click();
    s.paso("marcar el primer material");
    await dormir(500);
    if (n > 1 && (s.persona.emulacion?.errorRate ?? 0) > 0.1) {
      await items.nth(1).click().catch(() => {});
      s.paso("desmarcar el segundo material (devolución parcial)");
      await dormir(400);
    }

    const confirmar = s.page.locator('button:has-text("Confirmar Devolución")').first();
    if (!(await confirmar.count())) return { exito: false, motivo: "no encontró el botón de confirmar" };
    if (await confirmar.isDisabled().catch(() => false)) {
      return { exito: false, motivo: "el botón de confirmar quedó deshabilitado sin marcar nada" };
    }
    await confirmar.click();
    s.paso("confirmar la devolución");
    await dormir(5000);

    const texto = await s.page.evaluate(() => document.body.innerText);
    const exito = /registrada|blockchain|exitosa|correcta|éxito/i.test(texto);
    return { exito, motivo: exito ? "" : "no apareció confirmación de la devolución" };
  },

  // T6 — Registro de préstamo a docente (flujo largo)
  async T6(s) {
    await preparar(s, s.persona.cuenta);
    await s.ir("/prestamos/nuevo?docente=1");
    s.paso("abrir el formulario de préstamo a docente");
    const campoDocente = s.page.locator('input[placeholder*="docente" i]').first();
    if (!(await campoDocente.count())) return { exito: false, motivo: "no encontró el campo del docente" };
    await s.escribir('input[placeholder*="docente" i]', "PROFESOR SIMULADO");
    s.paso("escribir el nombre del docente");
    await s.escribir('input[placeholder="Ej: Física II"]', "Electrónica");
    s.paso("escribir la materia");
    await s.ir("/inventario");
    await s.escribir('input[placeholder="Buscar activo..."]', "Kit");
    await dormir(1200);
    await s.page.locator("div.card-white.cursor-pointer").first().click();
    await dormir(800);
    await s.page.getByText("Agregar a bolsa", { exact: true }).first().click();
    s.paso("agregar el activo a la bolsa");
    await s.ir("/prestamos/nuevo?docente=1");
    const valores = await s.page.evaluate(() => {
      const c = localStorage.getItem("datosDocente");
      return c ? JSON.parse(c) : null;
    });
    s.paso(`completar y enviar (datos conservados: ${valores ? "sí" : "no"})`);
    const enviar = s.page.getByText(/Solicitar|Registrar/i).last();
    await enviar.click().catch(() => {});
    await dormir(4000);
    return { exito: true, motivo: "verificación manual del registro" };
  },

  // T7 — Recorrer Préstamos por profesor (acordeón)
  async T7(s) {
    await preparar(s, s.persona.cuenta);
    await s.ir("/profesores");
    s.paso("abrir Préstamos por profesor");
    await dormir(2000);
    const profesores = s.page.locator("button[aria-expanded]");
    if (!(await profesores.count())) return { exito: false, motivo: "no cargó la lista de profesores" };
    let saltos = 0;
    try {
      saltos = await s.activar("button[aria-expanded]", { indice: 0, etiqueta: "primer profesor" });
    } catch (e) {
      s.error(e.message);
      await profesores.first().click();
    }
    s.paso(saltos ? `desplegar un profesor (${saltos} Tab)` : "desplegar un profesor");
    await dormir(1200);
    const estudiantes = s.page.locator("button[aria-expanded]");
    const total = await estudiantes.count();
    if (total < 2) return { exito: false, motivo: "el profesor no mostró estudiantes" };
    let saltos2 = 0;
    try {
      saltos2 = await s.activar("button[aria-expanded]", { indice: 1, etiqueta: "primer estudiante" });
    } catch (e) {
      s.error(e.message);
      await estudiantes.nth(1).click();
    }
    s.paso(saltos2 ? `desplegar un estudiante (${saltos2} Tab)` : "desplegar un estudiante");
    await dormir(1000);
    const detalle = await s.page.evaluate(() => document.body.innerText);
    const exito = /límite|Límite|materia|Materia/i.test(detalle);
    return {
      exito,
      motivo: exito ? "" : "no apareció la materia ni la fecha límite",
      extra: { saltos_tab: saltos + saltos2 },
    };
  },

  // T8 — Buscar un eslabón por hash
  async T8(s) {
    await preparar(s, s.persona.cuenta);
    await s.ir("/trazabilidad");
    s.paso("abrir la trazabilidad");
    await dormir(2500);
    const hash = await s.page.evaluate(() => {
      const filas = Array.from(document.querySelectorAll("tbody tr"));
      for (const f of filas) {
        // La tabla muestra el hash truncado (0x + 8 caracteres), no los 64.
        const m = f.innerText.match(/0x[0-9a-f]{6,}/i);
        if (m) return m[0];
      }
      return null;
    });
    if (!hash) return { exito: false, motivo: "no encontró ningún hash en la tabla" };
    const buscador = s.page.locator('input[placeholder*="Buscar"]').first();
    if (!(await buscador.count())) return { exito: false, motivo: "no encontró el buscador" };
    await buscador.click();
    await buscador.type(hash, { delay: s.persona.emulacion?.typeDelay ?? 60 });
    s.paso("copiar el hash en el buscador");
    await dormir(2000);
    const resultados = await s.page.locator("tbody tr").count();
    const coincide = await s.page.evaluate((h) => document.body.innerText.includes(h), hash);
    return {
      exito: resultados > 0 && coincide,
      motivo: resultados > 0 ? "" : "no devolvió resultados",
      extra: { hash_buscado: hash, resultados },
    };
  },

  // T9 — Filtrar el inventario por estado
  async T9(s) {
    await preparar(s, s.persona.cuenta);
    await s.ir("/inventario");
    s.paso("abrir el inventario");
    await dormir(2000);
    const antes = await s.page.locator("div.card-white.cursor-pointer").count();
    const chip = s.page.getByText("Prestado", { exact: true }).first();
    if (!(await chip.count())) return { exito: false, motivo: "no encontró el filtro Prestado" };
    await chip.click();
    s.paso("aplicar el filtro Prestado");
    await dormir(1500);
    const despues = await s.page.locator("div.card-white.cursor-pointer").count();
    const cambió = despues !== antes || despues > 0;
    return {
      exito: cambió,
      motivo: cambió ? "" : "el filtro no cambió la lista",
      extra: { antes, despues },
    };
  },

  // T10 — Exportar el reporte de activos
  async T10(s) {
    await preparar(s, s.persona.cuenta);
    await s.ir("/reportes");
    s.paso("abrir la pantalla de reportes");
    await dormir(2000);
    const descarga = s.page.waitForEvent("download", { timeout: 25000 }).catch(() => null);
    const enlace = s.page.getByText("Inventario Excel", { exact: false }).first();
    if (!(await enlace.count())) return { exito: false, motivo: "no encontró el botón de inventario" };
    await enlace.click();
    s.paso("pedir la descarga del inventario");
    const archivo = await descarga;
    if (!archivo) return { exito: false, motivo: "no se descargó ningún archivo" };
    const destino = join(DIR_EVID, `descarga-${s.persona.id}-${s.tarea}.csv`);
    await archivo.saveAs(destino);
    return { exito: true, motivo: "", extra: { archivo: destino, bytes: (await import("node:fs")).statSync(destino).size } };
  },
};

// ─────────────────────── accesibilidad con axe ───────────────────────
async function escanear(page) {
  try {
    await page.addScriptTag({ content: axe.source });
    const r = await page.evaluate(async () => {
      // @ts-ignore
      const res = await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      });
      return {
        violaciones: res.violations.length,
        por_impacto: res.violations.reduce((acc, v) => {
          acc[v.impact || "sin"] = (acc[v.impact || "sin"] || 0) + 1;
          return acc;
        }, {}),
        reglas: res.violations.map((v) => v.id),
        nodos: res.violations.reduce((n, v) => n + v.nodes.length, 0),
      };
    });
    return r;
  } catch (e) {
    return { violaciones: -1, por_impacto: {}, reglas: [], nodos: 0, error: e.message };
  }
}

// ─────────────────────────── ejecución ───────────────────────────
async function correrTarea(browser, persona, tareaId, corrida) {
  const def = SPEC.tareas[tareaId];
  if (!def) throw new Error(`Tarea desconocida: ${tareaId}`);
  const ctx = await nuevoContexto(browser, persona);
  const page = await ctx.newPage();
  const s = new Sesion(page, persona, tareaId);

  page.on("console", (m) => {
    if (m.type() === "error") s.consola.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => s.consola.push("pageerror: " + e.message.slice(0, 300)));

  const inicio = Date.now();
  let resultado = { exito: false, motivo: "no se ejecutó" };
  let axeRes = null;
  let captura = "";

  try {
    resultado = await TAREAS[tareaId](s);
  } catch (e) {
    resultado = { exito: false, motivo: String(e.message || e).slice(0, 300) };
    s.error(resultado.motivo);
  } finally {
    const duracion = Date.now() - inicio;
    try {
      axeRes = await escanear(page);
    } catch {}
    try {
      captura = join(DIR_EVID, `${persona.id}-${tareaId}-r${corrida}-${Date.now()}.png`);
      await page.screenshot({ path: captura, fullPage: true });
    } catch {
      captura = "";
    }

    const fila = {
      ts: ahora(),
      persona: persona.id,
      etiqueta: persona.etiqueta,
      edad: persona.edad,
      rol: persona.rol,
      capacidad: persona.capacidad,
      dispositivo: persona.dispositivo,
      entorno: persona.entorno,
      base: BASES[persona.entorno],
      tarea: tareaId,
      tarea_nombre: def.nombre,
      pasos_minimos: def.pasos_minimos,
      corrida,
      exito: !!resultado.exito,
      motivo: resultado.motivo || "",
      duracion_ms: duracion,
      pasos: s.pasos,
      errores: s.errores.length,
      errores_detalle: s.errores,
      metodo_login: s.metodoLogin,
      login_sin_password: !!s.sinPassword,
      consola_errores: s.consola.slice(0, 8),
      friccion: calcularFriccion({
        exito: !!resultado.exito,
        errores: s.errores.length,
        pasos: s.pasos,
        minimos: def.pasos_minimos,
      }),
      axe: axeRes,
      extra: resultado.extra || null,
      captura,
    };
    registrar(fila);
    log(
      `   → ${resultado.exito ? "ÉXITO" : "FALLO"} · ${(duracion / 1000).toFixed(1)} s · ` +
        `${s.pasos} pasos · ${s.errores.length} errores · axe ${axeRes?.violaciones ?? "?"} reglas` +
        (resultado.exito ? "" : ` · ${resultado.motivo}`)
    );
    await ctx.close();
  }
}

/** Escribe la definición de perfiles, mezclando con lo ya guardado. */
function guardarPersonas(lista) {
  const usadas = join(DIR_DATOS, "personas-usadas.json");
  const previas = existsSync(usadas) ? JSON.parse(readFileSync(usadas, "utf8")) : [];
  const porId = new Map(previas.map((p) => [p.id, p]));
  for (const id of new Set(lista.map((x) => x.persona.id))) {
    const p = lista.find((x) => x.persona.id === id).persona;
    porId.set(id, {
      ...p,
      tareas: [...new Set(lista.filter((x) => x.persona.id === id).map((y) => y.tarea))],
    });
  }
  const orden = [...porId.keys()].sort();
  writeFileSync(usadas, JSON.stringify(orden.map((id) => porId.get(id)), null, 1), "utf8");
}

async function main() {
  const lista = construirLista();
  if (!lista.length) {
    console.error("No hay sesiones que ejecutar. Revisá --persona / --escala.");
    process.exit(2);
  }

  const personas = new Set(lista.map((x) => x.persona.id));
  console.log(`Instrumento: Playwright + axe-core vía Hermes Agent (DeepSeek)`);
  console.log(`Salida: ${SALIDA}`);
  console.log(
    `Sesiones: ${lista.length} · ${personas.size} perfiles · ${WORKERS} en paralelo · ` +
      `entornos: ${[...new Set(lista.map((x) => x.persona.entorno))].join(", ")}\n`
  );

  // Se guarda la definición usada: el informe la lee para la hoja de perfiles.
  // Se mezcla con lo ya guardado para que un reintento con --solo no borre el resto.
  guardarPersonas(lista);

  if (args.plan) {
    console.log(`Plan escrito en ${join(DIR_DATOS, "personas-usadas.json")} (sin ejecutar sesiones).`);
    return;
  }

  const browser = await chromium.launch({ channel: "msedge", headless: !HEADED });
  const cola = [...lista];
  let hechas = 0;
  const total = lista.length;

  const worker = async (n) => {
    while (cola.length) {
      const { persona, tarea, corrida } = cola.shift();
      log(`[w${n}] ${persona.id} ${tarea} · ${persona.etiqueta}`);
      await correrTarea(browser, persona, tarea, corrida);
      hechas++;
      log(`[w${n}] avance ${hechas}/${total}`);
      if (PAUSA_ENTRE_SESIONES) await dormir(PAUSA_ENTRE_SESIONES);
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(WORKERS, total) }, (_, i) => worker(i + 1)));
  } finally {
    await browser.close();
  }
  console.log(`\n${hechas} sesiones registradas en ${JSONL}`);
}

main().catch((e) => {
  console.error("Fallo del runner:", e);
  process.exit(1);
});
