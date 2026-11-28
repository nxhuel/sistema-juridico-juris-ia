import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { getSession, ROLE_LABEL, setSession, useSession } from "@/lib/session";

// Novedades estaticas de ejemplo. Integracion futura: API del Boletin Oficial / InfoLEG.
const novedades = [
  "Resolución AFIP 5487/2024 — Nuevos plazos para presentación de DDJJ del Impuesto a las Ganancias.",
  "Ley 27.742 — Reglamentación del régimen de incentivos para grandes inversiones (RIGI).",
  "Acordada CSJN 14/2024 — Implementación del expediente digital en fuero laboral nacional.",
];

export function JurisLayout({ children, scroll = false }: { children: ReactNode; scroll?: boolean }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const session = useSession();
  const navigate = useNavigate();
  const role = session?.user.role;
  const isKb = scroll;
  const loop = [...novedades, ...novedades];

  // Sin sesion no se muestra nada: se manda a ingresar
  useEffect(() => {
    if (!session) void navigate({ to: "/ingresar" });
  }, [session, navigate]);
  if (!session) return null;

  return (
    <div className={`${isKb ? "min-h-[100dvh]" : "h-[100dvh] overflow-hidden"} flex flex-col bg-white`}>
      <div className="bg-[var(--navy)] text-white text-xs">
        <div className="flex items-center gap-4 md:gap-6 px-4 md:px-6 py-2">
          <span className="font-semibold whitespace-nowrap tracking-wide uppercase" style={{ fontFamily: "var(--font-sans)" }}>
            Novedades legales
          </span>
          <span className="hidden lg:inline text-white/70 whitespace-nowrap">Conectando con InfoLEG y Boletín Oficial de Argentina</span>
          <div className="flex-1 overflow-hidden relative">
            <div className="marquee-track">
              {loop.map((n, i) => (
                <span key={i} className="mx-12 text-white/95">{n}</span>
              ))}
            </div>
          </div>
          <span className="hidden md:inline text-white/60 whitespace-nowrap">Fuente: boletinoficial.gob.ar</span>
        </div>
      </div>

      <header className="bg-white border-b-[3px] border-[var(--gold)]">
        <div className="px-4 sm:px-8 pt-3 sm:py-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <Link to="/" title="Ir a la página principal">
            <div className="font-black text-[var(--navy)] text-2xl sm:text-3xl leading-none" style={{ fontFamily: "var(--font-serif)", letterSpacing: "-0.01em" }}>
              JurisIA
            </div>
            <div className="hidden sm:block text-xs text-[var(--navy)]/70 mt-1 tracking-wide" style={{ fontFamily: "var(--font-sans)" }}>
              Asistente Legal con Inteligencia Artificial
            </div>
          </Link>
          <div className="contents sm:flex sm:items-end sm:gap-10">
            <nav className="order-3 w-full sm:order-none sm:w-auto flex items-end gap-4 sm:gap-5 lg:gap-8">
              <NavLink to="/chat" active={pathname === "/chat"} short="Individual">Chat individual</NavLink>
              <NavLink to="/grupos" active={pathname.startsWith("/grupos")} short="Grupal">Chat grupal</NavLink>
              <NavLink to="/base-conocimiento" active={pathname.startsWith("/base-conocimiento")} short="Base legal">
                Base de Conocimiento
              </NavLink>
              {role === "admin" && (
                <NavLink to="/admin" active={pathname.startsWith("/admin")} short="Admin">
                  Administrar sistema
                </NavLink>
              )}
            </nav>
            <UserMenu />
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col min-h-0">{children}</main>
    </div>
  );
}

/** Usuario actual: datos, crear cuenta (invitados) y cerrar sesion. */
function UserMenu() {
  const session = useSession();
  const navigate = useNavigate();
  if (!session) return null;
  const u = session.user;

  const logout = async (all = false) => {
    try {
      if (all) await api.logoutAll();
      else await api.logout(getSession()?.refresh_token ?? "");
    } catch {
      /* se cierra igual del lado del navegador */
    }
    setSession(null);
    if (all) toast.success("Se cerraron las sesiones en todos los equipos.");
    void navigate({ to: "/ingresar" });
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="sm:pb-3 flex items-center gap-2 text-xs text-[var(--navy)] text-left" style={{ fontFamily: "var(--font-sans)" }}>
          <span className="w-7 h-7 rounded-full bg-[var(--navy)] text-white flex items-center justify-center font-semibold shrink-0">
            {u.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="hidden md:flex flex-col leading-tight">
            <span className="font-semibold max-w-40 truncate">{u.name}</span>
            <span className="text-[10px] text-[var(--muted-foreground)]">{ROLE_LABEL[u.role]}</span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3 text-sm">
        <div className="font-semibold text-[var(--navy)] truncate">{u.name}</div>
        <div className="text-xs text-[var(--muted-foreground)] truncate">{u.email ?? "Sin cuenta"} · {ROLE_LABEL[u.role]}</div>
        <div className="mt-3 pt-3 border-t border-[var(--border)] flex flex-col items-start gap-2">
          {u.role === "guest" ? (
            <>
              <Link to="/ingresar" search={{ modo: "registro" }} className="text-[var(--navy)] underline">
                Crear cuenta y conservar mis chats
              </Link>
              <button onClick={() => logout()} className="text-red-600 hover:underline">
                Salir (se pierde el acceso a sus chats)
              </button>
            </>
          ) : (
            <>
              <button onClick={() => logout()} className="text-[var(--navy)] hover:underline">
                Cerrar sesión
              </button>
              <button onClick={() => logout(true)} className="text-xs text-red-600 hover:underline">
                Cerrar sesión en todos los equipos
              </button>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function NavLink({ to, active, children, short }: { to: string; active: boolean; children: ReactNode; short: string }) {
  return (
    <Link to={to} className="pb-3 text-sm lg:text-[15px] font-medium text-[var(--navy)] relative whitespace-nowrap" style={{ fontFamily: "var(--font-sans)" }}>
      <span className="lg:hidden">{short}</span>
      <span className="hidden lg:inline">{children}</span>
      {active && <span className="absolute left-0 right-0 -bottom-[7px] h-[4px] bg-[var(--gold)]" />}
    </Link>
  );
}
