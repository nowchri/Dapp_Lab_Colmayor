import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";

// GET /api/inventario/[id]/prestamo-actual
// Devuelve quién tiene el activo ahora y, si está libre, el último préstamo.
// Solo monitor/admin: el listado público de inventario no expone nombres.
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const usuario = await getSessionUser();
  if (!usuario || (usuario.rol !== "monitor" && usuario.rol !== "admin")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  try {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT p.id_prestamo,
              pe.nombre_completo AS estudiante,
              p.profesor_encargado,
              p.nombre_docente,
              p.materia,
              p.fecha_inicio,
              p.fecha_limite,
              p.estado_general,
              (d.esta_devuelto = false AND p.estado_general IN ('activo','mora')) AS es_actual
       FROM detalles_prestamo d
       JOIN prestamos p ON p.id_prestamo = d.id_prestamo
       JOIN perfiles pe ON pe.id_perfil = p.id_estudiante
       WHERE d.id_activo = $1
       ORDER BY (d.esta_devuelto = false AND p.estado_general IN ('activo','mora')) DESC,
                p.fecha_inicio DESC
       LIMIT 1`,
      [params.id]
    );

    const r = rows[0];
    if (!r) return NextResponse.json({ prestamo: null });

    return NextResponse.json({
      prestamo: {
        id_prestamo: r.id_prestamo,
        estudiante: r.estudiante,
        profesor: r.profesor_encargado || r.nombre_docente || null,
        materia: r.materia,
        fecha_inicio: r.fecha_inicio,
        fecha_limite: r.fecha_limite,
        estado: r.estado_general,
        es_actual: r.es_actual,
      },
    });
  } catch (error: any) {
    console.error("[inventario/prestamo-actual]", error.message);
    return NextResponse.json({ error: "Error al consultar el préstamo" }, { status: 500 });
  }
}
