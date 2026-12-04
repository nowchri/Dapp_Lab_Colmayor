// 08-profesores.mjs — Agrupa préstamos por profesor sin distinguir tildes,
// mayúsculas ni espacios de más.
//
// Uso: node scripts/migracion/08-profesores.mjs
//
// - agrega prestamos.profesor_norm (nullable, aditiva: no rompe el código viejo)
// - crea el índice
// - rellena las filas existentes
//
// Idempotente. Lee DATABASE_URL de frontend/.env (local o Neon según el entorno).

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(__dirname, "..", "..");

const env = readFileSync(join(RAIZ, "frontend", ".env"), "utf8");
// Permite apuntar a otra base sin editar el .env (p. ej. aplicar en Neon).
const URL_DB = (process.env.DATABASE_URL || "")
  .replace(/[?&]channel_binding=[^&]*/g, "") ||
  env.split(/\r?\n/).filter((l) => l.startsWith("DATABASE_URL=")).pop()
    .slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
const host = (URL_DB.match(/@([^/:]+)/) || [])[1] || "";

// Misma normalización que frontend/src/lib/texto.ts
const normalizar = (s) =>
  String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const db = new pg.Client({ connectionString: URL_DB, ssl: host.includes("neon.tech") ? { rejectUnauthorized: false } : undefined });
await db.connect();
console.log(`Base: ${host}/${URL_DB.split("/").pop().split("?")[0]}`);

await db.query(`ALTER TABLE prestamos ADD COLUMN IF NOT EXISTS profesor_norm text`);
console.log("columna profesor_norm: ok");
await db.query(`CREATE INDEX IF NOT EXISTS idx_prestamos_profesor_norm ON prestamos(profesor_norm)`);
console.log("índice: ok");

const { rows } = await db.query(
  `SELECT id_prestamo, profesor_encargado, nombre_docente
   FROM prestamos
   WHERE (profesor_encargado IS NOT NULL AND profesor_encargado <> '')
      OR (nombre_docente IS NOT NULL AND nombre_docente <> '')`
);

let cambios = 0;
for (const r of rows) {
  const nombre = r.profesor_encargado || r.nombre_docente || "";
  const norm = nombre ? normalizar(nombre) : null;
  const res = await db.query(
    `UPDATE prestamos SET profesor_norm = $1
     WHERE id_prestamo = $2 AND (profesor_norm IS DISTINCT FROM $1)`,
    [norm, r.id_prestamo]
  );
  cambios += res.rowCount;
}
console.log(`prestamos con profesor: ${rows.length} · actualizados: ${cambios}`);

const resumen = await db.query(
  `SELECT profesor_norm, count(*)::int n, min(profesor_encargado) ejemplo
   FROM prestamos WHERE profesor_norm IS NOT NULL
   GROUP BY profesor_norm ORDER BY n DESC LIMIT 8`
);
console.log("\nGrupos (top 8):");
for (const r of resumen.rows) console.log(`  ${String(r.n).padStart(3)}  ${r.ejemplo}  → "${r.profesor_norm}"`);

const sinNorm = await db.query(
  `SELECT count(*)::int n FROM prestamos
   WHERE profesor_norm IS NULL AND (profesor_encargado <> '' OR nombre_docente <> '')`
);
console.log(`\nPendientes de normalizar: ${sinNorm.rows[0].n}`);

await db.end();
