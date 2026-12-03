/**
 * texto.ts — Normalización de nombres escritos a mano.
 *
 * El nombre del profesor se escribe libre en cada solicitud ("Carlos López",
 * "carlos lopez", "CARLOS  LOPEZ"). Para agrupar sin duplicados se guarda una
 * clave normalizada (prestamos.profesor_norm): sin tildes, en minúsculas y con
 * los espacios colapsados. El nombre tal cual lo escribió el usuario se conserva
 * para mostrarlo.
 */
export function normalizarNombre(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const limpio = String(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return limpio || null;
}

/** Devuelve el nombre escrito de forma presentable (sin espacios de más). */
export function nombrePresentable(valor: string | null | undefined): string {
  if (!valor) return "";
  return String(valor).replace(/\s+/g, " ").trim();
}
