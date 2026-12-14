/**
 * cadena.ts — Registro de trazabilidad encadenado en PostgreSQL
 * (Opción A: simulación con Node — cero gas, infinitas operaciones)
 *
 * Cada eslabón guarda: tipo, préstamo, estudiante, monitor, activo,
 * estado, ubicación, fecha — y su hash keccak256 liga al anterior (prev_hash).
 * Si alguien modifica un registro del pasado, la cadena se rompe.
 *
 * El contrato de Amoy y las funciones on-chain de lib/polygon.ts quedan
 * intactos como respaldo (ver docs/ANCLAJE_AMOY.md para anclar la cadena).
 */

import crypto from "node:crypto";
import { ethers } from "ethers";
import type { PoolClient } from "pg";
import { getPool } from "@/lib/db";

/** Clave fija del bloqueo consultivo que serializa los añadidos a la cadena. */
const CHAIN_LOCK_KEY = 8020_2026;

/**
 * Anclaje de la cadena con un secreto del servidor (CADENA_ANCLA_SECRET).
 *
 * El sello es un HMAC-SHA256 de la cabeza (id_registro | hash_cabeza | total).
 * Sin el secreto (vive en las variables de entorno, no en la base) un atacante
 * con acceso a la base puede recalcular los hashes de la cadena, pero no este
 * sello: la verificación detecta la manipulación.
 *
 * Límite conocido: si el atacante borra los últimos eslabones JUNTO con sus
 * sellos, o restaura una copia vieja completa, la cadena restante sigue siendo
 * válida. Eso solo lo cubriría un anclaje externo (Amoy, sello publicado fuera).
 */
function firmarAncla(idRegistro: string | number, hashCabeza: string, total: number): string | null {
  const secreto = process.env.CADENA_ANCLA_SECRET || "";
  if (!secreto) return null;
  return crypto
    .createHmac("sha256", secreto)
    .update(`ancla|${idRegistro}|${hashCabeza}|${total}`)
    .digest("hex");
}

export interface EslabonData {
  assetHash: string;
  id_activo: string;
  estado: string;
  ubicacion: string;
}

interface Registro extends EslabonData {
  tipo: "loan" | "return";
  id_prestamo: string;
  id_estudiante: string;
  id_monitor: string;
  loan_hash: string;
  student_hash: string;
  monitor_hash: string;
}

/** Hash del monitor (nunca su identidad real en claro). */
export function computeMonitorHash(monitorId: string): string {
  return ethers.keccak256(ethers.toUtf8Bytes(`monitor:${monitorId}`));
}

/**
 * Hash encadenado: liga el registro al anterior (prev_hash).
 *
 * v1 — fórmula original: cubre los hashes derivados, pero NO los IDs de las
 *      columnas, así que cambiar id_activo/id_prestamo no se detectaba.
 * v2 — añade los IDs al mensaje: alterar cualquiera de ellos rompe la verificación.
 * Los eslabones antiguos se verifican con v1 según su columna hash_version.
 */
function hashRegistro(
  reg: Registro,
  prevHash: string | null,
  fecha: Date,
  version: 1 | 2 = 2
): string {
  const base = `${reg.tipo}|${reg.loan_hash}|${reg.assetHash}|${reg.student_hash}|${reg.monitor_hash}|${reg.estado}|${reg.ubicacion}|${fecha.toISOString()}|${prevHash || "GENESIS"}`;
  const mensaje =
    version === 2
      ? `${base}|${reg.id_prestamo}|${reg.id_activo}|${reg.id_estudiante}|${reg.id_monitor}|v2`
      : base;
  return ethers.keccak256(ethers.toUtf8Bytes(mensaje));
}

/**
 * Registra movimientos en la cadena. Devuelve los hash_registro generados
 * (uno por activo), en el mismo formato que antes se usaba para tx hashes.
 */
