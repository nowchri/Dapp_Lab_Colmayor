import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import bcrypt from "bcryptjs";
import { crearSesion, limpiarSesionesVencidas } from "@/lib/auth";

// Límite de intentos fallidos por correo (solo admin/monitor).
// Se guarda en la tabla `intentos_login` para que valga en cualquier instancia
// del servidor (serverless) y sobreviva a un reinicio. Si la tabla no existe
// todavía, cae a un respaldo en memoria sin romper el login.
const MAX_INTENTOS = 5;
const BLOQUEO_MS = 15 * 60 * 1000;

type Intento = { intentos: number; bloqueado_hasta: Date | string | null };

const respaldo = new Map<string, Intento>();
let usaTabla = true;

async function leerIntento(email: string): Promise<Intento> {
  if (usaTabla) {
    try {
      const r = await getPool().query(
        "SELECT intentos, bloqueado_hasta FROM intentos_login WHERE correo = $1",
        [email]
      );
      return r.rows[0] ?? { intentos: 0, bloqueado_hasta: null };
    } catch {
      usaTabla = false;
      console.warn("[login] intentos_login no disponible; respaldo en memoria");
    }
  }
  return respaldo.get(email) ?? { intentos: 0, bloqueado_hasta: null };
}

async function guardarIntento(email: string, intentos: number, bloqueadoHasta: Date | null) {
  if (usaTabla) {
    try {
      await getPool().query(
        `INSERT INTO intentos_login (correo, intentos, bloqueado_hasta, actualizado)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (correo) DO UPDATE
           SET intentos = EXCLUDED.intentos,
               bloqueado_hasta = EXCLUDED.bloqueado_hasta,
               actualizado = now()`,
        [email, intentos, bloqueadoHasta]
      );
      return;
    } catch {
      usaTabla = false;
    }
  }
  respaldo.set(email, { intentos, bloqueado_hasta: bloqueadoHasta });
}

async function limpiarIntento(email: string) {
  if (usaTabla) {
    try {
      await getPool().query("DELETE FROM intentos_login WHERE correo = $1", [email]);
      return;
    } catch {
      usaTabla = false;
    }
  }
  respaldo.delete(email);
}

function setCookies(res: NextResponse, sid: string, user: { id_perfil: string; rol: string }) {
  res.cookies.set("session", sid, { httpOnly: true, path: "/", maxAge: 30 * 60, sameSite: "lax" });
  res.cookies.set("userRol", user.rol, { httpOnly: false, path: "/", maxAge: 30 * 60, sameSite: "lax" });
  res.cookies.set("userId", String(user.id_perfil), { httpOnly: false, path: "/", maxAge: 30 * 60, sameSite: "lax" });
}

export async function POST(request: NextRequest) {
  try {
    const { correo, password } = await request.json().catch(() => ({ correo: "", password: "" }));

    if (!correo || !/^[^@\s]+@unimayor\.edu\.co$/i.test(String(correo))) {
      return NextResponse.json({ error: "Correo institucional invalido. Debe terminar en @unimayor.edu.co" }, { status: 400 });
    }

    const email = correo.toLowerCase().trim();
    const pool = getPool();
    const r = await pool.query(
      "SELECT id_perfil, nombre_completo, rol, password_hash FROM perfiles WHERE correo_institucional = $1",
      [email]
    );

    if (r.rows.length === 0) {
      return NextResponse.json({ error: "No estas registrado. Verifica tu correo o contacta al administrador." }, { status: 401 });
    }

    const user = r.rows[0];
    const esPrivilegiado = user.rol === "admin" || user.rol === "monitor";
    let primerIngreso = false;

    // ── Admin/Monitor: contraseña obligatoria ──
    if (esPrivilegiado) {
      // Primer ingreso: aún no tiene contraseña asignada → sesión + crear contraseña
      if (!user.password_hash) {
        primerIngreso = true;
      } else {
        // Sin contraseña enviada → pedirla
        if (!password) {
          return NextResponse.json({ error: "Tu cuenta requiere contraseña", requiere_password: true }, { status: 400 });
        }

        const reg = await leerIntento(email);
        const hasta = reg.bloqueado_hasta ? new Date(reg.bloqueado_hasta).getTime() : 0;

        if (hasta > Date.now()) {
          const min = Math.ceil((hasta - Date.now()) / 60000);
          return NextResponse.json({ error: `Demasiados intentos. Probá de nuevo en ${min} min.` }, { status: 429 });
        }

        // Si el bloqueo ya expiró, el contador vuelve a cero.
        const previos = hasta > 0 ? 0 : reg.intentos;

        // Verificar contraseña
        const ok = await bcrypt.compare(String(password), user.password_hash);
        if (!ok) {
          const nuevo = previos + 1;
          const bloquearHasta = nuevo >= MAX_INTENTOS ? new Date(Date.now() + BLOQUEO_MS) : null;
          await guardarIntento(email, nuevo, bloquearHasta);
          if (bloquearHasta) {
            return NextResponse.json({ error: `Demasiados intentos fallidos. Cuenta bloqueada 15 min.` }, { status: 429 });
          }
          return NextResponse.json({ error: `Contraseña incorrecta. Quedan ${MAX_INTENTOS - nuevo} intentos.` }, { status: 401 });
        }
        await limpiarIntento(email);
      }
    }

    // ── Sesión persistente en BD ──
    await limpiarSesionesVencidas();
    const sid = await crearSesion({
      id_perfil: user.id_perfil,
      rol: user.rol,
      nombre_completo: user.nombre_completo,
    });

    const userSeguro = { id_perfil: user.id_perfil, nombre_completo: user.nombre_completo, rol: user.rol };
    const res = NextResponse.json({ ok: true, user: userSeguro, ...(primerIngreso ? { primer_ingreso: true } : {}) });
    setCookies(res, sid, userSeguro);
    return res;
  } catch (e: any) {
    console.error("[login]", e);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
