import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";

/**
 * GET /api/prestamos/[id]/detalles
 * Devuelve los items de un préstamo con datos del activo
 * + datos de contacto del estudiante (para recordatorios).
 *
 * Requiere sesión: monitor/admin ven cualquiera; un estudiante solo el suyo.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const usuario = await getSessionUser();
  if (!usuario) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  const pool = getPool();

  const dueno = await pool.query("SELECT id_estudiante FROM prestamos WHERE id_prestamo = $1", [params.id]);
  if (dueno.rows.length === 0) {
    return NextResponse.json({ error: "Prestamo no encontrado" }, { status: 404 });
  }
  const esGestor = usuario.rol === "monitor" || usuario.rol === "admin";
  if (!esGestor && String(dueno.rows[0].id_estudiante) !== String(usuario.id_perfil)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const result = await pool.query(
    `SELECT dp.*, a.nombre_activo as activo_nombre, a.tipo as activo_tipo, a.codigo_qr,
            pe.nombre_completo as estudiante_nombre, pe.telefono as estudiante_telefono,
            pe.correo_institucional as estudiante_correo
     FROM detalles_prestamo dp
     JOIN activos a ON dp.id_activo = a.id_activo
     JOIN prestamos p ON p.id_prestamo = dp.id_prestamo
     JOIN perfiles pe ON pe.id_perfil = p.id_estudiante
     WHERE dp.id_prestamo = $1
     ORDER BY a.tipo, a.nombre_activo`,
    [params.id]
  );

  return NextResponse.json(result.rows);
}
