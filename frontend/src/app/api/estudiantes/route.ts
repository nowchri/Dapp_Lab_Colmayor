import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
export const dynamic = "force-dynamic";

export async function GET() {
  const usuario = await getSessionUser();
  if (!usuario || usuario.rol !== "admin") {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  const pool = getPool();
  const r = await pool.query(
    `SELECT p.id_perfil, p.codigo_estudiantil, p.cedula, p.nombre_completo, p.correo_institucional,
            p.telefono, p.rol,
            i.intentos, i.bloqueado_hasta,
            (i.bloqueado_hasta IS NOT NULL AND i.bloqueado_hasta > NOW()) AS bloqueado
       FROM perfiles p
       LEFT JOIN intentos_login i ON i.correo = p.correo_institucional
      WHERE p.rol = 'estudiante'
      ORDER BY p.nombre_completo`
  );
  return NextResponse.json(r.rows);
}
