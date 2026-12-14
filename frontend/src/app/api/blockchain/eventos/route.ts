import { NextResponse } from "next/server";
import { getEventosRecientes } from "@/lib/cadena";
import { getSessionUser } from "@/lib/auth";
export const dynamic = "force-dynamic";

// GET /api/blockchain/eventos — eventos recientes de la cadena (dashboard)
export async function GET() {
  const usuario = await getSessionUser();
  if (!usuario) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  try {
    const eventos = await getEventosRecientes(20);
    return NextResponse.json(eventos);
  } catch (error: any) {
    console.error("[blockchain/eventos]", error.message);
    return NextResponse.json({ error: "Error al consultar eventos" }, { status: 500 });
  }
}
