// 12-anclas-cadena.mjs — tabla cadena_anclas + sello HMAC de la cabeza actual.
//
// El sello usa CADENA_ANCLA_SECRET (variable de entorno o frontend/.env).
// Si la cadena ya tiene eslabones y no hay ningún ancla, crea una para la cabeza.
// Idempotente.
//
//   node scripts/migracion/12-anclas-cadena.mjs
//   DATABASE_URL="..." CADENA_ANCLA_SECRET="..." node scripts/migracion/12-anclas-cadena.mjs

import { readFileSync } from "node:fs";
import { join } from "node:path";
import crypto from "node:crypto";
import pg from "pg";

function secreto() {
  if (process.env.CADENA_ANCLA_SECRET) return process.env.CADENA_ANCLA_SECRET.trim();
  try {
    const env = readFileSync(join(process.cwd(), "frontend", ".env"), "utf8");
    return (env.match(/^CADENA_ANCLA_SECRET=(.+)$/m) || [])[1]?.trim() || "";
  } catch {
    return "";
  }
}

async function url() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL.replace(/&?channel_binding=require/, "");
  const env = readFileSync(join(process.cwd(), "frontend", ".env"), "utf8");
  return env.match(/DATABASE_URL="?([^"\n]+)/)[1].replace(/&?channel_binding=require/, "");
}

const CLAVE = secreto();
if (!CLAVE) {
  console.error("Falta CADENA_ANCLA_SECRET (variable de entorno o frontend/.env).");
  process.exit(1);
}

const db = new pg.Client({ connectionString: await url() });
await db.connect();
try {
  const host = (await db.query("SELECT inet_server_addr()::text AS h")).rows[0].h;
  console.log(`aplicando en ${host || "local"}`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS cadena_anclas (
      id_ancla        bigserial PRIMARY KEY,
      id_registro     int8 NOT NULL,
      hash_cabeza     text NOT NULL,
      total_eslabones int  NOT NULL,
      hmac            text NOT NULL,
      creado          timestamptz NOT NULL DEFAULT now()
    )`);
  console.log("tabla cadena_anclas: ok");

  const anclas = (await db.query("SELECT count(*)::int AS n FROM cadena_anclas")).rows[0].n;
  const eslabones = (await db.query("SELECT count(*)::int AS n FROM registro_blockchain")).rows[0].n;

  if (anclas === 0 && eslabones > 0) {
    const ultimo = (
      await db.query("SELECT id_registro, hash_registro FROM registro_blockchain ORDER BY id_registro DESC LIMIT 1")
    ).rows[0];
    const hmac = crypto
      .createHmac("sha256", CLAVE)
      .update(`ancla|${ultimo.id_registro}|${ultimo.hash_registro}|${eslabones}`)
      .digest("hex");
    await db.query(
      "INSERT INTO cadena_anclas (id_registro, hash_cabeza, total_eslabones, hmac) VALUES ($1, $2, $3, $4)",
      [ultimo.id_registro, ultimo.hash_registro, eslabones, hmac]
    );
    console.log(`ancla inicial: eslabón ${ultimo.id_registro} · ${eslabones} eslabones`);
  } else {
    console.log(`anclas existentes: ${anclas} (no se crea otra)`);
  }
} finally {
  await db.end();
}
