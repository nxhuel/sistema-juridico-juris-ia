import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AuthShell, Field, inputClass, PasswordInput, PasswordRules, passwordOk } from "@/components/AuthForms";
import { Button } from "@/components/ui/button";
import { api, refreshSession } from "@/lib/api";
import { getSession, setSession, useSession } from "@/lib/session";

export const Route = createFileRoute("/ingresar")({
  validateSearch: (s: Record<string, unknown>): { modo?: "registro" } => (s.modo === "registro" ? { modo: "registro" } : {}),
  head: () => ({ meta: [{ title: "Ingresar — JurisIA" }] }),
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const { modo } = Route.useSearch();
  const session = useSession();
  const isGuest = session?.user.role === "guest";
  const [tab, setTab] = useState<"login" | "registro">(modo === "registro" ? "registro" : "login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState(false);

  useEffect(() => {
    api.authConfig().then((c) => setGoogle(c.google)).catch(() => setGoogle(false));
    const hash = new URLSearchParams(window.location.hash.slice(1));
    if (hash.get("error")) {
      setError(hash.get("error"));
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);

  // ya logueado con cuenta: no tiene sentido esta pantalla
  useEffect(() => {
    if (session && !isGuest) void navigate({ to: "/chat" });
  }, [session, isGuest, navigate]);

  const done = (s: Awaited<ReturnType<typeof api.login>>) => {
    setSession(s);
    void navigate({ to: "/chat" });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (tab === "login") {
        done(await api.login(email, password));
      } else {
        // si es invitado se renueva su sesion para que la cuenta nueva conserve sus chats
        if (getSession()?.user.role === "guest") await refreshSession();
        done(await api.register(name, email, password));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo ingresar");
    } finally {
      setBusy(false);
    }
  };

  const asGuest = async () => {
    setError(null);
    setBusy(true);
    try {
      done(await api.guest());
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo ingresar como invitado");
    } finally {
      setBusy(false);
    }
  };

  const canSubmit =
    !busy && email.includes("@") && (tab === "login" ? password.length > 0 : passwordOk(password) && name.trim().length >= 2);

  return (
    <AuthShell
      title={tab === "login" ? "Ingresar" : "Crear cuenta"}
      subtitle={
        isGuest
          ? "Está usando JurisIA como invitado. Al crear su cuenta conserva sus consultas."
          : "Acceda a sus expedientes, chats grupales y la base de conocimiento."
      }
    >
      <div className="grid grid-cols-2 mb-5 border border-[var(--border)] rounded-md overflow-hidden text-sm">
        {(["login", "registro"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setTab(t);
              setError(null);
            }}
            className={`py-2 font-medium ${tab === t ? "bg-[var(--navy)] text-white" : "bg-white text-[var(--navy)]"}`}
          >
            {t === "login" ? "Ingresar" : "Crear cuenta"}
          </button>
        ))}
      </div>

      {google && (
        <>
          <a
            href={api.googleStartUrl()}
            className="w-full inline-flex items-center justify-center gap-2 border border-[var(--border)] rounded-md py-2.5 text-sm font-medium text-[var(--navy)] hover:bg-[var(--surface)]"
          >
            <GoogleMark /> Continuar con Google
          </a>
          <div className="flex items-center gap-3 my-5 text-[11px] text-[var(--muted-foreground)]">
            <span className="flex-1 h-px bg-[var(--border)]" /> o con su email <span className="flex-1 h-px bg-[var(--border)]" />
          </div>
        </>
      )}

      <form onSubmit={submit} className="space-y-4">
        {tab === "registro" && (
          <Field label="Nombre y apellido" htmlFor="name">
            <input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className={inputClass} />
          </Field>
        )}
        <Field label="Email" htmlFor="email">
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className={inputClass} />
        </Field>
        <Field label="Contraseña" htmlFor="password">
          <PasswordInput
            id="password"
            value={password}
            onChange={setPassword}
            autoComplete={tab === "login" ? "current-password" : "new-password"}
          />
          {tab === "registro" && <PasswordRules value={password} />}
        </Field>
        {tab === "login" && (
          <div className="text-right -mt-2">
            <Link to="/recuperar" className="text-xs text-[var(--navy)] underline">
              ¿Olvidó su contraseña?
            </Link>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={!canSubmit} className="w-full h-11">
          {busy ? "Procesando..." : tab === "login" ? "Ingresar" : "Crear cuenta"}
        </Button>
      </form>

      {!isGuest && (
        <div className="mt-6 pt-5 border-t border-[var(--border)] text-center">
          <button type="button" onClick={asGuest} disabled={busy} className="text-sm text-[var(--navy)] underline">
            Entrar como invitado
          </button>
          <p className="text-[11px] text-[var(--muted-foreground)] mt-1">
            Los invitados solo pueden usar el chat individual y proponer documentos.
          </p>
        </div>
      )}
      {isGuest && (
        <div className="mt-6 text-center">
          <Link to="/chat" className="text-sm text-[var(--navy)] underline">
            Seguir como invitado
          </Link>
        </div>
      )}
    </AuthShell>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
