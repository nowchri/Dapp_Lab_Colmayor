"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, GraduationCap, Package, User } from "lucide-react";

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
  const [datos, setDatos] = useState<{ total: number; items: Grupo[] } | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  // Acordeón: un profesor abierto y, dentro de él, un estudiante abierto.
  const [profAbierto, setProfAbierto] = useState<string | null>(null);
  const [estAbierto, setEstAbierto] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/prestamos/profesores?page=1&porPagina=50", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).error || "Error");
        return r.json();
      })
      .then(setDatos)
      .catch((e) => setError(e.message || "No se pudo cargar"))
      .finally(() => setCargando(false));
  }, []);

  const abrirProfesor = (norm: string) => {
    setProfAbierto((actual) => (actual === norm ? null : norm));
    setEstAbierto(null); // al abrir otro profesor se cierra el estudiante anterior
  };
  const abrirEstudiante = (id: string) => {
    setEstAbierto((actual) => (actual === id ? null : id));
  };

  return (
    <div className="p-4 md:p-8 max-w-4xl mx-auto space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#09488D] flex items-center gap-2">
          <GraduationCap size={26} /> Préstamos por profesor
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Hacé clic en un profesor para ver sus estudiantes y en un estudiante para ver la materia y los activos.
        </p>
      </div>

      {error && <div className="card-white text-rose-600 text-sm">{error}</div>}
      {cargando && <div className="card-white text-slate-400 text-sm">Cargando…</div>}

      {datos?.items.length === 0 && (
        <div className="card-white text-slate-500 text-sm">Todavía no hay préstamos con profesor registrado.</div>
      )}

      <div className="card-white divide-y divide-slate-100 p-0 overflow-hidden">
        {datos?.items.map((g) => {
          const abierto = profAbierto === g.norm;
          return (
            <div key={g.norm}>
              {/* Profesor */}
              <button
                onClick={() => abrirProfesor(g.norm)}
                className={`w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left transition ${abierto ? "bg-[#09488D0D]" : "hover:bg-slate-50"}`}
                aria-expanded={abierto}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {abierto
                    ? <ChevronDown size={16} className="text-[#09488D] shrink-0" />
                    : <ChevronRight size={16} className="text-slate-400 shrink-0" />}
                  <span className="font-semibold text-[#09488D] truncate">{g.profesor}</span>
                </span>
                <span className="text-[11px] text-slate-400 whitespace-nowrap">
                  {g.estudiantes} estudiante{g.estudiantes === 1 ? "" : "s"} · {g.prestamos} préstamo{g.prestamos === 1 ? "" : "s"}
                  {g.en_curso > 0 ? ` · ${g.en_curso} en curso` : ""}
                </span>
              </button>

              {/* Estudiantes del profesor */}
              {abierto && (
                <div className="bg-slate-50/70 px-4 pb-3 pt-1 space-y-1.5">
                  {g.detalle.map((d) => {
                    const abiertoEst = estAbierto === d.id_prestamo;
                    return (
                      <div key={d.id_prestamo} className="rounded-lg border border-slate-200 bg-white">
                        <button
                          onClick={() => abrirEstudiante(d.id_prestamo)}
                          className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left"
                          aria-expanded={abiertoEst}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {abiertoEst
                              ? <ChevronDown size={14} className="text-[#09488D] shrink-0" />
                              : <ChevronRight size={14} className="text-slate-400 shrink-0" />}
                            <User size={14} className="text-slate-400 shrink-0" />
                            <span className="text-sm font-medium text-slate-700 truncate">{d.estudiante}</span>
                          </span>
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wide shrink-0 ${COLOR_ESTADO[d.estado] || "bg-slate-100 text-slate-600 border-slate-200"}`}>
                            {d.estado}
                          </span>
                        </button>

                        {abiertoEst && (
                          <div className="px-3 pb-3 pt-0.5 space-y-2 border-t border-slate-100">
                            <p className="text-xs text-slate-500 mt-2">
                              <span className="font-medium text-slate-600">{d.materia || "Sin materia"}</span>
                              {d.curso_grupo ? ` · ${d.curso_grupo}` : ""} · límite{" "}
                              {new Date(d.fecha_limite).toLocaleDateString("es-CO")}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {d.activos.length === 0 ? (
                                <span className="text-[11px] text-slate-400">Sin activos registrados</span>
                              ) : (
                                d.activos.map((a, i) => (
                                  <span key={`${a}-${i}`} className="text-[11px] bg-slate-50 border border-slate-200 text-slate-600 rounded px-2 py-0.5 flex items-center gap-1">
                                    <Package size={11} /> {a}
                                  </span>
                                ))
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {datos && (
        <p className="text-xs text-slate-400 text-center">
          {datos.total} profesor{datos.total === 1 ? "" : "es"} en total
        </p>
      )}
    </div>
  );
}
