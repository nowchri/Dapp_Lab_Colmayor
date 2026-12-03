"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, Clock, Hourglass, Power, Undo2, X } from "lucide-react";
import FabScanner from "@/components/FabScanner";

interface Prestamo {
  id_prestamo: string; estudiante_nombre: string; monitor_nombre: string | null;
  estado_general: string; fecha_inicio: string; fecha_limite: string; materia: string | null; profesor_encargado: string | null;
  motivo_rechazo: string | null; id_monitor_validador: string | null; nombre_docente: string | null;
  blockchain_hash: string | null;
}

interface DetallesPopupProps {
  prestamo: Prestamo;
  onClose: () => void;
}

function DetallesPopup({ prestamo, onClose }: DetallesPopupProps) {
  const [detalles, setDetalles] = useState<any[]>([]);
  const [rol, setRol] = useState("");

  useEffect(() => {
    fetch(`/api/prestamos/${prestamo.id_prestamo}/detalles`)
      .then(r => r.json()).then(setDetalles).catch(() => {});
    const c = document.cookie.split("; ").find(r => r.startsWith("userRol="));
    if (c) setRol(c.split("=")[1]);
  }, [prestamo.id_prestamo]);

  // ── Recordatorio (WhatsApp / Correo) ──
  const esRecordable = prestamo.estado_general === "activo" || prestamo.estado_general === "mora";
  const puedeRecordar = rol === "monitor" || rol === "admin";

  function armarMensaje(): string {
    const limite = new Date(prestamo.fecha_limite).toLocaleDateString("es-CO");
    const items = detalles
      .filter((d: any) => !d.esta_devuelto)
      .map((d: any) => `• ${d.nombre_activo || d.activo_nombre} (x${d.cantidad_entregada})`)
      .join("\n");
    return `Hola ${prestamo.estudiante_nombre}, 👋\n\nTe recordamos que tienes pendiente la devolución del préstamo${prestamo.materia ? ` de ${prestamo.materia}` : ""} al Laboratorio IUCMC.\n\n📦 Artículos:\n${items || "• (sin artículos pendientes)"}\n\n📅 Fecha límite: ${limite}\n\nPor favor acércate al laboratorio para devolverlos. ¡Gracias!`;
  }

  function whatsappUrl(): string | null {
    const tel = detalles[0]?.estudiante_telefono;
    if (!tel) return null;
    const solo = (tel as string).replace(/\D/g, "");
    const intl = solo.startsWith("57") ? solo : `57${solo}`;
    return `https://wa.me/${intl}?text=${encodeURIComponent(armarMensaje())}`;
  }

  function mailtoUrl(): string | null {
    const correo = detalles[0]?.estudiante_correo;
    if (!correo) return null;
    return `mailto:${correo}?subject=${encodeURIComponent("Devolución de préstamo — Laboratorio IUCMC")}&body=${encodeURIComponent(armarMensaje())}`;
  }

  const inicio = new Date(prestamo.fecha_inicio);
  const limite = new Date(prestamo.fecha_limite);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto overscroll-contain" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-xl font-bold text-[#09488D]">Detalles del préstamo</h2>
            <EstadoPill estado={prestamo.estado_general} />
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-xl">&times;</button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
          <div><p className="text-xs text-slate-400">Estudiante</p><p className="font-medium">{prestamo.estudiante_nombre}</p></div>
          <div><p className="text-xs text-slate-400">Monitor</p><p className="font-medium">{prestamo.monitor_nombre || "—"}</p></div>
          <div><p className="text-xs text-slate-400">Materia</p><p className="font-medium">{prestamo.materia || "—"}</p></div>
          <div><p className="text-xs text-slate-400">Profesor</p><p className="font-medium">{prestamo.profesor_encargado || "—"}</p></div>
          <div><p className="text-xs text-slate-400">Inicio</p><p className="font-medium">{inicio.toLocaleDateString("es-CO")}</p></div>
          <div><p className="text-xs text-slate-400">Límite</p><p className="font-medium">{limite.toLocaleDateString("es-CO")}</p></div>
        </div>

        {prestamo.motivo_rechazo && (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
            <p className="text-xs font-medium text-rose-600 mb-0.5">Motivo del rechazo:</p>
            <p className="text-sm text-rose-700">{prestamo.motivo_rechazo}</p>
          </div>
        )}

        {prestamo.blockchain_hash && (
          <div className="bg-[#F4F6F9] border border-slate-200 rounded-xl p-3">
            <p className="text-xs font-medium text-slate-600 mb-1.5">
              Registro de trazabilidad en blockchain:
            </p>
            <div className="space-y-1">
              {prestamo.blockchain_hash.split(",").filter(Boolean).map((h, i) => (
                <p key={h} className="font-mono text-[11px] text-[#09488D] break-all">
                  Hash #{i + 1}: {h}
                </p>
              ))}
            </div>
            <p className="text-[10px] text-slate-400 mt-1">
              Registro de trazabilidad encadenado — cada hash liga al anterior (inmutable ante modificaciones).
            </p>
            <button
              onClick={() => {
                navigator.clipboard.writeText(prestamo.blockchain_hash || "");
                toast.success("Código de la transacción copiado");
              }}
              className="text-xs mt-2 bg-[#09488D] text-white px-3 py-1.5 rounded-lg hover:bg-[#073a6b] transition"
            >
              📋 Copiar código
            </button>
          </div>
        )}

        <div>
          <p className="text-xs text-slate-400 font-medium mb-2">Artículos prestados:</p>
          {detalles.length === 0 ? (
            <p className="text-sm text-slate-300">Cargando...</p>
          ) : (
            <div className="space-y-1">
              {detalles.map((d: any) => (
                <div key={d.id_detalle} className="flex items-center justify-between bg-[#F4F6F9] rounded-lg px-3 py-2 text-sm">
                  <span className="text-slate-700">{d.nombre_activo || d.activo_nombre}</span>
                  <span className="text-xs text-slate-400">{d.activo_tipo} · {d.cantidad_entregada} ud {d.esta_devuelto ? "✅" : "📦"}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {esRecordable && puedeRecordar && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2">
            <p className="text-xs font-semibold text-amber-700">🔔 Recordar devolución al estudiante</p>
            {detalles.length > 0 ? (
              <div className="flex gap-2">
                <a
                  href={whatsappUrl() || "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={e => { if (!whatsappUrl()) { e.preventDefault(); toast.error("El estudiante no tiene teléfono registrado"); } }}
                  className="flex-1 text-center text-xs font-medium bg-[#25D366] text-white px-3 py-2 rounded-lg hover:opacity-90 transition"
                >
                  💬 WhatsApp
                </a>
                <a
                  href={mailtoUrl() || "#"}
                  onClick={e => { if (!mailtoUrl()) { e.preventDefault(); toast.error("El estudiante no tiene correo registrado"); } }}
                  className="flex-1 text-center text-xs font-medium bg-[#09488D] text-white px-3 py-2 rounded-lg hover:bg-[#073a6b] transition"
                >
                  ✉️ Correo
                </a>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Cargando datos del estudiante...</p>
            )}
          </div>
        )}

        <button onClick={onClose} className="btn-ghost w-full text-sm">Cerrar</button>
      </div>
    </div>
  );
}

const STATUS: Record<string, { label: string; Icono: typeof Power; clase: string }> = {
  pendiente: { label: "Pendiente", Icono: Hourglass, clase: "bg-amber-50 text-amber-700 border-amber-300" },
  activo: { label: "Activo", Icono: Power, clase: "bg-emerald-600 text-white border-emerald-700" },
  devuelto: { label: "Devuelto", Icono: Undo2, clase: "bg-amber-500 text-black border-amber-600" },
  mora: { label: "En Mora", Icono: AlertTriangle, clase: "bg-rose-600 text-white border-rose-700" },
  rechazado: { label: "Rechazado", Icono: X, clase: "bg-rose-50 text-rose-700 border-rose-300" },
};

/** Pill de estado: icono + texto en mayúsculas. */
function EstadoPill({ estado }: { estado: string }) {
  const s = STATUS[estado] || { label: estado, Icono: Clock, clase: "bg-slate-100 text-slate-600 border-slate-200" };
  const I = s.Icono;
  return (
    <span className={`pill text-[10px] font-bold uppercase tracking-wide ${s.clase}`}>
      <I size={14} strokeWidth={2.6} /> {s.label}
    </span>
  );
}

export default function PrestamosPage() {
  const [prestamos, setPrestamos] = useState<Prestamo[]>([]);
  const [loading, setLoading] = useState(true);
  const [detallePopup, setDetallePopup] = useState<Prestamo | null>(null);
  const [pagina, setPagina] = useState(1);

  useEffect(() => {
    fetch("/api/prestamos").then(r => r.json()).then(setPrestamos).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const POR_PAGINA = 9;
  const totalPaginas = Math.max(1, Math.ceil(prestamos.length / POR_PAGINA));
  const paginaActual = prestamos.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9]">
      <div className="w-8 h-8 border-2 border-[#09488D] border-t-transparent rounded-full animate-spin" />
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F4F6F9] pb-12">
      <div className="bg-white border-b border-gray-100 px-4 md:px-6 py-4 md:py-6">
        <div className="max-w-5xl mx-auto flex items-center gap-3">
          <h1 className="text-xl md:text-2xl font-bold text-[#09488D]">Préstamos</h1>
          <span className="pill-primary">{prestamos.length}</span>
        </div>
      </div>

      <div className="max-w-5xl mx-auto mt-6 px-6">
        {prestamos.length === 0 ? (
          <div className="card-glass text-center py-12 text-slate-400">
            <p className="text-4xl mb-3">📭</p><p>No hay préstamos registrados.</p>
          </div>
        ) : (
          <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginaActual.map(p => {
              const s = STATUS[p.estado_general] || STATUS.activo;
              const inicio = new Date(p.fecha_inicio);
              const limite = new Date(p.fecha_limite);
              const docente = (p as any).nombre_docente as string | null;
              return (
                <div key={p.id_prestamo} className="card-glass space-y-3">
                  <div className="flex items-center justify-between">
                    <EstadoPill estado={p.estado_general} />
                    <span className="text-[10px] text-slate-400 font-mono">#{p.id_prestamo.slice(0,8)}</span>
                  </div>
                  <div>
                    {docente ? (
                      <>
                        <p className="font-semibold text-[#09488D]">{docente}</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">Préstamo a docente · registró {p.estudiante_nombre}</p>
                      </>
                    ) : (
                      <p className="font-semibold text-[#09488D]">{p.estudiante_nombre}</p>
                    )}
                    {p.materia && <p className="text-xs text-slate-500 mt-0.5">{p.materia}</p>}
                    {!docente && p.profesor_encargado && (
                      <p className="text-xs text-slate-500 mt-0.5">
                        Prof. <span className="font-medium text-slate-700">{p.profesor_encargado}</span>
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 pt-1">
                    <div className="timeline-dot" />
                    <div className="flex-1 h-0.5 bg-slate-200 rounded" />
                    <div className={p.estado_general === "devuelto" ? "timeline-dot-active" : "w-2.5 h-2.5 rounded-full bg-slate-300 border-2 border-white shadow-sm"} />
                    <div className="flex-1 h-0.5 bg-slate-200 rounded" />
                    <div className={p.estado_general === "devuelto" ? "timeline-dot-active" : "w-2.5 h-2.5 rounded-full bg-slate-300 border-2 border-white shadow-sm"} />
                  </div>
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span>{inicio.toLocaleDateString("es-CO")}</span>
                    <span>{limite.toLocaleDateString("es-CO")}</span>
                  </div>
                  {(p.estado_general === "activo" || p.estado_general === "mora") && (() => {
                    const ahora = new Date();
                    const diff = Math.ceil((limite.getTime() - ahora.getTime()) / 86400000);
                    if (diff > 5) return <p className="text-[11px] font-medium text-emerald-600 mt-1">🟢 Quedan {diff} días</p>;
                    if (diff > 2) return <p className="text-[11px] font-medium text-amber-600 mt-1">🟡 Quedan {diff} días</p>;
                    if (diff > 0) return <p className="text-[11px] font-medium text-rose-600 mt-1">🔴 Solo {diff} {diff === 1 ? "día" : "días"}!</p>;
                    return <p className="text-[11px] font-bold text-rose-700 mt-1">🚨 Vencido hace {Math.abs(diff)} días</p>;
                  })()}
                  {p.monitor_nombre && (
                    <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-400">
                      Monitor: <span className="text-slate-600 font-medium">{p.monitor_nombre}</span>
                    </div>
                  )}
                  <button
                    onClick={() => setDetallePopup(p)}
                    className="btn-soft w-full text-xs mt-1"
                  >
                    Ver más detalles
                  </button>
                </div>
              );
            })}
          </div>
          {totalPaginas > 1 && (
            <div className="flex items-center justify-center gap-3 mt-6">
              <button
                onClick={() => setPagina(p => Math.max(1, p - 1))}
                disabled={pagina <= 1}
                className="w-9 h-9 rounded-xl border border-gray-200 bg-white flex items-center justify-center text-[#09488D] hover:bg-[#09488D] hover:text-white transition-colors disabled:opacity-30 disabled:pointer-events-none"
                aria-label="Página anterior"
              >❮</button>
              <span className="text-sm font-semibold text-[#09488D]">Página {pagina} de {totalPaginas}</span>
              <button
                onClick={() => setPagina(p => Math.min(totalPaginas, p + 1))}
                disabled={pagina >= totalPaginas}
                className="w-9 h-9 rounded-xl border border-gray-200 bg-white flex items-center justify-center text-[#09488D] hover:bg-[#09488D] hover:text-white transition-colors disabled:opacity-30 disabled:pointer-events-none"
                aria-label="Página siguiente"
              >❯</button>
            </div>
          )}
          </>
        )}
      </div>

      {detallePopup && <DetallesPopup prestamo={detallePopup} onClose={() => setDetallePopup(null)} />}

      <FabScanner />
    </div>
  );
}
