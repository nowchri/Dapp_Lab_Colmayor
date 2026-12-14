// 10-bloqueos-intentos.mjs — cuenta cuántas veces se bloqueó una cuenta.
//
// Con `bloqueos > 0`, el login aplica el margen reducido (4 intentos en vez de 5)
// cuando la ventana de bloqueo ya venció. Aditiva e idempotente.
//
//   node scripts/migracion/10-bloqueos-intentos.mjs
//   DATABASE_URL="postgresql://...@neon..." node scripts/migracion/10-bloqueos-intentos.mjs

import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

async function url() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL.replace(/&?channel_binding=require/, "");
  const env = readFileSync(join(process.cwd(), "frontend", ".env"), "utf8");
  return env.match(/DATABASE_URL="?([^"\n]+)/)[1].replace(/&?channel_binding=require/, "");
}

const db = new pg.Client({ connectionString: await url() });
await db.connect();
try {
  const host = (await db.query("SELECT inet_server_addr()::text AS h")).rows[0].h;
  console.log(`aplicando en ${host || "local"}`);
  await db.query(
    "ALTER TABLE intentos_login ADD COLUMN IF NOT EXISTS bloqueos integer NOT NULL DEFAULT 0"
  );
  console.log("columna intentos_login.bloqueos: ok");
} finally {
  await db.end();
}
