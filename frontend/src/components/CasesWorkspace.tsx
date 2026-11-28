import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { AuditDialog } from "@/components/AuditDialog";
import { ChatControls } from "@/components/ChatControls";
import { MembersDialog } from "@/components/MembersDialog";
import { DocumentLinks } from "@/components/KnowledgeBase";
import { actions, effectiveFolderIds, prefsFor, useJurisia, type CaseKind } from "@/lib/jurisia-store";
import type { ApiDocument, ApiMessage } from "@/lib/api";

const ticketLabel = (n: number) => `JUR-${String(n).padStart(6, "0")}`;
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("es-AR");
const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" });

const STATUS_LABEL: Record<ApiDocument["status"], string> = {
  procesando: "Procesando documento...",
  listo: "Listo",
  error: "Error",
};

/** Espacio de trabajo de casos: lo usan el chat individual y el chat grupal. */
export function CasesWorkspace({ kind }: { kind: CaseKind }) {
  const all = useJurisia();
  const { activeCaseId, casesLoaded, backendDown } = all;
  const cases = all.cases.filter((c) => c.kind === kind);
  useEffect(() => {
    void actions.enterView(kind);
  }, [kind]);
  const active = cases.find((c) => c.id === activeCaseId) ?? null;
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  // En celular/tablet (< lg) se muestra un panel por vez
  const [pane, setPane] = useState<"casos" | "docs" | "chat">("casos");
  const docCount = active ? active.doc_count : 0;

  const submitNew = () => {
    if (!newName.trim()) return;
    void actions.createCase(newName.trim(), kind);
    setNewName("");
    setCreating(false);
    setPane("chat");
  };

  return (
    <>
      {/* Pestañas para celular y tablet */}
      <div className="lg:hidden flex border-b border-[var(--border)] bg-white text-sm">
        {([
          ["casos", kind === "grupal" ? "Grupos" : "Expedientes"],
          ["docs", `Documentos${active ? ` (${docCount})` : ""}`],
          ["chat", "Consulta"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setPane(key)}
            disabled={key !== "casos" && !active}
            className={`flex-1 py-2.5 font-medium text-[var(--navy)] border-b-[3px] disabled:opacity-40 ${
              pane === key ? "border-[var(--gold)]" : "border-transparent"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-1 min-h-0">
        {/* PANEL IZQUIERDO — Casos arriba, Documentos del caso abajo */}
        <aside
          className={`${pane === "chat" ? "hidden" : "flex"} lg:flex w-full lg:w-[36%] lg:min-w-[340px] lg:max-w-[480px] lg:border-r border-[var(--border)] bg-[var(--surface)] flex-col min-h-0`}
        >
          <div className={`${pane === "casos" ? "flex" : "hidden"} lg:flex flex-col min-h-0 flex-1 lg:flex-[1_1_45%]`}>
            <div className="px-5 pt-5 pb-3 flex items-center justify-between gap-3">
              <h2 className="text-base font-bold text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
                {kind === "grupal" ? "Chats grupales" : "Mis expedientes"}
              </h2>
              {!creating && (
                <button
                  onClick={() => setCreating(true)}
                  className="px-3 py-1.5 bg-[var(--celeste)] text-white rounded-md text-xs font-semibold hover:brightness-95"
                >
                  Nuevo caso
                </button>
              )}
            </div>
            {creating && (
              <div className="px-5 pb-3 space-y-2">
                <input
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nombre del expediente"
                  className="w-full px-3 py-2 border border-[var(--border)] rounded-md text-sm focus:outline-none focus:border-[var(--celeste)]"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submitNew();
                    if (e.key === "Escape") {
                      setCreating(false);
                      setNewName("");
                    }
                  }}
                />
                <div className="flex gap-2">
                  <button onClick={submitNew} className="flex-1 bg-[var(--navy)] text-white py-1.5 rounded-md text-xs font-semibold">
                    Crear
                  </button>
                  <button
                    onClick={() => {
                      setCreating(false);
                      setNewName("");
                    }}
                    className="px-3 py-1.5 border border-[var(--border)] rounded-md text-xs text-[var(--navy)]"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
            <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1">
              {!casesLoaded && <p className="text-sm text-[var(--muted-foreground)] p-3">Cargando expedientes...</p>}
              {casesLoaded && backendDown && (
                <p className="text-sm text-destructive p-3">
                  No se pudo conectar con el backend. Verifique que el contenedor esté levantado.
                </p>
              )}
              {casesLoaded && !backendDown && cases.length === 0 && (
                <p className="text-sm text-[var(--muted-foreground)] p-3">
                  {kind === "grupal"
                    ? "No participa de ningún chat grupal. Cree uno e invite a su equipo."
                    : "No hay casos creados."}
                </p>
              )}
              {cases.map((c) => {
                const isActive = c.id === activeCaseId;
                return (
                  <div
                    key={c.id}
                    className={`group px-3 py-2 rounded-md cursor-pointer border ${
                      isActive ? "bg-[var(--celeste-soft)] border-[var(--celeste)]" : "bg-white border-transparent hover:border-[var(--border)]"
                    }`}
                    onClick={() => {
                      actions.selectCase(c.id);
                      setPane("chat");
                    }}
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--navy)] leading-snug truncate" style={{ fontFamily: "var(--font-serif)" }}>
                          {c.name}
                        </div>
                        <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
                          {ticketLabel(c.ticket_number)} · {c.status === "cerrado" ? "Cerrado" : "Abierto"} · {c.doc_count} doc(s)
                          {c.kind === "grupal" ? ` · ${c.member_count} miembro(s)` : ""} · {fmtDate(c.created_at)}
                          {c.my_role === "member" ? ` · creado por ${c.created_by}` : ""}
                        </div>
                      </div>
                      {c.my_role === "owner" && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (confirm("¿Eliminar este caso? El ticket de auditoría se conserva en la base de datos."))
                            void actions.deleteCase(c.id);
                        }}
                        className="text-[11px] text-red-600 hover:underline shrink-0"
                      >
                        Eliminar
                      </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className={`${pane === "docs" ? "flex" : "hidden"} lg:flex flex-col min-h-0 flex-1 lg:flex-[1_1_55%] lg:border-t-4 border-[var(--celeste)] bg-white`}>
            {active ? (
              <CaseDocsPanel caseId={active.id} />
            ) : (
              <div className="flex-1 flex items-center justify-center p-6 text-center">
                <p className="text-xs text-[var(--muted-foreground)]">Seleccione un caso para ver sus documentos.</p>
              </div>
            )}
          </div>
        </aside>

        {/* DERECHA — Chat */}
        <section className={`${pane === "chat" ? "flex" : "hidden"} lg:flex flex-1 min-h-0 min-w-0`}>
          {!active ? (
            <div className="flex-1 flex items-center justify-center p-6 sm:p-12">
              <p className="max-w-md text-center text-[var(--navy)]/70 text-lg" style={{ fontFamily: "var(--font-serif)" }}>
                {kind === "grupal"
                  ? "Cree un chat grupal en el panel izquierdo e invite a otros usuarios registrados (su equipo, socios o colegas)."
                  : "Cree un nuevo caso en el panel izquierdo para comenzar a trabajar con JurisIA."}
              </p>
            </div>
          ) : (
            <ChatView key={active.id} caseId={active.id} />
          )}
        </section>
      </div>
    </>
  );
}

function CaseDocsPanel({ caseId }: { caseId: string }) {
  const { docs, cases } = useJurisia();
  const isOwner = cases.find((c) => c.id === caseId)?.my_role === "owner";
  const list = docs[caseId] ?? [];
  const fileRef = useRef<HTMLInputElement>(null);
  const selectedCount = list.filter((d) => d.selected && d.status === "listo").length;

  return (
    <>
      <div className="px-5 pt-4 pb-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
            Documentos del caso
          </h3>
          <p className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
            {selectedCount} de {list.length} marcados para la consulta
          </p>
        </div>
        <Button size="sm" onClick={() => fileRef.current?.click()} className="shrink-0">
          Cargar
        </Button>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept=".pdf,.docx,.txt,.md,.xlsx"
          aria-label="Cargar documentos del caso"
          hidden
          onChange={(e) => {
            void actions.addCaseDocs(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
      <div className="px-4 pb-3 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => actions.setAllDocsSelected(true)}
          disabled={!list.some((d) => d.status === "listo" && !d.selected)}>
          Seleccionar todos
        </Button>
        <Button size="sm" variant="ghost" onClick={() => actions.setAllDocsSelected(false)}
          disabled={!list.some((d) => d.selected)}>
          Limpiar
        </Button>
      </div>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void actions.addCaseDocs(Array.from(e.dataTransfer.files));
        }}
        className="mx-4 mb-4 flex-1 min-h-0 overflow-y-auto border border-dashed border-[var(--celeste)] rounded-md"
      >
        {list.length === 0 ? (
          <div className="h-full flex items-center justify-center p-4 text-center">
            <p className="text-xs text-[var(--muted-foreground)]">
              Sin documentos. Arrastre archivos aquí o use "Cargar".
              <br />
              <span className="text-[10px]">PDF, .docx, .txt, .md, .xlsx</span>
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {list.map((d) => (
              <li key={d.id} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-[var(--surface)]">
                <input
                  type="checkbox"
                  aria-label={`Usar ${d.name} en la consulta`}
                  checked={!!d.selected}
                  onChange={() => actions.toggleDocSelected(d.id)}
                  disabled={d.status !== "listo"}
                  className="w-4 h-4 accent-[var(--navy)] cursor-pointer disabled:cursor-not-allowed shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] text-[var(--navy)] font-medium truncate" title={d.name}>{d.name}</div>
                  <div
                    role={d.status === "procesando" ? "status" : undefined}
                    title={d.error ?? undefined}
                    className={`text-[11px] flex items-center gap-2 min-h-5 ${d.status === "error" ? "text-destructive" : "text-muted-foreground"}`}
                  >
                    {d.status === "procesando" && <LoadingIndicator kind="document" />}
                    {STATUS_LABEL[d.status]}
                    {d.status === "listo" && ` · ${d.n_chunks} fragmento(s)`}
                    {d.status === "error" && d.error && <span className="truncate">: {d.error}</span>}
                  </div>
                </div>
                <DocumentLinks doc={d} />
                {isOwner && d.status !== "procesando" && (
                  <button onClick={() => actions.reprocessDoc(d.id)} className="text-[11px] text-[var(--navy)] hover:underline shrink-0">
                    Reprocesar
                  </button>
                )}
                {isOwner && (
                  <button onClick={() => actions.removeCaseDoc(d.id)} className="text-[11px] text-red-600 hover:underline shrink-0">
                    Eliminar
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function ChatView({ caseId }: { caseId: string }) {
  const s = useJurisia();
  const c = s.cases.find((x) => x.id === caseId);
  const messages = s.messages[caseId] ?? [];
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const responding = s.respondingCaseIds.includes(caseId);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length, responding]);
  if (!c) return null;
  const closed = c.status === "cerrado";
  const selectedCount = (s.docs[caseId] ?? []).filter((d) => d.selected && d.status === "listo").length;
  const folderCount = effectiveFolderIds(s, caseId).length;
  const prefs = prefsFor(caseId);
  const canSend = !responding && !closed && !!input.trim() && (selectedCount > 0 || folderCount > 0);

  const send = () => {
    if (!canSend) return;
    void actions.sendMessage(input.trim());
    setInput("");
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      <div className="px-4 sm:px-8 py-3 sm:py-4 border-b border-[var(--border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-[var(--navy)] truncate" style={{ fontFamily: "var(--font-serif)" }}>
            {c.name}
          </h2>
          <p className="text-[11px] text-[var(--muted-foreground)] mt-0.5">
            Ticket {ticketLabel(c.ticket_number)}
            <span className="hidden sm:inline"> · creado por {c.created_by} el {fmtDateTime(c.created_at)}</span> ·{" "}
            {closed ? "Cerrado" : "Abierto"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {c.kind === "grupal" && <MembersDialog caseId={caseId} isOwner={c.my_role === "owner"} count={c.member_count} />}
          <AuditDialog caseId={caseId} ticket={ticketLabel(c.ticket_number)} />
          {c.my_role === "owner" && (
            <Button size="sm" variant="outline" onClick={() => actions.setCaseStatus(caseId, closed ? "abierto" : "cerrado")}>
              {closed ? "Reabrir caso" : "Cerrar caso"}
            </Button>
          )}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-3 sm:px-8 py-4 sm:py-6 space-y-4">
        {messages.length === 0 && (
          <p className="text-sm text-[var(--muted-foreground)] text-center py-10">
            Aún no hay consultas en este expediente. Escriba su primera pregunta abajo.
          </p>
        )}
        {messages.map((m) => <MessageBubble key={m.id} m={m} />)}
        {responding && (
          <div role="status" className="flex items-center gap-3 border-l-[3px] border-gold bg-surface px-4 py-3 text-sm text-navy">
            <LoadingIndicator kind="ai" />
            <span>
              {prefs.relate ? "JurisIA está analizando la relación entre normas y preparando la respuesta..." : "Generando respuesta..."}
            </span>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <div className="px-3 sm:px-8 py-3 sm:py-4 border-t border-[var(--border)] bg-[var(--surface)]">
        <ChatControls caseId={caseId} />
        <div className="flex gap-2 sm:gap-3 mt-3">
          <textarea
            value={input}
            rows={2}
            disabled={closed}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={closed ? "El ticket está cerrado. Reábralo para seguir consultando." : "Escriba su consulta legal aquí..."}
            className="flex-1 px-4 py-3 border border-[var(--border)] rounded-md text-sm bg-white resize-none focus:outline-none focus:border-[var(--celeste)] disabled:bg-[var(--surface)]"
          />
          <Button disabled={!canSend} onClick={send} className="h-auto sm:min-w-28 px-4 sm:px-6">
            Consultar
          </Button>
        </div>
        <p className="hidden sm:block text-xs text-[var(--muted-foreground)] mt-2">
          JurisIA responde basándose únicamente en los {selectedCount} documento(s) marcado(s) del caso y en {folderCount} carpeta(s) de
          normativa. Toda consulta queda registrada en el ticket.
        </p>
      </div>
    </div>
  );
}

function originLabel(origin: string) {
  if (origin === "caso") return "Documento del caso";
  if (origin === "normativa") return "Normativa consultada";
  const [, tipo, destino] = origin.split(":");
  const t = tipo === "derivacion" ? "Derivación" : tipo === "jerarquia" ? "Jerarquía" : "Supletoria";
  return `${t} → ${destino}`;
}

function MessageBubble({ m }: { m: ApiMessage }) {
  if (m.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[90%] sm:max-w-[75%]">
          <div className="bg-[var(--celeste-soft)] text-[var(--navy)] px-4 py-3 rounded-md text-sm leading-relaxed whitespace-pre-wrap">
            {m.content}
          </div>
          {m.created_by && (
            <div className="text-[10px] text-[var(--muted-foreground)] text-right mt-1">
              {m.created_by} · {fmtDateTime(m.created_at)}
              {m.meta.relacionar_normas ? " · con relación de normas" : ""}
            </div>
          )}
        </div>
      </div>
    );
  }
  const sources = m.meta.fuentes ?? [];
  const rel = m.meta.relacion_normativa;
  const isError = !!m.meta.error;
  return (
    <div className="flex justify-start">
      <div className={`max-w-full sm:max-w-[85%] min-w-0 break-words bg-[var(--surface)] border-l-[3px] px-4 py-3 rounded-r-md ${isError ? "border-destructive" : "border-[var(--gold)]"}`}>
        <p className="text-sm text-[var(--foreground)] leading-relaxed whitespace-pre-wrap" style={{ fontFamily: "var(--font-serif)" }}>
          {m.content}
        </p>
        {rel && rel.relaciones.length > 0 && (
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-[var(--navy)] hover:underline">
              Análisis de relación normativa
            </summary>
            <div className="mt-2 pl-4 space-y-1 text-xs text-[var(--muted-foreground)]">
              {rel.analisis && !rel.analisis.error && (
                <p>
                  Encuadra en la norma de origen: {rel.analisis.encuadra_en_origen ? "sí" : "no"} · Excede: {rel.analisis.excede ? "sí" : "no"}
                  {rel.analisis.fundamento ? ` — ${rel.analisis.fundamento}` : ""}
                </p>
              )}
              {rel.analisis?.error && <p className="text-destructive">{rel.analisis.error}</p>}
              {rel.relaciones.map((r) => (
                <p key={r.id}>
                  — {r.origen} → {r.destino} ({r.tipo}):{" "}
                  <strong>{r.aplicada === null ? "sin determinar (consultada por prudencia)" : r.aplicada ? "aplicada" : "no aplicada"}</strong>
                  {r.motivo ? `. ${r.motivo}` : ""}
                </p>
              ))}
            </div>
          </details>
        )}
        {rel?.nota && <p className="mt-2 text-xs text-[var(--muted-foreground)]">{rel.nota}</p>}
        {sources.length > 0 && (
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-[var(--navy)] hover:underline">
              Fuentes utilizadas ({sources.length})
            </summary>
            <ul className="mt-2 pl-4 space-y-2">
              {sources.map((src) => (
                <li key={src.label} className="text-xs text-[var(--muted-foreground)]">
                  <span className="font-semibold text-[var(--navy)]">[{src.label}]</span> <span className="break-all">{src.document_name}</span>
                  {src.article ? ` — ${src.article}` : ""}
                  {src.folder_name ? ` · ${src.folder_name}` : ""} · {originLabel(src.origin)}
                  <div className="mt-0.5 italic line-clamp-2">{src.excerpt}</div>
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="mt-2 text-[10px] text-[var(--muted-foreground)]">
          {m.model ? `Modelo: ${m.model} · ` : ""}
          {fmtDateTime(m.created_at)}
        </div>
      </div>
    </div>
  );
}
