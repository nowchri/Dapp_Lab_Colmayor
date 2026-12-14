import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
export const dynamic = "force-dynamic";

export async function GET() {
  const usuario = await getSessionUser();
  if (!usuario) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  const pool = getPool();
  const r = await pool.query("SELECT * FROM areas ORDER BY nombre_area");
  return NextResponse.json(r.rows);
}