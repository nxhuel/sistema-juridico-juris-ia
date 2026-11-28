import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AuthShell, Field, PasswordInput, PasswordRules, passwordOk } from "@/components/AuthForms";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { setSession } from "@/lib/session";

export const Route = createFileRoute("/restablecer")({
  validateSearch: (s: Record<string, unknown>): { token?: string } => (typeof s.token === "string" ? { token: s.token } : {}),
  head: () => ({ meta: [{ title: "Nueva contraseña — JurisIA" }] }),
  component: ResetPage,
});

function ResetPage() {
  const navigate = useNavigate();
  const { token: urlToken } = Route.useSearch();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // el token se saca de la barra de direcciones para que no quede en el historial
  useEffect(() => {
    if (urlToken) {
      setToken(urlToken);
      history.replaceState(null, "", "/restablecer");
    }
  }, [urlToken]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setSession(await api.reset(token, password));
      void navigate({ to: "/chat" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cambiar la contraseña");
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <AuthShell title="Enlace inválido" subtitle="El enlace para restablecer la contraseña está incompleto o ya se usó.">
        <Link to="/recuperar" className="text-sm text-[var(--navy)] underline">
          Pedir un enlace nuevo
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Elegir contraseña nueva" subtitle="Al guardarla se cierran las sesiones abiertas en otros equipos.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Contraseña nueva" htmlFor="p1">
          <PasswordInput id="p1" value={password} onChange={setPassword} autoComplete="new-password" placeholder="Contraseña nueva" />
          <PasswordRules value={password} />
        </Field>
        <Field label="Repetir contraseña" htmlFor="p2">
          <PasswordInput id="p2" value={confirmation} onChange={setConfirmation} autoComplete="new-password" placeholder="Repetir contraseña" />
          {confirmation && confirmation !== password && <p className="text-[11px] text-destructive mt-1">No coinciden.</p>}
        </Field>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy || !passwordOk(password) || password !== confirmation} className="w-full h-11">
          {busy ? "Guardando..." : "Guardar e ingresar"}
        </Button>
      </form>
    </AuthShell>
  );
}
