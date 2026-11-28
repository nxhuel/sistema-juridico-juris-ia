import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { setSession, useSession } from "@/lib/session";

// Pagina publica de presentacion. El sistema esta en /chat, /grupos, /base-conocimiento y /admin.
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "JurisIA — Chats jurídicos, grupos y expedientes con IA" },
      {
        name: "description",
        content:
          "Asistente legal con IA para abogados de Argentina: consultas que citan la norma exacta, trabajo en equipo y expedientes auditables.",
      },
    ],
  }),
  component: Landing,
});

const serif = { fontFamily: "var(--font-serif)" };

// Fondo del hero: "gray pillars" de Claire Anderson (Unsplash License)
const HERO_IMG = "https://images.unsplash.com/photo-1453945619913-79ec89a82c51?auto=format&fit=crop&w=2400&q=70";

const SUPPORT_EMAIL = "nahueltisera03@gmail.com";
const SUPPORT_PHONE = "+54 11 3350-1445";
// WhatsApp con celulares de Argentina: 54 + 9 + codigo de area sin 0 + numero sin 15
const SUPPORT_WHATSAPP = "https://wa.me/5491133501445?text=" + encodeURIComponent("Hola, necesito ayuda con JurisIA.");

function Landing() {
  const session = useSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);

  const tryAsGuest = async () => {
    if (session) return navigate({ to: "/chat" });
    setBusy(true);
    try {
      setSession(await api.guest());
      void navigate({ to: "/chat" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo ingresar como invitado");
    } finally {
      setBusy(false);
    }
  };

  const nav = [
    ["#funciones", "Funciones"],
    ["#casos", "Casos de uso"],
    ["#como-funciona", "Cómo funciona"],
    ["#seguridad", "Seguridad"],
    ["#preguntas", "Preguntas"],
  ];

  return (
    <div className="min-h-[100dvh] bg-white text-[var(--foreground)] scroll-smooth">
      {/* ------------------------------------------------------------ NAV */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b-[3px] border-[var(--gold)]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a href="#" className="flex items-center gap-2.5">
            {/* <LogoMark className="w-8 h-8" /> */}
            <span className="font-black text-2xl text-[var(--navy)] leading-none" style={serif}>
              JurisIA
            </span>
          </a>
          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-[var(--navy)]">
            {nav.map(([href, label]) => (
              <a key={href} href={href} className="hover:text-[var(--celeste)]">
                {label}
              </a>
            ))}
          </nav>
          <div className="hidden sm:flex items-center gap-2">
            {session ? (
              <Link to="/chat" className="rounded-md bg-[var(--navy)] px-4 py-2 text-sm font-semibold text-white">
                Ir a mis chats
              </Link>
            ) : (
              <>
                <Link to="/ingresar" className="px-3 py-2 text-sm font-semibold text-[var(--navy)]">
                  Ingresar
                </Link>
                <Link
                  to="/ingresar"
                  search={{ modo: "registro" }}
                  className="rounded-md bg-[var(--navy)] px-4 py-2 text-sm font-semibold text-white hover:brightness-110"
                >
                  Crear cuenta
                </Link>
              </>
            )}
          </div>
          <button
            className="sm:hidden px-3 py-2 text-sm font-semibold text-[var(--navy)] border border-[var(--border)] rounded-md"
            onClick={() => setMenu((v) => !v)}
            aria-expanded={menu}
          >
            {menu ? "Cerrar" : "Menú"}
          </button>
        </div>
        {menu && (
          <div className="sm:hidden border-t border-[var(--border)] px-4 py-3 space-y-1 bg-white">
            {nav.map(([href, label]) => (
              <a key={href} href={href} onClick={() => setMenu(false)} className="block py-2 text-[var(--navy)] font-medium">
                {label}
              </a>
            ))}
            <div className="pt-2 flex gap-2">
              {session ? (
                <Link to="/chat" className="flex-1 text-center rounded-md bg-[var(--navy)] px-4 py-2.5 text-sm font-semibold text-white">
                  Ir a mis chats
                </Link>
              ) : (
                <>
                  <Link to="/ingresar" className="flex-1 text-center rounded-md border border-[var(--navy)] px-4 py-2.5 text-sm font-semibold text-[var(--navy)]">
                    Ingresar
                  </Link>
                  <Link
                    to="/ingresar"
                    search={{ modo: "registro" }}
                    className="flex-1 text-center rounded-md bg-[var(--navy)] px-4 py-2.5 text-sm font-semibold text-white"
                  >
                    Crear cuenta
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      {/* ------------------------------------------------------------ HERO */}
      <section className="relative overflow-hidden bg-[var(--navy)] text-white">
        {/* Foto: Claire Anderson en Unsplash (licencia Unsplash) */}
        <img
          src={HERO_IMG}
          alt=""
          aria-hidden="true"
          fetchPriority="high"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(180deg, rgba(0,42,87,0.82) 0%, rgba(0,59,122,0.74) 45%, rgba(0,32,66,0.92) 100%)" }}
          aria-hidden="true"
        />
        <div className="relative max-w-4xl mx-auto px-4 sm:px-6 py-20 sm:py-28 lg:py-32 text-center flex flex-col items-center">
          <p className="text-[11px] sm:text-xs uppercase tracking-[0.22em] text-[var(--gold)] font-semibold">
            Asistente legal con IA para abogados de Argentina
          </p>
          <h1 className="mt-4 text-[2.2rem] leading-[1.12] sm:text-6xl sm:leading-[1.05] font-black drop-shadow" style={serif}>
            Investigación jurídica que cita la norma exacta.
          </h1>
          <div className="mt-6 h-[3px] w-20 bg-[var(--gold)]" aria-hidden="true" />
          <p className="mt-6 text-base sm:text-lg text-white/90 leading-relaxed max-w-2xl">
            Chats jurídicos, grupos de trabajo y expedientes auditables. JurisIA busca en la Constitución, los códigos y las
            leyes que usted carga, y en los documentos de cada caso, y responde indicando de dónde sale cada afirmación.
          </p>
          <div className="mt-9 flex flex-col sm:flex-row gap-3 w-full sm:w-auto justify-center">
            <PrimaryCta signedIn={!!session} />
            {!session && (
              <button
                onClick={tryAsGuest}
                disabled={busy}
                className="inline-flex justify-center rounded-md border border-white/50 bg-white/5 px-6 py-3 text-sm font-semibold text-white hover:bg-white/15 disabled:opacity-60"
              >
                {busy ? "Ingresando..." : "Probar como invitado"}
              </button>
            )}
          </div>
          <ul className="mt-12 grid sm:grid-cols-3 gap-4 sm:gap-6 text-xs sm:text-[13px] text-white/85 w-full max-w-3xl">
            <li className="border-t border-white/25 pt-3">Responde solo con sus documentos y la normativa cargada</li>
            <li className="border-t border-white/25 pt-3">Cada consulta queda registrada en un ticket</li>
            <li className="border-t border-white/25 pt-3">Para usted solo o para todo su estudio</li>
          </ul>
        </div>
        <a
          href="https://images.unsplash.com/photo-1436450412740-6b988f486c6b?q=80&w=1170&auto=format&fit=crop&ixlib=rb-4.1.0&ixid=NHwxMjA3fDA%3D"
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-2 right-3 text-[10px] text-white/50 hover:text-white/80"
        >
          Foto: Claire Anderson / Unsplash
        </a>
      </section>

      {/* ------------------------------------------------------------ PILARES */}
      <Section id="funciones" eyebrow="Qué incluye" title="Tres formas de trabajar, una misma base legal">
        <div className="grid md:grid-cols-3 gap-5">
          <Pillar
            tag="Chat jurídico"
            title="Consultas individuales"
            text="Abra un expediente, marque los documentos del cliente y pregunte en lenguaje natural. Cada respuesta enumera las fuentes con el artículo y el fragmento usado."
            points={["Ideal para consultas rápidas o casos propios", "Disponible incluso sin cuenta, como invitado"]}
          />
          <Pillar
            tag="Grupos"
            title="Casos en equipo"
            text="Cree un chat grupal e invite a sus socios, colegas o al equipo del estudio. Todos ven las consultas, los documentos y las respuestas del mismo caso."
            points={["El creador decide quién entra y quién sale", "Nadie fuera del grupo puede ver el caso"]}
            highlight
          />
          <Pillar
            tag="Expedientes"
            title="Casos auditables"
            text="Cada chat es un caso numerado. Todo queda registrado: quién consultó, qué documentos y normas se usaron, qué modelo respondió y cuándo."
            points={["Registro inalterable, verificable con hash", "Exportable en un archivo para su archivo"]}
          />
        </div>
        <div className="mt-6 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 grid md:grid-cols-[auto_1fr] gap-4 items-start">
          <span className="text-xs font-bold uppercase tracking-widest text-[var(--navy)] bg-[var(--gold)]/25 rounded px-2 py-1 w-fit">RAG con IA</span>
          <p className="text-sm sm:text-[15px] leading-relaxed text-[var(--navy)]">
            <strong>La IA no responde de memoria.</strong> Antes de contestar busca los artículos y fragmentos más pertinentes en su
            Base de Conocimiento y en el expediente (búsqueda por significado y por texto), y redacta la respuesta solo a partir de ellos.
            Si las fuentes no alcanzan, lo dice y le indica qué norma o documento falta cargar.
          </p>
        </div>
      </Section>

      {/* ------------------------------------------------------------ CASOS DE USO */}
      <Section id="casos" eyebrow="Casos de uso" title="Pensado para el trabajo diario de un estudio" tinted>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          <UseCase
            area="Derecho militar y penal"
            title="¿Falta disciplinaria o delito?"
            text="Con “Relacionar normas”, JurisIA verifica primero si el hecho encuadra en el régimen disciplinario de las Fuerzas Armadas y, solo si lo excede, deriva al Código Penal, con el análisis visible en la respuesta."
          />
          <UseCase
            area="Laboral"
            title="Despidos y liquidaciones"
            text="Cargue telegramas, recibos y chats del cliente y cruce los hechos con la Ley de Contrato de Trabajo: preaviso, antigüedad, indemnizaciones, con cita del artículo."
          />
          <UseCase
            area="Garantías constitucionales"
            title="Control de jerarquía"
            text="Las relaciones de jerarquía hacen que cada respuesta se contraste con la Constitución Nacional y los tratados con jerarquía constitucional."
          />
          <UseCase
            area="Propiedad intelectual"
            title="Patentes y marcas"
            text="Elija solo la carpeta de normativa que corresponde: una consulta sobre patentes no se mezcla con derecho militar ni laboral."
          />
          <UseCase
            area="Estudios y equipos"
            title="Socios trabajando el mismo caso"
            text="Un chat grupal por expediente: el equipo comparte documentos y consultas, y queda constancia de quién preguntó qué."
          />
          <UseCase
            area="Prueba documental"
            title="Revisión de documentos del cliente"
            text="PDF, Word, Excel, texto y conversaciones exportadas: JurisIA los lee, los divide por artículo o párrafo y los usa como fuente en sus consultas."
          />
        </div>
      </Section>

      {/* ------------------------------------------------------------ BENEFICIOS */}
      <Section eyebrow="Beneficios" title="Cómo lo ayuda en la práctica">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-8">
          <Benefit title="Menos tiempo buscando" text="Llegue al artículo pertinente en segundos en lugar de recorrer códigos completos." />
          <Benefit title="Fuentes verificables" text="Cada afirmación lleva su etiqueta de fuente y el extracto, para que lo controle antes de usarlo." />
          <Benefit title="Respaldo documental" text="El ticket guarda la consulta, las fuentes y la respuesta, con fecha, autor y huella digital." />
          <Benefit title="Base legal del estudio" text="Una biblioteca común que crece con las propuestas del equipo y la revisión de un administrador." />
        </div>
      </Section>

      {/* ------------------------------------------------------------ COMO FUNCIONA */}
      <Section id="como-funciona" eyebrow="Cómo funciona" title="De la pregunta a la respuesta fundada, en cuatro pasos" tinted>
        <ol className="grid md:grid-cols-4 gap-5">
          {[
            ["Cargue la normativa", "Leyes, códigos y doctrina en PDF, Word o enlaces de InfoLEG, organizados en carpetas. Lo que propone el equipo se usa una vez aprobado."],
            ["Abra el expediente", "Cree un chat individual o grupal y suba los documentos del caso: escritos, contratos, telegramas, recibos."],
            ["Consulte", "Elija qué normativa usar, si quiere relacionar normas y qué modelo de IA. Pregunte como lo haría con un colega."],
            ["Revise y archive", "Lea la respuesta con sus fuentes, verifique los extractos y descargue el caso con todo el registro."],
          ].map(([t, d], i) => (
            <li key={t} className="bg-white rounded-lg border border-[var(--border)] p-5">
              <span className="w-9 h-9 rounded-full bg-[var(--navy)] text-white font-bold flex items-center justify-center" style={serif}>
                {i + 1}
              </span>
              <h3 className="mt-4 font-bold text-[var(--navy)]" style={serif}>
                {t}
              </h3>
              <p className="mt-2 text-sm text-[var(--muted-foreground)] leading-relaxed">{d}</p>
            </li>
          ))}
        </ol>
      </Section>

      {/* ------------------------------------------------------------ SEGURIDAD */}
      <Section id="seguridad" eyebrow="Seguridad y auditoría" title="Sus casos son suyos">
        <div className="grid lg:grid-cols-2 gap-8 items-start">
          <ul className="space-y-4">
            {[
              ["Acceso privado por caso", "Un expediente solo lo ven su creador y los miembros que él invite. Ni los administradores pueden abrir chats ajenos."],
              ["Cuentas protegidas", "Ingreso con email o con Google, contraseñas cifradas, bloqueo ante intentos repetidos y recuperación por email con enlace de un solo uso."],
              ["Registro inalterable", "La auditoría solo admite agregar eventos, encadenados con hash: cualquier modificación posterior se detecta."],
              ["Base legal controlada", "Los aportes de usuarios e invitados quedan pendientes hasta que un administrador los aprueba."],
            ].map(([t, d]) => (
              <li key={t} className="flex gap-4">
                <span className="mt-1.5 w-2.5 h-2.5 rounded-full bg-[var(--gold)] shrink-0" />
                <div>
                  <h3 className="font-bold text-[var(--navy)]">{t}</h3>
                  <p className="text-sm text-[var(--muted-foreground)] leading-relaxed mt-1">{d}</p>
                </div>
              </li>
            ))}
          </ul>
          <TicketPreview />
        </div>
      </Section>

      {/* ------------------------------------------------------------ ROLES */}
      <Section eyebrow="Accesos" title="Empiece como quiera" tinted>
        <div className="grid md:grid-cols-3 gap-5">
          <Role
            name="Invitado"
            text="Sin registrarse. Ideal para probar."
            items={["Chat individual", "Consultar la Base de Conocimiento", "Proponer documentos y normas", "Al crear su cuenta, conserva sus chats"]}
          />
          <Role
            name="Usuario"
            text="Cuenta con email o Google."
            items={["Todo lo del invitado", "Chats grupales con su equipo", "Tickets propios y compartidos con su equipo", "Recuperación de contraseña"]}
            highlight
          />
          <Role
            name="Administrador"
            text="Para quien gestiona el estudio."
            items={["Todo lo del usuario", "Aprobar o rechazar propuestas", "Gestionar la Base de Conocimiento", "Administrar usuarios y permisos"]}
          />
        </div>
      </Section>

      {/* ------------------------------------------------------------ FAQ */}
      <Section id="preguntas" eyebrow="Preguntas frecuentes" title="Antes de empezar">
        <div className="max-w-3xl divide-y divide-[var(--border)] border-y border-[var(--border)]">
          {[
            ["¿Reemplaza el criterio de un abogado?", "No. JurisIA es una herramienta de apoyo para encontrar y ordenar fuentes. No constituye asesoramiento legal oficial: verifique siempre la información y aplique su criterio profesional."],
            ["¿De dónde saca las respuestas?", "Solo de los documentos marcados en el expediente y de las carpetas de normativa que usted elige en cada consulta. No busca en internet al responder."],
            ["¿Puede equivocarse?", "Sí. Por eso cada respuesta muestra las fuentes y el extracto utilizado, para que pueda controlarlo antes de usarlo."],
            ["¿Qué pasa si una consulta excede una norma?", "Si activa “Relacionar normas”, JurisIA analiza primero si el hecho queda dentro de la norma de origen y, si la excede, consulta la norma relacionada (por ejemplo, del régimen militar al Código Penal)."],
            ["¿Qué formatos acepta?", "PDF con texto, Word (.docx), Excel (.xlsx), texto (.txt), Markdown (.md) y enlaces web como los de InfoLEG."],
            ["¿Quién ve mis expedientes?", "Solo usted y, si el chat es grupal, las personas que invite. Puede quitarlas en cualquier momento."],
          ].map(([q, a]) => (
            <details key={q} className="group py-4">
              <summary className="cursor-pointer list-none flex items-center justify-between gap-4 font-semibold text-[var(--navy)]">
                {q}
                <span className="text-[var(--gold)] text-xl leading-none transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 text-sm text-[var(--muted-foreground)] leading-relaxed">{a}</p>
            </details>
          ))}
        </div>
      </Section>

      {/* ------------------------------------------------------------ CTA */}
      <section className="bg-[var(--navy)] text-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-14 sm:py-16 text-center">
          <h2 className="text-2xl sm:text-4xl font-black" style={serif}>
            Su próxima consulta, con la norma a la vista.
          </h2>
          <p className="mt-4 text-white/80">Cree su cuenta en un minuto o pruebe ahora como invitado.</p>
          <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center">
            <PrimaryCta signedIn={!!session} />
            {!session && (
              <button
                onClick={tryAsGuest}
                disabled={busy}
                className="inline-flex justify-center rounded-md border border-white/40 px-6 py-3 text-sm font-semibold hover:bg-white/10"
              >
                Probar como invitado
              </button>
            )}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------ FOOTER */}
      <footer className="bg-[#002A57] text-white/70 text-sm">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 grid gap-8 md:grid-cols-3">
          <div>
            <div className="flex items-center gap-2">
              <LogoMark className="w-7 h-7" />
              <span className="text-white font-bold text-lg" style={serif}>
                JurisIA
              </span>
            </div>
            <p className="mt-2 text-xs">Asistente Legal con Inteligencia Artificial</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-widest text-[var(--gold)] font-semibold">Soporte técnico y ayuda</p>
            <ul className="mt-3 space-y-2">
              <li>
                <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Soporte JurisIA")}`} className="text-white hover:text-[var(--gold)] break-all">
                  {SUPPORT_EMAIL}
                </a>
              </li>
              <li>
                <a href={SUPPORT_WHATSAPP} target="_blank" rel="noreferrer" className="text-white hover:text-[var(--gold)]">
                  WhatsApp {SUPPORT_PHONE}
                </a>
              </li>
            </ul>
          </div>
          <p className="text-xs leading-relaxed md:text-right">
            JurisIA es una herramienta de apoyo. No constituye asesoramiento legal oficial. Consulte siempre con un profesional matriculado.
          </p>
        </div>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ piezas */

function PrimaryCta({ signedIn }: { signedIn: boolean }) {
  const cls = "inline-flex justify-center rounded-md bg-[var(--gold)] px-6 py-3 text-sm font-bold text-[var(--navy)] hover:brightness-105";
  return signedIn ? (
    <Link to="/chat" className={cls}>
      Ir a mis chats
    </Link>
  ) : (
    <Link to="/ingresar" search={{ modo: "registro" }} className={cls}>
      Crear cuenta
    </Link>
  );
}

/** Balanza de la justicia (icono "scale" de Lucide, licencia ISC). */
function LogoMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#003B7A" />
      <g transform="translate(4 4)" fill="none" stroke="#F6B40E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3v18" />
        <path d="m19 8 3 8a5 5 0 0 1-6 0zV7" />
        <path d="M3 7h1a17 17 0 0 0 8-2 17 17 0 0 0 8 2h1" />
        <path d="m5 8 3 8a5 5 0 0 1-6 0zV7" />
        <path d="M7 21h10" />
      </g>
    </svg>
  );
}

function Section({
  id,
  eyebrow,
  title,
  children,
  tinted,
}: {
  id?: string;
  eyebrow: string;
  title: string;
  children: ReactNode;
  tinted?: boolean;
}) {
  return (
    <section id={id} className={`scroll-mt-20 ${tinted ? "bg-[var(--surface)]" : "bg-white"}`}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-20">
        <p className="text-xs uppercase tracking-[0.18em] font-semibold text-[var(--celeste)]">{eyebrow}</p>
        <h2 className="mt-2 text-2xl sm:text-4xl font-black text-[var(--navy)] max-w-3xl" style={serif}>
          {title}
        </h2>
        <div className="mt-8 sm:mt-10">{children}</div>
      </div>
    </section>
  );
}

function Pillar({ tag, title, text, points, highlight }: { tag: string; title: string; text: string; points: string[]; highlight?: boolean }) {
  return (
    <article className={`rounded-lg p-6 border ${highlight ? "border-[var(--navy)] bg-[var(--navy)] text-white" : "border-[var(--border)] bg-white"}`}>
      <span className={`text-[11px] font-bold uppercase tracking-widest ${highlight ? "text-[var(--gold)]" : "text-[var(--celeste)]"}`}>{tag}</span>
      <h3 className={`mt-2 text-xl font-bold ${highlight ? "text-white" : "text-[var(--navy)]"}`} style={serif}>
        {title}
      </h3>
      <p className={`mt-3 text-sm leading-relaxed ${highlight ? "text-white/85" : "text-[var(--muted-foreground)]"}`}>{text}</p>
      <ul className="mt-4 space-y-2 text-sm">
        {points.map((p) => (
          <li key={p} className="flex gap-2">
            <span className="text-[var(--gold)] font-bold">—</span>
            <span className={highlight ? "text-white" : "text-[var(--navy)]"}>{p}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

function UseCase({ area, title, text }: { area: string; title: string; text: string }) {
  return (
    <article className="bg-white rounded-lg border border-[var(--border)] border-t-[3px] border-t-[var(--gold)] p-5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--celeste)]">{area}</p>
      <h3 className="mt-1.5 text-lg font-bold text-[var(--navy)]" style={serif}>
        {title}
      </h3>
      <p className="mt-2 text-sm text-[var(--muted-foreground)] leading-relaxed">{text}</p>
    </article>
  );
}

function Benefit({ title, text }: { title: string; text: string }) {
  return (
    <div className="border-t-2 border-[var(--navy)] pt-4">
      <h3 className="font-bold text-[var(--navy)]" style={serif}>
        {title}
      </h3>
      <p className="mt-2 text-sm text-[var(--muted-foreground)] leading-relaxed">{text}</p>
    </div>
  );
}

function Role({ name, text, items, highlight }: { name: string; text: string; items: string[]; highlight?: boolean }) {
  return (
    <div className={`rounded-lg p-6 bg-white border ${highlight ? "border-[var(--gold)] border-2" : "border-[var(--border)]"}`}>
      <h3 className="text-xl font-bold text-[var(--navy)]" style={serif}>
        {name}
      </h3>
      <p className="text-sm text-[var(--muted-foreground)] mt-1">{text}</p>
      <ul className="mt-4 space-y-2 text-sm text-[var(--navy)]">
        {items.map((i) => (
          <li key={i} className="flex gap-2">
            <span className="text-[var(--gold)]">✓</span>
            {i}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ilustracion del registro de auditoria (ejemplo). */
function TicketPreview() {
  const rows = [
    ["10:02", "Dra. Gómez", "Creación del caso"],
    ["10:03", "Dra. Gómez", "Miembro invitado: Dr. Ruiz"],
    ["10:05", "Dr. Ruiz", "Carga de documento · sha256 9f2c…"],
    ["10:07", "Dr. Ruiz", "Consulta"],
    ["10:07", "JurisIA", "Respuesta · 3 fuentes"],
  ];
  return (
    <div className="rounded-xl border border-[var(--border)] bg-white shadow-sm overflow-hidden">
      <div className="px-4 py-3 bg-[var(--surface)] border-b border-[var(--border)] flex items-center justify-between">
        <p className="text-sm font-bold text-[var(--navy)]" style={serif}>
          Ticket JUR-000128 — auditoría
        </p>
        <span className="text-[10px] font-semibold text-[var(--navy)] bg-[var(--gold)]/25 rounded px-2 py-0.5">Ejemplo</span>
      </div>
      <ul className="divide-y divide-[var(--border)] text-xs">
        {rows.map(([h, who, what], i) => (
          <li key={i} className="px-4 py-2.5 grid grid-cols-[3rem_6.5rem_1fr] gap-2">
            <span className="text-[var(--muted-foreground)]">{h}</span>
            <span className="text-[var(--navy)] font-medium truncate">{who}</span>
            <span className="truncate">{what}</span>
          </li>
        ))}
      </ul>
      <p className="px-4 py-3 text-[11px] text-[var(--navy)] bg-[var(--celeste-soft)]">
        Cadena de auditoría íntegra: ningún evento fue alterado.
      </p>
    </div>
  );
}
