"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import PasswordInput from "@/components/PasswordInput";

export default function PrimerIngresoPage() {
  const router = useRouter();
  const [correo, setCorreo] = useState("");
  const [cedula, setCedula] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // El correo llega como ?correo=... desde el login (se lee en cliente para
    // no necesitar <Suspense> con useSearchParams en el build de producción).
    const c = new URLSearchParams(window.location.search).get("correo") || "";
    if (!c) {
      router.replace("/login");
      return;
    }
    setCorreo(c);
  }, [router]);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!cedula.trim()) return toast.error("Escribe tu número de cédula");
    if (password.length < 6) return toast.error("La contraseña debe tener al menos 6 caracteres");
    if (password !== password2) return toast.error("Las contraseñas no coinciden");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/primer-ingreso", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ correo, cedula, password, password2 }),
      });
      const d = await res.json();
      if (res.ok) {
        toast.success("Contraseña creada correctamente");
        router.replace("/dashboard");
      } else {
        toast.error(d.error || "Error al guardar");
      }
    } catch { toast.error("Error de conexión"); }
    finally { setLoading(false); }
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center px-4">
      <div className="card-glass w-full max-w-md p-8 space-y-5">
        <div className="text-center">
          <p className="text-4xl mb-2">🔐</p>
          <h1 className="text-xl font-bold text-[#09488D]">Crea tu contraseña</h1>
          <p className="text-sm text-slate-500 mt-1">
            Es tu primer ingreso y tu cuenta todavía no tiene contraseña.
            Para confirmar que la cuenta es tuya, escribe tu número de cédula.
          </p>
          {correo && <p className="text-xs text-slate-400 mt-2 break-all">{correo}</p>}
        </div>
        <form onSubmit={guardar} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Número de cédula</label>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={cedula}
              onChange={(e) => setCedula(e.target.value)}
              placeholder="Sin puntos ni guiones"
              className="input-field w-full"
              autoFocus
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Nueva contraseña</label>
            <PasswordInput value={password} onChange={setPassword} placeholder="Mínimo 6 caracteres" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Confirmar contraseña</label>
            <PasswordInput value={password2} onChange={setPassword2} placeholder="Repetí la contraseña" />
          </div>
          <button type="submit" disabled={loading} className="btn-primary w-full py-3 text-lg">
            {loading ? "Guardando..." : "Guardar y entrar"}
          </button>
        </form>
        <p className="text-center text-xs text-slate-400">
          <a href="/login" className="hover:underline">Volver al inicio de sesión</a>
        </p>
      </div>
    </div>
  );
}
