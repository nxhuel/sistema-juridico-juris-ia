import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AuthShell, Field, inputClass } from "@/components/AuthForms";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

export const Route = createFileRoute("/recuperar")({
  head: () => ({ meta: [{ title: "Recuperar contraseña — JurisIA" }] }),
  component: ForgotPage,
});

function ForgotPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setSent((await api.forgot(email)).detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar el pedido");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Recuperar contraseña" subtitle="Le enviamos un enlace a su email para elegir una contraseña nueva.">
      {sent ? (
        <div className="space-y-4">
          <p className="text-sm text-[var(--navy)]">{sent}</p>
          <p className="text-xs text-[var(--muted-foreground)]">
            Revise también la carpeta de spam. El enlace vence en 30 minutos y sirve una sola vez.
          </p>
          <Link to="/ingresar" className="text-sm text-[var(--navy)] underline">
            Volver a ingresar
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email de su cuenta" htmlFor="email">
            <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className={inputClass} />
          </Field>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={busy || !email.includes("@")} className="w-full h-11">
            {busy ? "Enviando..." : "Enviar enlace"}
          </Button>
          <div className="text-center">
            <Link to="/ingresar" className="text-sm text-[var(--navy)] underline">
              Volver a ingresar
            </Link>
          </div>
        </form>
      )}
    </AuthShell>
  );
}