export async function registrarEnCadena(
  tipo: "loan" | "return",
  id_prestamo: string,
  loanHash: string,
  items: EslabonData[],
  studentHash: string,
  idEstudiante: string,
  idMonitor: string,
  /** Cliente de una transacción ya abierta por quien llama (p. ej. la aprobación). */
  cliente?: PoolClient
): Promise<string[]> {
  if (items.length === 0) return [];

  const propio = !cliente;
  const client: PoolClient = cliente ?? (await getPool().connect());

  try {
    if (propio) await client.query("BEGIN");

    // Serializa los añadidos a la cadena: sin esto, dos aprobaciones simultáneas
    // leen el mismo último eslabón y crean una bifurcación. El bloqueo se libera
    // solo al confirmar o revertir la transacción.
    await client.query("SELECT pg_advisory_xact_lock($1)", [CHAIN_LOCK_KEY]);

    // Último eslabón de la cadena (ya con el bloqueo tomado)
    const last = await client.query(
      "SELECT hash_registro FROM registro_blockchain ORDER BY id_registro DESC LIMIT 1"
    );
    let prevHash: string | null = last.rows.length > 0 ? last.rows[0].hash_registro : null;

    const monitorHash = computeMonitorHash(idMonitor);
    const hashes: string[] = [];
    let ultimoId: string | number | null = null;

    for (const item of items) {
      const reg: Registro = {
        tipo,
        id_prestamo,
        id_estudiante: idEstudiante,
        id_monitor: idMonitor,
        loan_hash: loanHash,
        student_hash: studentHash,
        monitor_hash: monitorHash,
        assetHash: item.assetHash,
        id_activo: item.id_activo,
        estado: item.estado,
        ubicacion: item.ubicacion,
      };
      const fecha = new Date();
      const hash = hashRegistro(reg, prevHash, fecha);

      const ins = await client.query(
        `INSERT INTO registro_blockchain
           (tipo, id_prestamo, id_estudiante, id_monitor, id_activo, loan_hash, asset_hash, student_hash, monitor_hash, estado, ubicacion, prev_hash, hash_registro, fecha, hash_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 2)
         RETURNING id_registro`,
        [tipo, id_prestamo, idEstudiante, idMonitor, item.id_activo, loanHash, item.assetHash, studentHash, monitorHash, item.estado, item.ubicacion, prevHash, hash, fecha]
      );

      hashes.push(hash);
      prevHash = hash; // el siguiente eslabón apunta a este
      ultimoId = ins.rows[0].id_registro;
    }

    await anclarCabeza(client, ultimoId, prevHash as string);

    if (propio) await client.query("COMMIT");
    return hashes;
  } catch (err) {
    if (propio) await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    if (propio) client.release();
  }
}

/** Graba un sello HMAC de la cabeza actual. No falla si falta la tabla o el secreto. */
async function anclarCabeza(client: PoolClient, idRegistro: string | number | null, hashCabeza: string) {
  if (idRegistro === null) return;
  // SAVEPOINT: si el sello falla, la transacción de la aprobación sigue viva.
  await client.query("SAVEPOINT ancla");
  try {
    const tabla = await client.query("SELECT to_regclass('public.cadena_anclas') AS t");
    if (!tabla.rows[0]?.t) {
      await client.query("RELEASE SAVEPOINT ancla");
      return;
    }
    const total = await client.query("SELECT count(*)::int AS n FROM registro_blockchain");
    const sello = firmarAncla(idRegistro, hashCabeza, total.rows[0].n);
    if (!sello) {
      await client.query("RELEASE SAVEPOINT ancla");
      return; // sin CADENA_ANCLA_SECRET no se sella
    }
    await client.query(
      "INSERT INTO cadena_anclas (id_registro, hash_cabeza, total_eslabones, hmac) VALUES ($1, $2, $3, $4)",
      [idRegistro, hashCabeza, total.rows[0].n, sello]
    );
    await client.query("RELEASE SAVEPOINT ancla");
  } catch (e: any) {
    await client.query("ROLLBACK TO SAVEPOINT ancla").catch(() => {});
    console.warn("[cadena] no se pudo grabar el ancla:", e?.message || e);
  }
}

/**
 * Verifica la integridad de toda la cadena.
 *
 * Comprueba DOS cosas, no una:
 *   1. que cada prev_hash coincida con el hash_registro del eslabón anterior;
 *   2. que cada hash_registro se pueda recalcular desde el contenido del eslabón.
 * Lo segundo detecta alteraciones de contenido o de hash final aunque la cadena
 * siga "encadenada".
 */
