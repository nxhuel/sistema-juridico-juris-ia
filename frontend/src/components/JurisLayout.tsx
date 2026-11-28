import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { getUser, setUser } from "@/lib/api";

// Novedades estaticas de ejemplo. Integracion futura: API del Boletin Oficial / InfoLEG.
const novedades = [
  "Resolución AFIP 5487/2024 — Nuevos plazos para presentación de DDJJ del Impuesto a las Ganancias.",
  "Ley 27.742 — Reglamentación del régimen de incentivos para grandes inversiones (RIGI).",
  "Acordada CSJN 14/2024 — Implementación del expediente digital en fuero laboral nacional.",
];

export function JurisLayout({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isKb = pathname.startsWith("/base-conocimiento");
  const loop = [...novedades, ...novedades];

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
          <div>
            <div className="font-black text-[var(--navy)] text-2xl sm:text-3xl leading-none" style={{ fontFamily: "var(--font-serif)", letterSpacing: "-0.01em" }}>
              JurisIA
            </div>
            <div className="hidden sm:block text-xs text-[var(--navy)]/70 mt-1 tracking-wide" style={{ fontFamily: "var(--font-sans)" }}>
              Asistente Legal con Inteligencia Artificial
            </div>
          </div>
          <div className="contents sm:flex sm:items-end sm:gap-10">
            <nav className="order-3 w-full sm:order-none sm:w-auto flex items-end gap-6 sm:gap-10">
              <NavLink to="/" active={!isKb}>Consultas</NavLink>
              <NavLink to="/base-conocimiento" active={isKb}>Base de Conocimiento</NavLink>
            </nav>
            <UserField />
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col min-h-0">{children}</main>
    </div>
  );
}

/** Nombre de quien opera: viaja en el header X-Usuario y queda en la auditoria. */
function UserField() {
  const [name, setName] = useState("");
  useEffect(() => setName(getUser()), []);
  return (
    <label className="sm:pb-3 flex items-center gap-2 text-xs text-[var(--navy)]" style={{ fontFamily: "var(--font-sans)" }}>
      <span className="hidden sm:inline font-semibold">Usuario</span>
      <input
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setUser(e.target.value.trim());
        }}
        placeholder="Su nombre (auditoría)"
        className={`w-36 sm:w-44 px-2 py-1 border rounded-md text-xs focus:outline-none focus:border-[var(--celeste)] ${
          name.trim() ? "border-[var(--border)]" : "border-[var(--gold)]"
        }`}
      />
    </label>
  );
}

function NavLink({ to, active, children }: { to: string; active: boolean; children: ReactNode }) {
  return (
    <Link to={to} className="pb-3 text-sm sm:text-[15px] font-medium text-[var(--navy)] relative whitespace-nowrap" style={{ fontFamily: "var(--font-sans)" }}>
      {children}
      {active && <span className="absolute left-0 right-0 -bottom-[7px] h-[4px] bg-[var(--gold)]" />}
    </Link>
  );
}
