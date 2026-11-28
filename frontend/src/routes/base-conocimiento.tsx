import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { JurisLayout } from "@/components/JurisLayout";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { actions, useJurisia } from "@/lib/jurisia-store";
import type { ApiFolder } from "@/lib/api";

export const Route = createFileRoute("/base-conocimiento")({
  head: () => ({
    meta: [
      { title: "Base de Conocimiento — JurisIA" },
      { name: "description", content: "Leyes, códigos y doctrina que JurisIA usa como base en las consultas." },
    ],
  }),
  component: KbPage,
});

const STATUS: Record<string, string> = { procesando: "Procesando documento...", listo: "Listo", error: "Error" };
const REL_LABEL: Record<string, string> = {
  derivacion: "Derivación (si el hecho excede la norma origen)",
  jerarquia: "Jerarquía (norma superior a controlar)",
  supletoria: "Supletoria (se aplica en subsidio)",
};

function KbPage() {
  const { folders, foldersLoaded } = useJurisia();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const submit = () => {
    if (!name.trim()) return;
    void actions.createFolder(name.trim());
    setName("");
    setCreating(false);
  };

  return (
    <JurisLayout>
      <div className="flex-1 bg-[var(--surface)]">
        <div className="max-w-[900px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
          <h1 className="text-3xl sm:text-4xl font-black text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
            Base de Conocimiento Legal
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[var(--navy)]/80 leading-relaxed">
            Aquí se cargan las leyes, códigos y doctrina que JurisIA usará como base en las consultas.
            Esta información es permanente y no pertenece a ningún caso en particular. En cada consulta puede elegir qué carpetas usar.
          </p>

          <div className="mt-8">
            {!creating ? (
              <button onClick={() => setCreating(true)} className="bg-[var(--navy)] text-white px-5 py-2.5 rounded-md font-semibold text-sm">
                Crear nueva carpeta
              </button>
            ) : (
              <div className="flex flex-col sm:flex-row gap-2 max-w-md">
                <input
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nombre de la carpeta"
                  className="flex-1 px-3 py-2 border border-[var(--border)] rounded-md text-sm bg-white"
                  onKeyDown={(e) => e.key === "Enter" && submit()}
                />
                <button onClick={submit} className="bg-[var(--navy)] text-white px-4 py-2 rounded-md text-sm font-semibold">
                  Crear
                </button>
                <button onClick={() => { setCreating(false); setName(""); }} className="px-4 py-2 border border-[var(--border)] rounded-md text-sm">
                  Cancelar
                </button>
              </div>
            )}
          </div>

          <div className="mt-8 space-y-3">
            {!foldersLoaded && <p className="text-sm text-[var(--muted-foreground)]">Cargando carpetas...</p>}
            {folders.map((f) => (
              <FolderRow key={f.id} folder={f} open={openId === f.id} onToggle={() => setOpenId(openId === f.id ? null : f.id)} />
            ))}
            {foldersLoaded && folders.length === 0 && <p className="text-sm text-[var(--muted-foreground)]">No hay carpetas creadas.</p>}
          </div>

          <RelationsSection />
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

function FolderRow({ folder, open, onToggle }: { folder: ApiFolder; open: boolean; onToggle: () => void }) {
  const [url, setUrl] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const n = folder.documents.length;

  return (
    <div className="bg-white border border-[var(--border)] rounded-md overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-4">
        <div className="min-w-0">
          <div className="font-semibold text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
            {folder.name}
          </div>
          <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
            {n} documento{n === 1 ? "" : "s"}
            {folder.description ? ` · ${folder.description}` : ""}
          </div>
        </div>
        <div className="flex gap-2 shrink-0">
          <button onClick={onToggle} className="px-4 py-2 text-sm border border-[var(--navy)] text-[var(--navy)] rounded-md font-medium hover:bg-[var(--celeste-soft)]">
            {open ? "Cerrar" : "Abrir"}
          </button>
          <button
            onClick={() => {
              if (confirm(`¿Eliminar la carpeta "${folder.name}"? También se desactivan sus relaciones.`)) void actions.deleteFolder(folder.id);
            }}
            className="px-4 py-2 text-sm text-red-600 rounded-md hover:underline"
          >
            Eliminar carpeta
          </button>
        </div>
      </div>

      {open && (
        <div className="px-3 sm:px-5 pb-5 pt-2 border-t border-[var(--border)] bg-[var(--surface)] space-y-4">
          <div
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
              if (!e.dataTransfer.files.length && /^https?:\/\//.test(text)) {
                void actions.addFolderLink(folder.id, text.trim());
                return;
              }
              void actions.addFolderFiles(folder.id, Array.from(e.dataTransfer.files));
            }}
            className="border-2 border-dashed border-[var(--celeste)] rounded-md p-6 text-center cursor-pointer bg-white hover:bg-[var(--celeste-soft)]/40"
          >
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,.xlsx"
              hidden
              onChange={(e) => {
                void actions.addFolderFiles(folder.id, Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <p className="text-sm text-[var(--navy)] font-medium">Arrastre documentos, archivos, o pegue un enlace web aquí</p>
            <p className="text-xs text-[var(--muted-foreground)] mt-2">PDF, Word (.docx), texto (.txt), Markdown (.md), Excel (.xlsx)</p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
            <label className="text-sm text-[var(--navy)] whitespace-nowrap">O ingrese un enlace (URL):</label>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://servicios.infoleg.gob.ar/..."
              className="flex-1 px-3 py-2 border border-[var(--border)] rounded-md text-sm bg-white"
            />
            <button
              onClick={() => {
                if (url.trim()) {
                  void actions.addFolderLink(folder.id, url.trim());
                  setUrl("");
                }
              }}
              className="bg-[var(--navy)] text-white px-4 py-2 rounded-md text-sm font-semibold"
            >
              Agregar enlace
            </button>
          </div>

          {n > 0 && (
            <ul className="bg-white border border-[var(--border)] rounded-md divide-y divide-[var(--border)]">
              {folder.documents.map((it) => (
                <li key={it.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 sm:px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="text-[var(--navy)] font-medium break-all sm:truncate" title={it.url ?? it.name}>{it.name}</div>
                    <div className={`text-xs mt-0.5 flex items-center gap-2 ${it.status === "error" ? "text-destructive" : "text-[var(--muted-foreground)]"}`}>
                      {it.status === "procesando" && <LoadingIndicator kind="document" />}
                      {it.source_type === "enlace" ? "Enlace" : "Archivo"} · {STATUS[it.status]}
                      {it.status === "listo" && ` · ${it.n_chunks} fragmento(s)`}
                      {it.error ? `: ${it.error}` : ""}
                    </div>
                  </div>
                  <div className="flex gap-3 sm:ml-3 shrink-0">
                    {it.status !== "procesando" && (
                      <button onClick={() => actions.reprocessDoc(it.id)} className="text-xs text-[var(--navy)] hover:underline">
                        Reprocesar
                      </button>
                    )}
                    <button onClick={() => actions.removeFolderItem(it.id)} className="text-xs text-red-600 hover:underline">
                      Eliminar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function RelationsSection() {
  const { folders, relations } = useJurisia();
  const [src, setSrc] = useState("");
  const [dst, setDst] = useState("");
  const [type, setType] = useState("derivacion");
  const [criterion, setCriterion] = useState("");

  const create = () => {
    if (!src || !dst || src === dst) return;
    void actions.createRelation({ source_folder_id: src, target_folder_id: dst, relation_type: type, criterion });
    setCriterion("");
  };

  return (
    <section className="mt-10 sm:mt-14">
      <h2 className="text-xl sm:text-2xl font-bold text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
        Relaciones entre normas
      </h2>
      <p className="mt-2 text-sm text-[var(--navy)]/80 leading-relaxed">
        Se aplican solo cuando en la consulta se marca "Relacionar normas". En una derivación, JurisIA primero verifica si el hecho
        encuadra en la norma de origen y, solo si la excede, consulta la norma de destino (por ejemplo: Régimen Militar → Código Penal
        cuando un militar mata a su compañero).
      </p>

      <ul className="mt-5 bg-white border border-[var(--border)] rounded-md divide-y divide-[var(--border)]">
        {relations.length === 0 && <li className="px-4 py-3 text-sm text-[var(--muted-foreground)]">No hay relaciones configuradas.</li>}
        {relations.map((r) => (
          <li key={r.id} className={`px-4 py-3 text-sm flex flex-col sm:flex-row items-start justify-between gap-2 sm:gap-4 ${r.active ? "" : "opacity-50"}`}>
            <div className="min-w-0">
              <div className="text-[var(--navy)] font-medium">
                {r.source_name} → {r.target_name}
              </div>
              <div className="text-xs text-[var(--muted-foreground)] mt-0.5">{REL_LABEL[r.relation_type]}</div>
              {r.criterion && <div className="text-xs mt-1 text-[var(--foreground)]">{r.criterion}</div>}
            </div>
            <div className="flex gap-3 shrink-0">
              <button className="text-xs underline text-[var(--navy)]" onClick={() => actions.toggleRelation(r.id, !r.active)}>
                {r.active ? "Desactivar" : "Activar"}
              </button>
              <button className="text-xs text-red-600 hover:underline" onClick={() => confirm("¿Eliminar la relación?") && actions.deleteRelation(r.id)}>
                Eliminar
              </button>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-5 bg-white border border-[var(--border)] rounded-md p-4 space-y-3">
        <p className="text-sm font-semibold text-[var(--navy)]">Nueva relación</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select value={src} onChange={(e) => setSrc(e.target.value)} className="px-2 py-2 border border-[var(--border)] rounded-md text-sm">
            <option value="">Norma de origen...</option>
            {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <select value={type} onChange={(e) => setType(e.target.value)} className="px-2 py-2 border border-[var(--border)] rounded-md text-sm">
            <option value="derivacion">Derivación</option>
            <option value="jerarquia">Jerarquía</option>
            <option value="supletoria">Supletoria</option>
          </select>
          <select value={dst} onChange={(e) => setDst(e.target.value)} className="px-2 py-2 border border-[var(--border)] rounded-md text-sm">
            <option value="">Norma de destino...</option>
            {folders.filter((f) => f.id !== src).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </div>
        <textarea
          value={criterion}
          onChange={(e) => setCriterion(e.target.value)}
          rows={2}
          placeholder="Criterio: cuándo aplica (ej.: si el hecho constituye delito y excede las faltas disciplinarias)"
          className="w-full px-3 py-2 border border-[var(--border)] rounded-md text-sm resize-none"
        />
        <button
          onClick={create}
          disabled={!src || !dst || src === dst}
          className="w-full sm:w-auto bg-[var(--navy)] text-white px-4 py-2 rounded-md text-sm font-semibold disabled:opacity-50"
        >
          Crear relación
        </button>
      </div>
    </section>
  );
}
