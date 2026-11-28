import { createFileRoute, Link } from "@tanstack/react-router";
import { JurisLayout } from "@/components/JurisLayout";
import { KnowledgeBase } from "@/components/KnowledgeBase";
import { useSession } from "@/lib/session";

export const Route = createFileRoute("/base-conocimiento")({
  head: () => ({
    meta: [
      { title: "Base de Conocimiento — JurisIA" },
      { name: "description", content: "Leyes, códigos y doctrina que JurisIA usa como base en las consultas." },
    ],
  }),
  component: KbPage,
});

function KbPage() {
  const isAdmin = useSession()?.user.role === "admin";
  return (
    <JurisLayout scroll>
      <div className="flex-1 bg-[var(--surface)]">
        <div className="max-w-[900px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
          <h1 className="text-3xl sm:text-4xl font-black text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
            Base de Conocimiento Legal
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[var(--navy)]/80 leading-relaxed">
            Aquí están las leyes, códigos y doctrina que JurisIA usa como base en las consultas.
            Esta información es permanente y no pertenece a ningún caso en particular. En cada consulta puede elegir qué carpetas usar.
          </p>
          {isAdmin && (
            <p className="mt-3 text-sm text-[var(--navy)]">
              Para aprobar propuestas, eliminar o desactivar, use{" "}
              <Link to="/admin" className="underline font-semibold">Administrar sistema</Link>.
            </p>
          )}
          <KnowledgeBase mode="public" isAdmin={isAdmin} />
        </div>

        <footer className="bg-[var(--navy)] text-white mt-12 sm:mt-16">
          <div className="max-w-[1100px] mx-auto px-5 sm:px-8 py-10 sm:py-12 grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-12">
            <div>
              <p className="text-xs uppercase tracking-widest text-white/60 mb-3">Limitaciones importantes</p>
              <h3 className="text-xl sm:text-2xl font-bold mb-5" style={{ fontFamily: "var(--font-serif)" }}>
                Lo que JurisIA NO puede hacer
              </h3>
              <ul className="space-y-2.5 text-sm text-white/90 leading-relaxed">
                <li>— No interpreta el caso concreto con criterio jurídico propio.</li>
                <li>— No conoce jurisprudencia posterior a la fecha de los documentos cargados.</li>
                <li>— No reemplaza la firma ni el criterio de un abogado matriculado.</li>
                <li>— Solo responde con los documentos y normas cargados en el sistema.</li>
                <li>— Puede cometer errores: siempre verifique la información antes de utilizarla.</li>
                <li>— No está homologado como herramienta legal oficial.</li>
              </ul>
            </div>
            <div>
              <p className="text-xs uppercase tracking-widest text-white/60 mb-3">Enlaces útiles</p>
              <h3 className="text-xl sm:text-2xl font-bold mb-5" style={{ fontFamily: "var(--font-serif)" }}>
                Recursos legales de Argentina
              </h3>
              <ul className="space-y-2.5 text-sm text-white/90 leading-relaxed">
                <li><a className="hover:text-[var(--gold)]" target="_blank" rel="noreferrer" href="https://www.boletinoficial.gob.ar">Boletín Oficial de la República Argentina (boletinoficial.gob.ar)</a></li>
                <li><a className="hover:text-[var(--gold)]" target="_blank" rel="noreferrer" href="https://www.infoleg.gob.ar">InfoLEG - Información Legislativa (infoleg.gob.ar)</a></li>
                <li><a className="hover:text-[var(--gold)]" target="_blank" rel="noreferrer" href="https://www.pjn.gov.ar">Poder Judicial de la Nación (pjn.gov.ar)</a></li>
                <li><a className="hover:text-[var(--gold)]" target="_blank" rel="noreferrer" href="http://www.saij.gob.ar">SAIJ - Sistema Argentino de Información Jurídica (saij.gob.ar)</a></li>
                <li><a className="hover:text-[var(--gold)]" target="_blank" rel="noreferrer" href="https://www.argentina.gob.ar/justicia">Ministerio de Justicia (justicia.gob.ar)</a></li>
                <li><a className="hover:text-[var(--gold)]" target="_blank" rel="noreferrer" href="https://www.cpacf.org.ar">Colegio Público de Abogados de CABA (cpacf.org.ar)</a></li>
              </ul>
            </div>
          </div>
          <div className="border-t border-white/15">
            <p className="max-w-[900px] mx-auto px-5 sm:px-8 py-6 text-xs text-center text-white/70">
              JurisIA es una herramienta de apoyo. No constituye asesoramiento legal oficial. Consulte siempre con un profesional matriculado.
            </p>
          </div>
        </footer>
      </div>
    </JurisLayout>
  );
}
