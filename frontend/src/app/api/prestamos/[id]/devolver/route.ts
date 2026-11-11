import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { computeLoanHash, computeAssetHash, computeStudentHash } from "@/lib/polygon";
import { registrarEnCadena } from "@/lib/cadena";

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const usuario = await getSessionUser();
  const rol = usuario?.rol || "";
  const userId = usuario?.id_perfil || "";
  if (rol !== "monitor" && rol !== "admin") {
    return NextResponse.json({ error: "Solo monitores pueden registrar devoluciones" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const { items_devueltos } = body;
  const id_prestamo = params.id;
  const pool = getPool();
  const client = await pool.connect();

  try {
    // Toda la devolución es una sola transacción.
    await client.query("BEGIN");

    // Bloquea el préstamo: dos devoluciones simultáneas del mismo préstamo se serializan.
    const prestamo = await client.query(
      "SELECT id_estudiante FROM prestamos WHERE id_prestamo = $1 FOR UPDATE",
      [id_prestamo]
    );
    if (prestamo.rows.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Préstamo no encontrado" }, { status: 404 });
    }
    const idEstudiante = prestamo.rows[0].id_estudiante;

    // Solo los renglones PENDIENTES del préstamo. Lo que ya está devuelto no se
    // vuelve a procesar: así una devolución parcial no repite eslabones ni reabre
    // materiales ya cerrados, aunque el cliente mande todos los ítems.
    const pendientes = await client.query(
      `SELECT dp.id_detalle, dp.id_activo, dp.cantidad_entregada, a.codigo_qr, a.tipo, ar.nombre_area
       FROM detalles_prestamo dp
       JOIN activos a ON a.id_activo = dp.id_activo
       LEFT JOIN categorias c ON a.id_categoria = c.id_categoria
       LEFT JOIN areas ar ON c.id_area = ar.id_area
       WHERE dp.id_prestamo = $1 AND dp.esta_devuelto = false`,
      [id_prestamo]
    );

    const payload = new Map<string, any>(
      (Array.isArray(items_devueltos) ? items_devueltos : []).map((i: any) => [String(i.id_detalle), i])
    );
    const aProcesar = pendientes.rows.filter((d: any) => payload.has(String(d.id_detalle)));

    if (aProcesar.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({
        success: true,
        hash: null,
        devueltos: 0,
        mensaje: "No había materiales pendientes que devolver",
      });
    }

    // 1. Eslabones de devolución (solo de lo que realmente se devuelve)
    const loanHash = computeLoanHash(id_prestamo);
    const studentHash = computeStudentHash(idEstudiante);
    const eslabones = aProcesar.map((d: any) => ({
      assetHash: computeAssetHash(d.codigo_qr || d.id_activo),
      id_activo: d.id_activo,
      estado: payload.get(String(d.id_detalle))?.estado_final || "disponible",
      ubicacion: d.nombre_area || "",
    }));

    let returnHashes: string[] = [];
    try {
      returnHashes = await registrarEnCadena(
        "return", id_prestamo, loanHash, eslabones, studentHash, idEstudiante, userId || "", client
      );
      console.log(`[cadena] Devolución registrada: ${returnHashes.length} eslabones`);
    } catch (err: any) {
      // Si la trazabilidad no se puede registrar, se revierte toda la devolución:
      // es preferible reintentar antes que dejar el inventario sin eslabón.
      await client.query("ROLLBACK");
      console.error("[cadena] Error registrando devolución:", err?.message || err);
      return NextResponse.json({ error: "No se pudo registrar la trazabilidad. Reintentá." }, { status: 502 });
    }

    // 2. Actualizar base (mismos ids que ya tenemos, sin subconsultas)
    for (const d of aProcesar) {
      const info = payload.get(String(d.id_detalle)) || {};
      const estadoFinal = info.estado_final || "disponible";
      const obs = info.observacion || null;

      await client.query(
        `UPDATE detalles_prestamo
         SET esta_devuelto = true, observacion_devolucion = $1
         WHERE id_detalle = $2 AND id_prestamo = $3`,
        [obs, d.id_detalle, id_prestamo]
      );

      await client.query("UPDATE activos SET estado = $1 WHERE id_activo = $2", [estadoFinal, d.id_activo]);

      if (obs) {
        await client.query(
          "UPDATE activos SET observaciones_iniciales = $1 WHERE id_activo = $2",
          [obs, d.id_activo]
        );
      }

      // Consumibles: devolver el stock entregado
      if (d.tipo === "consumible") {
        await client.query(
          `UPDATE activos SET stock_actual = stock_actual + $1
           WHERE id_activo = $2 AND tipo = 'consumible'`,
          [d.cantidad_entregada, d.id_activo]
        );
      }

      // Restaurar el kit padre si ya no le queda ningún componente fuera
      const parentInfo = await client.query(
        "SELECT id_activo_padre FROM activos WHERE id_activo = $1 AND id_activo_padre IS NOT NULL",
        [d.id_activo]
      );
      if (parentInfo.rows.length > 0) {
        const parentId = parentInfo.rows[0].id_activo_padre;
        const fuera = await client.query(
          "SELECT COUNT(*)::int AS cnt FROM activos WHERE id_activo_padre = $1 AND estado IN ('prestado','incompleto')",
          [parentId]
        );
        if (fuera.rows[0].cnt === 0) {
          await client.query("UPDATE activos SET estado = 'disponible' WHERE id_activo = $1", [parentId]);
        }
      }
    }

    // 3. ¿Quedan materiales sin devolver? Si no, se cierra el préstamo.
    const restantes = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM detalles_prestamo dp
       JOIN activos a ON a.id_activo = dp.id_activo
       WHERE dp.id_prestamo = $1 AND dp.esta_devuelto = false AND a.tipo = 'trazable'`,
      [id_prestamo]
    );
    if (restantes.rows[0].cnt === 0) {
      await client.query(
        "UPDATE prestamos SET estado_general = 'devuelto', fecha_cierre_total = NOW(), id_monitor_validador = $1 WHERE id_prestamo = $2",
        [userId, id_prestamo]
      );
    }

    await client.query("COMMIT");

    return NextResponse.json({
      success: true,
      hash: returnHashes.join(",") || null,
      devueltos: aProcesar.length,
      pendientes: pendientes.rows.length - aProcesar.length,
    });
  } catch (error: any) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("[devolver]", error?.message || error);
    return NextResponse.json({ error: "Error al registrar la devolución" }, { status: 500 });
  } finally {
    client.release();
  }
}
