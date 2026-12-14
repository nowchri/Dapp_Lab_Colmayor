import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import bcrypt from "bcryptjs";
import { crearSesion, limpiarSesionesVencidas } from "@/lib/auth";

/**
 * POST /api/auth/primer-ingreso
 * Crea la contraseña de una cuenta que todavía no tiene (cuentas migradas o
 * creadas por el administrador). Sin sesión: solicita correo + cédula + la
 * nueva contraseña, y exige que la cédula coincida con la del perfil.
 *
 * Solo funciona mientras la cuenta no tenga password_hash; después, el cambio
 * de contraseña se hace con sesión desde /api/auth/set-password.
 *
 * Body: { correo, cedula, password, password2 }
 */
const MAX_INTENTOS = 5;
const BLOQUEO_MS = 15 * 60 * 1000;

const soloDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const correo = String(body.correo || "").toLowerCase().trim();
    const cedula = soloDigitos(body.cedula);
    const password = body.password === undefined ? "" : String(body.password);
    const password2 = body.password2 === undefined ? password : String(body.password2);

    if (!correo || !/^[^@\s]+@unimayor\.edu\.co$/i.test(correo)) {
      return NextResponse.json({ error: "Correo institucional invalido" }, { status: 400 });
    }
    if (!cedula) {
      return NextResponse.json({ error: "Escribe tu número de cédula" }, { status: 400 });
    }
    if (!password || password.length < 6) {
      return NextResponse.json({ error: "La contraseña debe tener al menos 6 caracteres" }, { status: 400 });
    }
    if (password !== password2) {
      return NextResponse.json({ error: "Las contraseñas no coinciden" }, { status: 400 });
    }

    const pool = getPool();
    const r = await pool.query(
      "SELECT id_perfil, nombre_completo, rol, password_hash, cedula FROM perfiles WHERE correo_institucional = $1",
      [correo]
    );
    if (r.rows.length === 0) {
      return NextResponse.json({ error: "Los datos no coinciden con ninguna cuenta" }, { status: 401 });
    }
    const user = r.rows[0];
    if (user.password_hash) {
      return NextResponse.json(
        { error: "Esta cuenta ya tiene contraseña. Iniciá sesión con ella." },
        { status: 400 }
      );
    }

    // Límite de intentos (misma tabla que el login; si no existe, sin límite).
    const intento = async () => {
      try {
        const x = await pool.query(
          "SELECT intentos, bloqueado_hasta FROM intentos_login WHERE correo = $1",
          [correo]
        );
        return { existe: true, ...(x.rows[0] ?? { intentos: 0, bloqueado_hasta: null }) };
      } catch {
        return { existe: false, intentos: 0, bloqueado_hasta: null };
      }
    };

    const reg = await intento();
    const hasta = reg.bloqueado_hasta ? new Date(reg.bloqueado_hasta).getTime() : 0;
    if (hasta > Date.now()) {
      const min = Math.ceil((hasta - Date.now()) / 60000);
      return NextResponse.json({ error: `Demasiados intentos. Probá de nuevo en ${min} min.` }, { status: 429 });
    }

    const escrita = soloDigitos(user.cedula);
    if (!escrita || escrita !== cedula) {
      if (reg.existe) {
        const nuevo = (hasta > 0 ? 0 : reg.intentos) + 1;
        const bloquear = nuevo >= MAX_INTENTOS ? new Date(Date.now() + BLOQUEO_MS) : null;
        try {
          await pool.query(
            `INSERT INTO intentos_login (correo, intentos, bloqueado_hasta, actualizado)
             VALUES ($1, $2, $3, now())
             ON CONFLICT (correo) DO UPDATE
               SET intentos = EXCLUDED.intentos, bloqueado_hasta = EXCLUDED.bloqueado_hasta, actualizado = now()`,
            [correo, nuevo, bloquear]
          );
        } catch {}
        if (bloquear) {
          return NextResponse.json({ error: "Demasiados intentos fallidos. Cuenta bloqueada 15 min." }, { status: 429 });
        }
        return NextResponse.json(
          { error: `Los datos no coinciden con la cuenta. Quedan ${MAX_INTENTOS - nuevo} intentos.` },
          { status: 401 }
        );
      }
      return NextResponse.json({ error: "Los datos no coinciden con la cuenta" }, { status: 401 });
    }

    const hash = await bcrypt.hash(password, 10);
    // El WHERE password_hash IS NULL evita pisar una contraseña si dos
    // peticiones llegan a la vez.
    const upd = await pool.query(
      "UPDATE perfiles SET password_hash = $1 WHERE id_perfil = $2 AND password_hash IS NULL RETURNING id_perfil",
      [hash, user.id_perfil]
    );
    if (upd.rowCount === 0) {
      return NextResponse.json(
        { error: "Esta cuenta ya tiene contraseña. Iniciá sesión con ella." },
        { status: 400 }
      );
    }
    try {
      await pool.query("DELETE FROM intentos_login WHERE correo = $1", [correo]);
    } catch {}

    await limpiarSesionesVencidas();
    const sid = await crearSesion({
      id_perfil: String(user.id_perfil),
      rol: user.rol,
      nombre_completo: user.nombre_completo,
    });
    const res = NextResponse.json({
      ok: true,
      user: { id_perfil: String(user.id_perfil), nombre_completo: user.nombre_completo, rol: user.rol },
    });
    res.cookies.set("session", sid, { httpOnly: true, path: "/", maxAge: 30 * 60, sameSite: "lax" });
    res.cookies.set("userRol", user.rol, { httpOnly: false, path: "/", maxAge: 30 * 60, sameSite: "lax" });
    res.cookies.set("userId", String(user.id_perfil), { httpOnly: false, path: "/", maxAge: 30 * 60, sameSite: "lax" });
    return res;
  } catch (e: any) {
    console.error("[primer-ingreso]", e);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
