import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { api, type ApiFolder, type ApiRelation, type Approval } from "@/lib/api";
import { actions, useJurisia } from "@/lib/jurisia-store";

const STATUS: Record<string, string> = { procesando: "Procesando documento...", listo: "Listo", error: "Error" };
const REL_LABEL: Record<string, string> = {
  derivacion: "Derivación (si el hecho excede la norma origen)",
  jerarquia: "Jerarquía (norma superior a controlar)",
  supletoria: "Supletoria (se aplica en subsidio)",
};

/**
 * Base de conocimiento.
 * - mode "public": lo aprobado + las propuestas propias. Cargar = proponer (los admins cargan directo).
 *   No permite eliminar ni desactivar.
 * - mode "admin": todo (incluido lo pendiente) con eliminar, reprocesar y activar/desactivar.
 */
export function KnowledgeBase({ mode, isAdmin }: { mode: "public" | "admin"; isAdmin: boolean }) {
  const admin = mode === "admin";
  const store = useJurisia();
  const [adminFolders, setAdminFolders] = useState<ApiFolder[] | null>(null);
  const [adminRelations, setAdminRelations] = useState<ApiRelation[]>([]);

  const reloadAdmin = useCallback(async () => {
    if (!admin) return;
    try {
      const [f, r] = await Promise.all([api.folders(true), api.relations(true)]);
      setAdminFolders(f);
      setAdminRelations(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo cargar la base de conocimiento");
    }
  }, [admin]);

  useEffect(() => {
    void reloadAdmin();
  }, [reloadAdmin]);

  // documentos en proceso en la vista admin
  useEffect(() => {
    if (!admin || !adminFolders?.some((f) => f.documents.some((d) => d.status === "procesando"))) return;
    const t = setTimeout(() => void reloadAdmin(), 2500);
    return () => clearTimeout(t);
  }, [admin, adminFolders, reloadAdmin]);

  const folders = admin ? (adminFolders ?? []) : store.folders;
  const relations = admin ? adminRelations : store.relations;
  const loaded = admin ? adminFolders !== null : store.foldersLoaded;
  const after = async () => {
    await Promise.all([actions.loadFolders(), actions.loadRelations(), reloadAdmin()]);
  };

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const direct = isAdmin; // los admins no necesitan aprobacion

  const submit = async () => {
    if (!name.trim()) return;
    await actions.createFolder(name.trim());
    await after();
    setName("");
    setCreating(false);
  };

  return (
    <>
      {!direct && (
        <p className="mt-4 text-xs sm:text-sm bg-white border border-[var(--gold)] rounded-md px-4 py-3 text-[var(--navy)]">
          Puede proponer carpetas, documentos, enlaces y relaciones. Quedan <strong>pendientes</strong> hasta que un
          administrador los apruebe; recién entonces se usan en las consultas.
        </p>
      )}
      <div className="mt-6">
        {!creating ? (
          <button onClick={() => setCreating(true)} className="bg-[var(--navy)] text-white px-5 py-2.5 rounded-md font-semibold text-sm">
            {direct ? "Crear nueva carpeta" : "Proponer nueva carpeta"}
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
              {direct ? "Crear" : "Proponer"}
            </button>
            <button
              onClick={() => {
                setCreating(false);
                setName("");
              }}
              className="px-4 py-2 border border-[var(--border)] rounded-md text-sm"
            >
              Cancelar
            </button>
          </div>
        )}
      </div>

      <div className="mt-6 space-y-3">
        {!loaded && <p className="text-sm text-[var(--muted-foreground)]">Cargando carpetas...</p>}
        {folders.map((f) => (
          <FolderRow
            key={f.id}
            folder={f}
            admin={admin}
            direct={direct}
            open={openId === f.id}
            onToggle={() => setOpenId(openId === f.id ? null : f.id)}
            after={after}
          />
        ))}
        {loaded && folders.length === 0 && <p className="text-sm text-[var(--muted-foreground)]">No hay carpetas.</p>}
      </div>

      <RelationsSection folders={folders} relations={relations} admin={admin} direct={direct} after={after} />
    </>
  );
}

/** Ver / descargar el archivo original, o abrir el enlace. Disponible para todos. */
export function DocumentLinks({ doc }: { doc: { id: string; name: string; source_type: string; url: string | null } }) {
  const open = (download: boolean) =>
    api.openDocument(doc.id, doc.name, download).catch((e) => toast.error(e instanceof Error ? e.message : "No se pudo abrir"));
  if (doc.source_type === "enlace") {
    return doc.url ? (
      <a href={doc.url} target="_blank" rel="noopener noreferrer" className="text-xs text-[var(--navy)] underline">
        Abrir enlace
      </a>
    ) : null;
  }
  const viewable = /\.(pdf|txt|md)$/i.test(doc.name);
  return (
    <>
      {viewable && (
        <button onClick={() => open(false)} className="text-xs text-[var(--navy)] underline">
          Ver
        </button>
      )}
      <button onClick={() => open(true)} className="text-xs text-[var(--navy)] underline">
        Descargar
      </button>
    </>
  );
}

export function ApprovalBadge({ approval, note }: { approval?: Approval; note?: string | null }) {
  if (!approval || approval === "aprobado") return null;
  return approval === "pendiente" ? (
    <span className="inline-block text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[var(--gold)]/20 text-[#8a6400]">
      Pendiente de aprobación
    </span>
  ) : (
    <span className="inline-block text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-red-50 text-red-700" title={note ?? ""}>
      Rechazada{note ? `: ${note}` : ""}
    </span>
  );
}

function FolderRow({
  folder,
  admin,
  direct,
  open,
  onToggle,
  after,
}: {
  folder: ApiFolder;
  admin: boolean;
  direct: boolean;
  open: boolean;
  onToggle: () => void;
  after: () => Promise<void>;
}) {
  const [url, setUrl] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const n = folder.documents.length;
  const canAdd = folder.approval !== "rechazado";

  const addFiles = async (files: File[]) => {
    await actions.addFolderFiles(folder.id, files);
    await after();
  };
  const addLink = async (link: string) => {
    await actions.addFolderLink(folder.id, link);
    await after();
  };

  return (
    <div className="bg-white border border-[var(--border)] rounded-md overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-4">
        <div className="min-w-0">
          <div className="font-semibold text-[var(--navy)] flex flex-wrap items-center gap-2" style={{ fontFamily: "var(--font-serif)" }}>
            {folder.name} <ApprovalBadge approval={folder.approval} note={folder.review_note} />
          </div>
          <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
            {n} documento{n === 1 ? "" : "s"}
            {folder.description ? ` · ${folder.description}` : ""}
            {folder.approval !== "aprobado" && folder.proposed_by_name ? ` · propuesta por ${folder.proposed_by_name}` : ""}
          </div>
        </div>
        <div className="flex gap-2 shrink-0">
          <button
            onClick={onToggle}
            className="px-4 py-2 text-sm border border-[var(--navy)] text-[var(--navy)] rounded-md font-medium hover:bg-[var(--celeste-soft)]"
          >
            {open ? "Cerrar" : "Abrir"}
          </button>
          {admin && (
            <button
              onClick={async () => {
                if (confirm(`¿Eliminar la carpeta "${folder.name}"? También se eliminan sus relaciones.`)) {
                  await actions.deleteFolder(folder.id);
                  await after();
                }
              }}
              className="px-4 py-2 text-sm text-red-600 rounded-md hover:underline"
            >
              Eliminar carpeta
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="px-3 sm:px-5 pb-5 pt-2 border-t border-[var(--border)] bg-[var(--surface)] space-y-4">
          {canAdd && (
            <>
              <div
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
                  if (!e.dataTransfer.files.length && /^https?:\/\//.test(text)) {
                    void addLink(text.trim());
                    return;
                  }
                  void addFiles(Array.from(e.dataTransfer.files));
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
                    void addFiles(Array.from(e.target.files ?? []));
                    e.target.value = "";
                  }}
                />
                <p className="text-sm text-[var(--navy)] font-medium">
                  {direct ? "Arrastre documentos, archivos, o pegue un enlace web aquí" : "Arrastre documentos para proponerlos, o pegue un enlace web aquí"}
                </p>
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
                      void addLink(url.trim());
                      setUrl("");
                    }
                  }}
                  className="bg-[var(--navy)] text-white px-4 py-2 rounded-md text-sm font-semibold"
                >
                  {direct ? "Agregar enlace" : "Proponer enlace"}
                </button>
              </div>
            </>
          )}

          {n > 0 && (
            <ul className="bg-white border border-[var(--border)] rounded-md divide-y divide-[var(--border)]">
              {folder.documents.map((it) => (
                <li key={it.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 sm:px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="text-[var(--navy)] font-medium break-all sm:truncate" title={it.url ?? it.name}>
                      {it.name}
                    </div>
                    <div className={`text-xs mt-0.5 flex flex-wrap items-center gap-2 ${it.status === "error" ? "text-destructive" : "text-[var(--muted-foreground)]"}`}>
                      {it.status === "procesando" && <LoadingIndicator kind="document" />}
                      {it.source_type === "enlace" ? "Enlace" : "Archivo"} · {STATUS[it.status]}
                      {it.status === "listo" && ` · ${it.n_chunks} fragmento(s)`}
                      {it.error ? `: ${it.error}` : ""}
                      <ApprovalBadge approval={it.approval} note={it.review_note} />
                      {admin && it.approval !== "aprobado" && it.proposed_by_name ? <span>· propuesto por {it.proposed_by_name}</span> : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3 sm:ml-3 shrink-0">
                    <DocumentLinks doc={it} />
                  {admin && (
                    <>
                      {it.status !== "procesando" && (
                        <button
                          onClick={async () => {
                            await actions.reprocessDoc(it.id);
                            await after();
                          }}
                          className="text-xs text-[var(--navy)] hover:underline"
                        >
                          Reprocesar
                        </button>
                      )}
                      <button
                        onClick={async () => {
                          if (!confirm(`¿Eliminar "${it.name}" de la base de conocimiento?`)) return;
                          await actions.removeFolderItem(it.id);
                          await after();
                        }}
                        className="text-xs text-red-600 hover:underline"
                      >
                        Eliminar
                      </button>
                    </>
                  )}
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

function RelationsSection({
  folders,
  relations,
  admin,
  direct,
  after,
}: {
  folders: ApiFolder[];
  relations: ApiRelation[];
  admin: boolean;
  direct: boolean;
  after: () => Promise<void>;
}) {
  const [src, setSrc] = useState("");
  const [dst, setDst] = useState("");
  const [type, setType] = useState("derivacion");
  const [criterion, setCriterion] = useState("");
  const usable = folders.filter((f) => f.approval !== "rechazado");

  const create = async () => {
    if (!src || !dst || src === dst) return;
    await actions.createRelation({ source_folder_id: src, target_folder_id: dst, relation_type: type, criterion });
    await after();
    setCriterion("");
  };

  return (
    <section className="mt-10 sm:mt-14">
      <h2 className="text-xl sm:text-2xl font-bold text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
        Relaciones entre normas
      </h2>
      <p className="mt-2 text-sm text-[var(--navy)]/80 leading-relaxed">
        Se aplican solo cuando en la consulta se marca "Relacionar normas". En una derivación, JurisIA primero verifica si el hecho
        encuadra en la norma de origen y, solo si la excede, consulta la norma de destino (por ejemplo: Régimen Militar → Código Penal).
      </p>

      <ul className="mt-5 bg-white border border-[var(--border)] rounded-md divide-y divide-[var(--border)]">
        {relations.length === 0 && <li className="px-4 py-3 text-sm text-[var(--muted-foreground)]">No hay relaciones configuradas.</li>}
        {relations.map((r) => (
          <li key={r.id} className={`px-4 py-3 text-sm flex flex-col sm:flex-row items-start justify-between gap-2 sm:gap-4 ${r.active ? "" : "opacity-50"}`}>
            <div className="min-w-0">
              <div className="text-[var(--navy)] font-medium flex flex-wrap items-center gap-2">
                {r.source_name} → {r.target_name} <ApprovalBadge approval={r.approval} note={r.review_note} />
              </div>
              <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
                {REL_LABEL[r.relation_type]}
                {r.approval !== "aprobado" && r.proposed_by_name ? ` · propuesta por ${r.proposed_by_name}` : ""}
              </div>
              {r.criterion && <div className="text-xs mt-1 text-[var(--foreground)]">{r.criterion}</div>}
            </div>
            {admin && (
              <div className="flex gap-3 shrink-0">
                <button
                  className="text-xs underline text-[var(--navy)]"
                  onClick={async () => {
                    await actions.toggleRelation(r.id, !r.active);
                    await after();
                  }}
                >
                  {r.active ? "Desactivar" : "Activar"}
                </button>
                <button
                  className="text-xs text-red-600 hover:underline"
                  onClick={async () => {
                    if (!confirm("¿Eliminar la relación?")) return;
                    await actions.deleteRelation(r.id);
                    await after();
                  }}
                >
                  Eliminar
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-5 bg-white border border-[var(--border)] rounded-md p-4 space-y-3">
        <p className="text-sm font-semibold text-[var(--navy)]">{direct ? "Nueva relación" : "Proponer una relación"}</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select value={src} onChange={(e) => setSrc(e.target.value)} className="px-2 py-2 border border-[var(--border)] rounded-md text-sm">
            <option value="">Norma de origen...</option>
            {usable.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <select value={type} onChange={(e) => setType(e.target.value)} className="px-2 py-2 border border-[var(--border)] rounded-md text-sm">
            <option value="derivacion">Derivación</option>
            <option value="jerarquia">Jerarquía</option>
            <option value="supletoria">Supletoria</option>
          </select>
          <select value={dst} onChange={(e) => setDst(e.target.value)} className="px-2 py-2 border border-[var(--border)] rounded-md text-sm">
            <option value="">Norma de destino...</option>
            {usable.filter((f) => f.id !== src).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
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
          {direct ? "Crear relación" : "Proponer relación"}
        </button>
      </div>
    </section>
  );
}
