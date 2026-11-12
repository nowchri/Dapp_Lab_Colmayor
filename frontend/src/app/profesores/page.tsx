"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, GraduationCap, Package, User } from "lucide-react";

interface Detalle {
  estudiante: string;
  id_prestamo: string;
  materia: string | null;
  curso_grupo: string | null;
  estado: string;
  fecha_inicio: string;
  fecha_limite: string;
  activos: string[];
}
interface Grupo {
  profesor: string;
  norm: string;
  estudiantes: number;
  prestamos: number;
  en_curso: number;
  detalle: Detalle[];
}

const COLOR_ESTADO: Record<string, string> = {
  activo: "bg-emerald-600 text-white border-emerald-700",
  mora: "bg-rose-600 text-white border-rose-700",
  pendiente: "bg-amber-50 text-amber-700 border-amber-300",
  devuelto: "bg-amber-500 text-black border-amber-600",
  rechazado: "bg-rose-50 text-rose-700 border-rose-300",
};

export default function ProfesoresPage() {
  const [datos, setDatos] = useState<{ total: number; paginas: number; items: Grupo[] } | null>(null);
  const [pagina, setPagina] = useState(1);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  const cargar = useCallback(async (p: number) => {
    setCargando(true);
    try {
      const res = await fetch(`/api/prestamos/profesores?page=${p}&porPagina=5`, { cache: "no-store" });
      if (!res.ok) throw new Error((await res.json()).error || "Error");
      setDatos(await res.json());
      setError("");
    } catch (e: any) {
      setError(e.message || "No se pudo cargar");
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { cargar(pagina); }, [pagina, cargar]);

  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#09488D] flex items-center gap-2">
          <GraduationCap size={26} /> Préstamos por profesor
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Estudiantes agrupados por el profesor con el que pidieron el material.
        </p>
      </div>

      {error && <div className="card-white text-rose-600 text-sm">{error}</div>}

      {cargando && !datos && <div className="card-white text-slate-400 text-sm">Cargando…</div>}

      {datos?.items.length === 0 && (
        <div className="card-white text-slate-500 text-sm">Todavía no hay préstamos con profesor registrado.</div>
      )}

      <div className="space-y-4">
        {datos?.items.map((g) => (
          <section key={g.norm} className="card-white space-y-3">
            <header className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="font-bold text-[#09488D] text-lg">{g.profesor}</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {g.estudiantes} estudiante{g.estudiantes === 1 ? "" : "s"} · {g.prestamos} préstamo{g.prestamos === 1 ? "" : "s"}
                  {g.en_curso > 0 && ` · ${g.en_curso} en curso`}
                </p>
              </div>
              <span className="pill-primary">{g.en_curso} activos</span>
            </header>

            <div className="space-y-3">
              {g.detalle.map((d) => (
                <div key={d.id_prestamo} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <span className="font-semibold text-[#09488D] text-sm flex items-center gap-1.5">
                      <User size={14} /> {d.estudiante}
                    </span>
                    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wide ${COLOR_ESTADO[d.estado] || "bg-slate-100 text-slate-600 border-slate-200"}`}>
                      {d.estado}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {d.materia || "Sin materia"}{d.curso_grupo ? ` · ${d.curso_grupo}` : ""} · límite{" "}
                    {new Date(d.fecha_limite).toLocaleDateString("es-CO")}
                  </p>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {d.activos.length === 0 ? (
                      <span className="text-[11px] text-slate-400">Sin activos registrados</span>
                    ) : (
                      d.activos.map((a, i) => (
                        <span key={`${a}-${i}`} className="text-[11px] bg-white border border-slate-200 text-slate-600 rounded px-2 py-0.5 flex items-center gap-1">
                          <Package size={11} /> {a}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      {datos && datos.paginas > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button
            onClick={() => setPagina((p) => Math.max(1, p - 1))}
            disabled={pagina <= 1}
            className="btn-outline text-sm flex items-center gap-1 disabled:opacity-40"
          >
            <ChevronLeft size={16} /> Anterior
          </button>
          <span className="text-sm text-slate-500">
            {pagina} / {datos.paginas} · {datos.total} profesores
          </span>
          <button
            onClick={() => setPagina((p) => Math.min(datos.paginas, p + 1))}
            disabled={pagina >= datos.paginas}
            className="btn-outline text-sm flex items-center gap-1 disabled:opacity-40"
          >
            Siguiente <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
