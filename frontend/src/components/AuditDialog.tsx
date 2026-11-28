import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { api, type CaseAudit } from "@/lib/api";

const ACTION_LABEL: Record<string, string> = {
  crear: "Creación",
  modificar: "Modificación",
  eliminar: "Eliminación",
  cargar_documento: "Carga de documento",
  cargar_enlace: "Carga de enlace",
  procesado: "Documento procesado",
  error_procesamiento: "Error al procesar documento",
  marcar: "Documento marcado",
  desmarcar: "Documento desmarcado",
  seleccionar_todos: "Selección de todos los documentos",
  limpiar_seleccion: "Limpieza de selección",
  consulta: "Consulta",
  respuesta: "Respuesta de IA",
  respuesta_fallida: "Respuesta fallida",
  invitar_miembro: "Miembro invitado",
  quitar_miembro: "Miembro quitado",
  salir_del_caso: "Miembro salió",
  reprocesar: "Reprocesar documento",
};

function summary(action: string, p: Record<string, unknown>): string {
  if (action === "consulta") return String(p.texto ?? "");
  if (action === "respuesta" || action === "respuesta_fallida") {
    const fuentes = Array.isArray(p.fuentes) ? p.fuentes.length : 0;
    return `Modelo ${p.modelo ?? "—"} · ${fuentes} fuente(s)${p.error ? " · error" : ""}`;
  }
  if (p.nombre) return String(p.nombre) + (p.sha256 ? ` · sha256 ${String(p.sha256).slice(0, 12)}…` : "");
  return "";
}

/** Muestra la linea de tiempo inmutable del ticket y permite descargarlo. */
export function AuditDialog({ caseId, ticket }: { caseId: string; ticket: string }) {
  const [data, setData] = useState<CaseAudit | null>(null);
  const [integrity, setIntegrity] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const [audit, verify] = await Promise.all([api.audit(caseId), api.verifyAudit()]);
      setData(audit);
      setIntegrity(verify.integra);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar la auditoría");
    }
  };

  return (
    <Dialog onOpenChange={(open) => open && void load()}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">Auditoría</Button>
      </DialogTrigger>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-3xl max-h-[90dvh] flex flex-col p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-base sm:text-lg pr-6" style={{ fontFamily: "var(--font-serif)" }}>Ticket {ticket} — registro de auditoría</DialogTitle>
          <DialogDescription>
            Registro de solo inserción encadenado por hash SHA-256. Cada acción, consulta, respuesta y llamada a la IA queda documentada.
          </DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {integrity !== null && (
          <p className={`text-xs font-semibold ${integrity ? "text-[var(--navy)]" : "text-destructive"}`}>
            {integrity ? "Cadena de auditoría íntegra: ningún evento fue alterado." : "ATENCIÓN: se detectaron eventos alterados en la cadena."}
          </p>
        )}
        <div className="flex-1 overflow-y-auto border border-[var(--border)] rounded-md">
          {!data ? (
            <p className="p-4 text-sm text-[var(--muted-foreground)]">Cargando...</p>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-[var(--surface)] sticky top-0">
                <tr className="text-left text-[var(--navy)]">
                  <th className="hidden sm:table-cell px-3 py-2">#</th>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Usuario</th>
                  <th className="px-3 py-2">Acción</th>
                  <th className="px-3 py-2">Detalle</th>
                  <th className="hidden sm:table-cell px-3 py-2">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {data.eventos.map((e) => (
                  <tr key={e.id} className="align-top">
                    <td className="hidden sm:table-cell px-3 py-2 text-[var(--muted-foreground)]">{e.id}</td>
                    <td className="px-2 sm:px-3 py-2 sm:whitespace-nowrap">{new Date(e.created_at).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}</td>
                    <td className="px-3 py-2">{e.actor}</td>
                    <td className="px-2 sm:px-3 py-2">{ACTION_LABEL[e.action] ?? e.action}</td>
                    <td className="px-2 sm:px-3 py-2 max-w-[260px] break-words">{summary(e.action, e.payload)}</td>
                    <td className="hidden sm:table-cell px-3 py-2 font-mono text-[10px] text-[var(--muted-foreground)]" title={e.hash}>
                      {e.hash.slice(0, 10)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {data && (
          <p className="text-[11px] text-[var(--muted-foreground)]">
            Llamadas a modelos: {data.llamadas_ia.length} ({data.llamadas_ia.filter((c) => c.status === "ok").length} exitosas)
          </p>
        )}
        <div className="flex justify-stretch sm:justify-end">
          <button
            onClick={() =>
              api.downloadTicket(caseId, `ticket-${ticket}.json`).catch((e) => setError(e instanceof Error ? e.message : "No se pudo descargar"))
            }
            className="w-full sm:w-auto justify-center inline-flex items-center rounded-md bg-[var(--navy)] px-4 py-2 text-sm font-semibold text-white"
          >
            Descargar ticket (JSON)
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
