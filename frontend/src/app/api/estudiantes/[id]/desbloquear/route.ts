import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";

/**
 * POST /api/estudiantes/[id]/desbloquear — el admin quita el bloqueo de login.
 * Borra la fila de intentos_login de ese correo: la cuenta vuelve a tener
 * sus intentos completos y el contador de bloqueos vuelve a cero.
 */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const usuario = await getSessionUser();
  if (!usuario || usuario.rol !== "admin") {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  try {
    const pool = getPool();
    const perfil = await pool.query(
      "SELECT correo_institucional FROM perfiles WHERE id_perfil = $1 AND rol = 'estudiante'",
      [params.id]
    );
    if (perfil.rows.length === 0) {
      return NextResponse.json({ error: "Estudiante no encontrado" }, { status: 404 });
    }
    const correo = String(perfil.rows[0].correo_institucional);
    const borrado = await pool.query("DELETE FROM intentos_login WHERE correo = $1", [correo]);
    return NextResponse.json({ ok: true, estaba_bloqueado: (borrado.rowCount ?? 0) > 0, correo });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
