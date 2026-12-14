import { NextRequest, NextResponse } from "next/server";
import { getCadena, verificarCadena } from "@/lib/cadena";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";

// GET /api/blockchain/cadena?page=1&limit=30&q=...&activo=<uuid>
// Libro contable: lectura para admin y monitor. `activo` limita el historial a
// un solo activo (timeline de préstamos y devoluciones).
export async function GET(request: NextRequest) {
  const usuario = await getSessionUser();
  if (!usuario || (usuario.rol !== "admin" && usuario.rol !== "monitor")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const sp = new URL(request.url).searchParams;
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(sp.get("limit") || "30", 10) || 30));
  const q = (sp.get("q") || "").trim();
  const activo = (sp.get("activo") || "").trim();

  try {
    const [cadena, verif] = await Promise.all([
      getCadena(page, limit, q, activo),
      verificarCadena(),
    ]);

    // Datos del activo consultado (encabezado del historial)
    let detalleActivo = null;
    if (activo && /^[0-9a-f-]{36}$/i.test(activo)) {
      const r = await getPool().query(
        `SELECT id_activo, nombre_activo, codigo_qr, estado, tipo
         FROM activos WHERE id_activo = $1`,
        [activo]
      );
      detalleActivo = r.rows[0] || null;
    }

    return NextResponse.json({
      ...cadena,
      cadena_ok: verif.ok,
      total_eslabones: verif.registros,
      // Diagnóstico: qué eslabón y por qué (encadenamiento o contenido alterado)
      roto_en: verif.rotoEn ?? null,
      motivo: verif.motivo ?? null,
      anclado: verif.anclado,
      activo: detalleActivo,
    });
  } catch (error: any) {
    console.error("[blockchain/cadena]", error.message);
    return NextResponse.json({ error: "Error al consultar la cadena" }, { status: 500 });
  }
}
