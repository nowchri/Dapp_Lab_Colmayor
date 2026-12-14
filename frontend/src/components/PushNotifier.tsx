"use client";

// PushNotifier — PWA: activa las notificaciones del celular (recordatorios de devolución).
// El permiso del navegador es por origen (no por cuenta), así que la suscripción y la
// decisión «Ahora no» se gestionan por perfil: en un mismo navegador pueden entrar
// varias cuentas (estudiante, monitor, admin) y cada una debe quedar suscripta.
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import toast from "react-hot-toast";

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

// ¿La suscripción que ya existe en el navegador se creó con la misma clave VAPID
// pública que tiene la app ahora? Si las llaves se rotaron, hay que renovarla.
function mismaClave(sub: PushSubscription, actual: Uint8Array): boolean {
  const opciones: any = (sub as any).options;
  const k = opciones?.applicationServerKey;
  if (!k) return true; // el navegador no expone la opción → asumir que sirve
  const vieja = new Uint8Array(k);
  if (vieja.length !== actual.length) return false;
  for (let i = 0; i < actual.length; i++) if (vieja[i] !== actual[i]) return false;
  return true;
}

export default function PushNotifier() {
  const [visible, setVisible] = useState(false);
  const [activando, setActivando] = useState(false);
  const pathname = usePathname();
  const perfilRef = useRef("anon");
  const yaRevisado = useRef(false);

  // Re-evaluar en cada navegación (tras el login debe revisar la suscripción del perfil).
  useEffect(() => {
    setVisible(false);
    yaRevisado.current = false;
    if (typeof window === "undefined") return;

    const logueado = document.cookie.includes("userRol=");
    if (!logueado) return;
    // No molestar en pantallas de entrada
    if (pathname === "/login" || pathname === "/register" || pathname === "/primer-ingreso") return;

    // Safari/iOS sin PWA instalada no expone Notification: no romper el efecto.
    if (typeof Notification === "undefined") return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;

    let cancelado = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    (async () => {
      // Identificar el perfil actual: la decisión y la suscripción son por cuenta.
      let perfil = "anon";
      try {
        const me = await fetch("/api/auth/me", { cache: "no-store" });
        if (me.ok) {
          const j = await me.json();
          perfil = j?.user?.id_perfil || j?.user?.id || "anon";
        }
      } catch {}
      if (cancelado) return;
      perfilRef.current = perfil;

      const claveSi = `pushDecision:${perfil}`;
      const claveNo = `pushDecisionNo:${perfil}`;
      const claveNoAt = `pushDecisionNoAt:${perfil}`;

      if (Notification.permission === "granted") {
        // Ya dio permiso en este navegador: mantener suscripto a ESTE perfil sin banner.
        if (yaRevisado.current) return;
        yaRevisado.current = true;
        try {
          const estado = await fetch("/api/push/subscribe", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
          if (!estado?.suscripto) await suscribir();
        } catch (e) {
          console.error("[push]", e);
          setVisible(true);
        }
        return;
      }

      if (Notification.permission === "default") {
        if (localStorage.getItem(claveSi) === "si") return;
        if (localStorage.getItem(claveNo) === "no") {
          // "Ahora no" no es para siempre: se vuelve a ofrecer pasados 7 días.
          const cuando = Number(localStorage.getItem(claveNoAt) || 0);
          if (Date.now() - cuando < 7 * 24 * 60 * 60 * 1000) return;
        }
        timer = setTimeout(() => setVisible(true), 1200);
      }
      // "denied" → no mostrar nada (hay que cambiarlo en el navegador)
    })();

    return () => {
      cancelado = true;
      if (timer) clearTimeout(timer);
    };
  }, [pathname]);

  async function suscribir() {
    const clave = urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "");
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    // Idempotente: si ya hay suscripción con la misma clave, reutilizarla.
    let sub = await reg.pushManager.getSubscription();
    if (sub && !mismaClave(sub, clave)) {
      // Suscripción creada con llaves VAPID viejas → renovarla.
      try {
        await sub.unsubscribe();
      } catch {}
      sub = null;
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: clave,
      } as PushSubscriptionOptionsInit);
    }
    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: sub.toJSON() }),
    });
    if (!res.ok) throw new Error("No se pudo guardar la suscripción");
    return sub;
  }

  async function activar() {
    setActivando(true);
    try {
      const perm = await Notification.requestPermission();
      // Siempre cerrar el banner al decidir (acepte o no)
      setVisible(false);
      if (perm === "granted") {
        // Guardar la decisión solo si la suscripción se guardó de verdad.
        await suscribir();
        localStorage.setItem(`pushDecision:${perfilRef.current}`, "si");
        toast.success("🔔 Notificaciones activadas — te avisaremos para devolver los préstamos");
      } else {
        localStorage.setItem(`pushDecisionNo:${perfilRef.current}`, "no");
        localStorage.setItem(`pushDecisionNoAt:${perfilRef.current}`, String(Date.now()));
        toast("Notificaciones desactivadas — podés activarlas después", { icon: "🔕" });
      }
    } catch (e) {
      console.error("[push]", e);
      setVisible(false);
      if (Notification.permission !== "granted") {
        localStorage.setItem(`pushDecisionNo:${perfilRef.current}`, "no");
        localStorage.setItem(`pushDecisionNoAt:${perfilRef.current}`, String(Date.now()));
      } else {
        toast.error("No se pudieron activar las notificaciones — reintentaremos luego");
      }
    } finally {
      setActivando(false);
    }
  }

  function cerrar() {
    localStorage.setItem(`pushDecisionNo:${perfilRef.current}`, "no");
    localStorage.setItem(`pushDecisionNoAt:${perfilRef.current}`, String(Date.now()));
    setVisible(false);
  }

  if (!visible) return null;

  return (
    <div className="fixed bottom-20 right-4 z-50 max-w-xs bg-white rounded-2xl shadow-2xl border border-blue-100 p-4 animate-fade-in">
      <div className="flex items-start gap-3">
        <div className="text-2xl">🔔</div>
        <div className="flex-1">
          <p className="text-sm font-semibold text-iu-dark">¿Querés recordatorios?</p>
          <p className="text-xs text-iu-gray mt-1">
            Te avisamos en el celular cuándo devolver un préstamo y cuánto tiempo te queda. Podés instalar la app desde el menú del navegador.
          </p>
          <div className="flex gap-2 mt-3">
            <button
              onClick={activar}
              disabled={activando}
              className="flex-1 bg-[#09488D] text-white text-xs font-medium px-3 py-2 rounded-lg hover:bg-[#073a6b] disabled:opacity-50 transition"
            >
              {activando ? "Activando..." : "Activar notificaciones"}
            </button>
            <button onClick={cerrar} className="text-xs text-iu-gray px-2 hover:underline">
              Ahora no
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