export async function verificarCadena(): Promise<{
  ok: boolean;
  registros: number;
  rotoEn?: number;
  motivo?: "encadenamiento" | "contenido" | "anclaje";
  anclado: boolean;
}> {
  const pool = getPool();
  const res = await pool.query(
    `SELECT id_registro, tipo, id_prestamo, id_estudiante, id_monitor, id_activo, loan_hash,
            asset_hash, student_hash, monitor_hash, estado, ubicacion,
            prev_hash, hash_registro, fecha, hash_version
     FROM registro_blockchain ORDER BY id_registro ASC`
  );
  const rows = res.rows;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];

    // 1. Encadenamiento
    const expectPrev = i === 0 ? null : rows[i - 1].hash_registro;
    if (r.prev_hash !== expectPrev) {
      return { ok: false, registros: rows.length, rotoEn: r.id_registro, motivo: "encadenamiento", anclado: false };
    }

    // 2. Contenido: recalcular el hash con los mismos campos del insert.
    //    String() replica la coerción del template literal original (null → "null").
    const reg = {
      tipo: r.tipo,
      id_prestamo: r.id_prestamo,
      id_estudiante: r.id_estudiante,
      id_monitor: r.id_monitor,
      loan_hash: r.loan_hash,
      student_hash: r.student_hash,
      monitor_hash: r.monitor_hash,
      assetHash: r.asset_hash,
      id_activo: r.id_activo,
      estado: String(r.estado),
      ubicacion: String(r.ubicacion),
    } as Registro;

    // 2. Contenido: se recalcula con las dos fórmulas conocidas.
    //    v2 liga los IDs; v1 es la original. El eslabón es válido si coincide con
    //    alguna (según su versión); si alguien altera el contenido, no coincide con
    //    ninguna y la verificación falla.
    const v2 = hashRegistro(reg, r.prev_hash, new Date(r.fecha), 2);
    const v1 = hashRegistro(reg, r.prev_hash, new Date(r.fecha), 1);
    if (v2 !== r.hash_registro && v1 !== r.hash_registro) {
      return { ok: false, registros: rows.length, rotoEn: r.id_registro, motivo: "contenido", anclado: false };
    }
  }

  // 3. Anclaje: la cabeza actual debe coincidir con el último sello HMAC.
  //    Detecta que alguien recalcule los hashes de la cadena (2.1 y 2.2) sin
  //    conocer el secreto del servidor.
  let anclado = false;
  try {
    const tabla = await pool.query("SELECT to_regclass('public.cadena_anclas') AS t");
    if (tabla.rows[0]?.t) {
      const a = await pool.query(
        "SELECT id_registro, hash_cabeza, total_eslabones, hmac FROM cadena_anclas ORDER BY id_ancla DESC LIMIT 1"
      );
      if (a.rows.length > 0) {
        const ancla = a.rows[0];
        const ultima = rows[rows.length - 1];
        const cabezaOk =
          String(ancla.id_registro) === String(ultima.id_registro) &&
          ancla.hash_cabeza === ultima.hash_registro &&
          Number(ancla.total_eslabones) === rows.length;
        const esperado = firmarAncla(ancla.id_registro, ancla.hash_cabeza, Number(ancla.total_eslabones));
        if (!cabezaOk || !esperado || esperado !== ancla.hmac) {
          return { ok: false, registros: rows.length, rotoEn: Number(ultima.id_registro), motivo: "anclaje", anclado: false };
        }
        anclado = true;
      }
    }
  } catch (e: any) {
    console.warn("[cadena] no se pudo verificar el anclaje:", e?.message || e);
  }
  return { ok: true, registros: rows.length, anclado };
}

/** Eventos recientes para el dashboard. */
export async function getEventosRecientes(limit = 5) {
  const pool = getPool();
  const res = await pool.query(
    `SELECT r.tipo, r.asset_hash, r.loan_hash, r.student_hash, r.hash_registro, r.fecha, a.nombre_activo
     FROM registro_blockchain r
     LEFT JOIN activos a ON a.id_activo = r.id_activo
     ORDER BY r.id_registro DESC LIMIT $1`,
    [limit]
  );
  return res.rows.map(r => ({
    event: r.tipo === "loan" ? "Prestamo" : "Devolucion",
    assetHash: r.asset_hash,
    loanHash: r.loan_hash,
    studentHash: r.student_hash,
    hash: r.hash_registro,
    activo: r.nombre_activo || "",
    timestamp: r.fecha.toLocaleString("es-CO"),
  }));
}

/** Libro contable: eslabones paginados con nombres resueltos.
 *  `idActivo` limita el libro a los movimientos de un activo concreto. */
export async function getCadena(page = 1, limit = 30, busqueda = "", idActivo = "") {
  const pool = getPool();
  const offset = (page - 1) * limit;
  const q = busqueda.trim();
  const activo = idActivo.trim();

  const cond: string[] = [];
  const params: (string | number)[] = [];
  if (activo) {
    params.push(activo);
    cond.push(`r.id_activo = $${params.length}::uuid`);
  }
  if (q) {
    params.push(q);
    const n = params.length;
    cond.push(`(a.nombre_activo ILIKE '%' || $${n} || '%'
                OR pe.nombre_completo ILIKE '%' || $${n} || '%'
                OR r.hash_registro ILIKE '%' || $${n} || '%'
                OR r.loan_hash ILIKE '%' || $${n} || '%')`);
  }
  const where = cond.length ? `WHERE ${cond.join(" AND ")}` : "";

  const totalRes = await pool.query(
    `SELECT count(*) FROM registro_blockchain r
     LEFT JOIN activos a ON a.id_activo = r.id_activo
     LEFT JOIN perfiles pe ON pe.id_perfil = r.id_estudiante ${where}`,
    params
  );

  const res = await pool.query(
    `SELECT r.id_registro, r.tipo, r.estado, r.ubicacion, r.asset_hash, r.loan_hash,
            r.student_hash, r.monitor_hash,
            r.hash_registro, r.prev_hash, r.fecha,
            a.nombre_activo,
            pe.nombre_completo AS estudiante_nombre,
            pm.nombre_completo AS monitor_nombre
     FROM registro_blockchain r
     LEFT JOIN activos a ON a.id_activo = r.id_activo
     LEFT JOIN perfiles pe ON pe.id_perfil = r.id_estudiante
     LEFT JOIN perfiles pm ON pm.id_perfil = r.id_monitor
     ${where}
     ORDER BY r.id_registro DESC
     LIMIT $${params.length + 1}::int OFFSET $${params.length + 2}::int`,
    [...params, limit, offset]
  );

  return {
    total: Number(totalRes.rows[0].count),
    pagina: page,
    limite: limit,
    items: res.rows,
  };
}
