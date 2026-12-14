/**
 * middleware.ts — Solo comprueba que exista una sesión (cookie httpOnly `session`).
 *
 * El control por rol NO se hace aquí: se hace en cada página con getSessionUser()
 * (lib/guard.ts) y en cada ruta de la API consultando la sesión en la base.
 * La cookie `userRol` es manipulable desde el navegador y no sirve para decidir.
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const PUBLIC = ["/login", "/register", "/primer-ingreso"];

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // La API valida su propia sesión en cada ruta.
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname.startsWith("/icons") ||
    pathname.startsWith("/favicon")
  ) {
    return NextResponse.next();
  }

  const sessionId = request.cookies.get("session")?.value;

  // Ya autenticado que vuele a /login → dashboard.
  if (pathname === "/login" && sessionId) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  if (PUBLIC.some((r) => pathname.startsWith(r))) {
    return NextResponse.next();
  }

  if (!sessionId) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|icons|img|manifest.webmanifest|sw.js).*)"],
};
