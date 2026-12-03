import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";

// GET /api/prestamos/profesores?page=1&porPagina=5
// Agrupa los préstamos por profesor (clave normalizada) y devuelve, dentro de
// cada profesor, sus estudiantes con materia y activos.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const usuario = await getSessionUser();
  if (!usuario || (usuario.rol !== "admin" && usuario.rol !== "monitor")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const sp = new URL(request.url).searchParams;
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);
  const porPagina = Math.min(50, Math.max(1, parseInt(sp.get("porPagina") || "5", 10) || 5));
  const offset = (page - 1) * porPagina;

  try {
    const pool = getPool();

    const totalRes = await pool.query(
      `SELECT count(DISTINCT profesor_norm)::int AS total
       FROM prestamos
       WHERE profesor_norm IS NOT NULL AND profesor_norm <> ''`
    );
    const total = totalRes.rows[0].total;

    // Una fila por profesor: nombre más repetido, nº de estudiantes y préstamos.
    const profRes = await pool.query(
      `SELECT p.profesor_norm AS norm,
              mode() WITHIN GROUP (ORDER BY p.profesor_encargado) AS profesor,
              count(DISTINCT p.id_estudiante)::int AS estudiantes,
              count(*)::int AS prestamos,
              count(*) FILTER (WHERE p.estado_general IN ('activo','mora'))::int AS en_curso
       FROM prestamos p
       WHERE p.profesor_norm IS NOT NULL AND p.profesor_norm <> ''
       GROUP BY p.profesor_norm
       ORDER BY mode() WITHIN GROUP (ORDER BY p.profesor_encargado)
       LIMIT $1 OFFSET $2`,
      [porPagina, offset]
    );

    const norms = profRes.rows.map((r) => r.norm);

    // Detalle: un renglón por préstamo del profesor con sus activos.
    const detRes = norms.length
      ? await pool.query(
          `SELECT p.profesor_norm AS norm,
                  pe.nombre_completo AS estudiante,
                  p.id_prestamo,
                  p.materia,
                  p.curso_grupo,
                  p.estado_general,
                  p.fecha_inicio,
                  p.fecha_limite,
                  COALESCE(
                    array_agg(a.nombre_activo ORDER BY a.nombre_activo)
                      FILTER (WHERE a.id_activo IS NOT NULL),
                    '{}'
                  ) AS activos
           FROM prestamos p
           JOIN perfiles pe ON pe.id_perfil = p.id_estudiante
           LEFT JOIN detalles_prestamo d ON d.id_prestamo = p.id_prestamo
           LEFT JOIN activos a ON a.id_activo = d.id_activo
           WHERE p.profesor_norm = ANY($1::text[])
           GROUP BY p.id_prestamo, p.profesor_norm, pe.nombre_completo, p.materia,
                    p.curso_grupo, p.estado_general, p.fecha_inicio, p.fecha_limite
           ORDER BY pe.nombre_completo, p.fecha_inicio DESC`,
          [norms]
        )
      : { rows: [] };

    const items = profRes.rows.map((p) => ({
      profesor: p.profesor || p.norm,
      norm: p.norm,
      estudiantes: p.estudiantes,
      prestamos: p.prestamos,
      en_curso: p.en_curso,
      detalle: detRes.rows
        .filter((d) => d.norm === p.norm)
        .map((d) => ({
          estudiante: d.estudiante,
          id_prestamo: d.id_prestamo,
          materia: d.materia,
          curso_grupo: d.curso_grupo,
          estado: d.estado_general,
          fecha_inicio: d.fecha_inicio,
          fecha_limite: d.fecha_limite,
          activos: d.activos,
        })),
    }));

    return NextResponse.json({
      total,
      pagina: page,
      porPagina,
      paginas: Math.max(1, Math.ceil(total / porPagina)),
      items,
    });
  } catch (error: any) {
    console.error("[prestamos/profesores]", error.message);
    return NextResponse.json({ error: "Error al agrupar por profesor" }, { status: 500 });
  }
}
