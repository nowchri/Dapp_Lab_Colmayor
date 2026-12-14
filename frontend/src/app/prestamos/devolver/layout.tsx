import type { ReactNode } from "react";
import { requireRole } from "@/lib/guard";

// El rol se verifica contra la sesión en base de datos (no contra la cookie userRol).
export default async function Guard({ children }: { children: ReactNode }) {
  await requireRole(["monitor", "admin"]);
  return children;
}
