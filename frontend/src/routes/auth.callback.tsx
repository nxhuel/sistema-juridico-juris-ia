import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AuthShell } from "@/components/AuthForms";
import { api } from "@/lib/api";
import { setSession } from "@/lib/session";

// Destino del ingreso con Google: canjea el codigo de un solo uso por la sesion.
export const Route = createFileRoute("/auth/callback")({
  component: CallbackPage,
});

function CallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const code = new URLSearchParams(window.location.hash.slice(1)).get("code");
    history.replaceState(null, "", "/auth/callback");
    if (!code) {
      setError("Falta el código de ingreso.");
      return;
    }
    api
      .googleExchange(code)
      .then((s) => {
        setSession(s);
        void navigate({ to: "/chat" });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo ingresar con Google"));
  }, [navigate]);

  return (
    <AuthShell title={error ? "No se pudo ingresar" : "Ingresando..."}>
      {error ? (
        <div className="space-y-3">
          <p className="text-sm text-destructive">{error}</p>
          <Link to="/ingresar" className="text-sm text-[var(--navy)] underline">
            Volver a intentar
          </Link>
        </div>
      ) : (
        <p className="text-sm text-[var(--muted-foreground)]">Validando su cuenta de Google.</p>
      )}
    </AuthShell>
  );
}
