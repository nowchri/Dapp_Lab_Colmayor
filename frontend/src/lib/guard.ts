import { redirect } from "next/navigation";
import { getSessionUser, type UsuarioSesion } from "@/lib/auth";

/**
 * Guardas para páginas (server components).
 *
 * El rol se toma SIEMPRE de la sesión en base (getSessionUser), nunca de la
 * cookie `userRol`: esa cookie la puede escribir cualquiera desde el navegador.
 * El middleware solo comprueba que exista la cookie httpOnly `session`.
 */

export async function requireSession(): Promise<UsuarioSesion> {
  const usuario = await getSessionUser();
  if (!usuario) redirect("/login");
  return usuario;
}

export async function requireRole(roles: string[]): Promise<UsuarioSesion> {
  const usuario = await requireSession();
  if (!roles.includes(usuario.rol)) redirect("/dashboard");
  return usuario;
}
