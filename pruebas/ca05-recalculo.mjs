// ca05-recalculo.mjs — CA-05, casos del director (2.1 y 2.2).
//
//  2.1 recalculo   : editar un eslabón intermedio y recalcular su hash y el de
//                    todos los posteriores (atacante con acceso a la base).
//  2.2 reescritura : rehacer la cadena entera desde el primer eslabón alterado.
//
// En ambos casos el atacante conoce la fórmula del hash (es pública) y puede
// dejar la cadena autoconsistente. Lo que NO puede, si existe el anclaje con
// CADENA_ANCLA_SECRET, es falsificar el sello HMAC de la cabeza.
//
// El script altera, consulta la verificación real de la app
// (GET /api/blockchain/cadena), restaura las filas originales y vuelve a verificar.
//
// Uso:
//   node pruebas/ca05-recalculo.mjs recalculo
//   node pruebas/ca05-recalculo.mjs reescritura
//   SALIDA=.../pruebas node pruebas/ca05-recalculo.mjs todas
// Variables opcionales: BASE (http://localhost:3100), ADMIN_CORREO, ADMIN_PASSWORD.

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import pg from "pg";
import { ethers } from "ethers";

const BASE = process.env.BASE || "http://localhost:3100";
const ADMIN_CORREO = process.env.ADMIN_CORREO || "prueba.admin@unimayor.edu.co";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "Prueba2026*";
const SALIDA = process.env.SALIDA || "";

function dbUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL.replace(/&?channel_binding=require/, "");
  const env = readFileSync("frontend/.env", "utf8");
  return env.match(/DATABASE_URL="?([^"\n]+)/)[1].replace(/&?channel_binding=require/, "");
}

function hashDe(r, prevHash, version) {
  const base = `${r.tipo}|${r.loan_hash}|${r.asset_hash}|${r.student_hash}|${r.monitor_hash}|${r.estado}|${r.ubicacion}|${new Date(r.fecha).toISOString()}|${prevHash || "GENESIS"}`;
  const mensaje =
    Number(version) === 1
      ? base
      : `${base}|${r.id_prestamo}|${r.id_activo}|${r.id_estudiante}|${r.id_monitor}|v2`;
  return ethers.keccak256(ethers.toUtf8Bytes(mensaje));
}

let cookie = "";
async function login() {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ correo: ADMIN_CORREO, password: ADMIN_PASSWORD }),
  });
  if (!r.ok) throw new Error(`login admin → HTTP ${r.status}`);
  cookie = r.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
}

async function verificar() {
  const r = await fetch(`${BASE}/api/blockchain/cadena`, { headers: { Cookie: cookie } });
  const d = await r.json();
  return {
    http: r.status,
    cadena_ok: d.cadena_ok,
    total_eslabones: d.total_eslabones,
    anclado: d.anclado,
    roto_en: d.roto_en,
    motivo: d.motivo,
  };
}

async function main() {
  const caso = (process.argv[2] || "todas").toLowerCase();
  const casos = caso === "todas" ? ["recalculo", "reescritura"] : [caso];
  for (const c of casos) if (!["recalculo", "reescritura"].includes(c)) throw new Error(`caso desconocido: ${c}`);

  const db = new pg.Client({ connectionString: dbUrl() });
  await db.connect();
  await login();

  const salida = [];
  for (const c of casos) {
    const antes = await db.query(
      "SELECT * FROM registro_blockchain ORDER BY id_registro ASC"
    );
    const filas = antes.rows;
    if (filas.length < 3) throw new Error("cadena demasiado corta para el caso");

    const inicio = c === "recalculo" ? Math.floor(filas.length / 2) : 0;
    const orig = filas[inicio];
    const alterado = { ...orig, ubicacion: `${String(orig.ubicacion) || ""} (alterado)` };

    // 1) cambiar el contenido del eslabón elegido
    await db.query("UPDATE registro_blockchain SET ubicacion = $1 WHERE id_registro = $2", [
      alterado.ubicacion,
      orig.id_registro,
    ]);

    // 2) recalcular el hash de ese eslabón y de todos los posteriores
    let prev = inicio === 0 ? null : filas[inicio - 1].hash_registro;
    const cambios = [];
    for (let i = inicio; i < filas.length; i++) {
      const r = i === inicio ? alterado : filas[i];
      const h = hashDe(r, prev, r.hash_version);
      cambios.push({ id: r.id_registro, prev_hash: prev, hash_registro: h });
      prev = h;
    }
    for (const ch of cambios) {
      await db.query("UPDATE registro_blockchain SET prev_hash = $1, hash_registro = $2 WHERE id_registro = $3", [
        ch.prev_hash,
        ch.hash_registro,
        ch.id,
      ]);
    }

    const despues = await verificar();

    // 3) restaurar
    for (const r of filas) {
      await db.query(
        "UPDATE registro_blockchain SET prev_hash = $1, hash_registro = $2, ubicacion = $3 WHERE id_registro = $4",
        [r.prev_hash, r.hash_registro, r.ubicacion, r.id_registro]
      );
    }
    const restaurada = await verificar();

    const res = {
      caso: c === "recalculo" ? "2.1 recalculo" : "2.2 reescritura",
      eslabon_inicial: orig.id_registro,
      alteracion: `ubicacion: "${orig.ubicacion}" → "${alterado.ubicacion}"`,
      eslabones_recalculados: cambios.length,
      verificacion_tras_alterar: despues,
      verificacion_tras_restaurar: restaurada,
      detectado: despues.cadena_ok === false,
    };
    salida.push(res);
    console.log(JSON.stringify(res, null, 2));
  }

  await db.end();

  if (SALIDA) {
    mkdirSync(SALIDA, { recursive: true });
    const ruta = join(SALIDA, "integridad-recalculo.json");
    writeFileSync(ruta, JSON.stringify(salida, null, 2));
    console.log("guardado:", ruta);
  }
}

main().catch((e) => {
  console.error("ERROR:", e.message || e);
  process.exit(1);
});
