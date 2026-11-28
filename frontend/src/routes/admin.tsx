import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { JurisLayout } from "@/components/JurisLayout";
import { KnowledgeBase } from "@/components/KnowledgeBase";
import { Button } from "@/components/ui/button";
import { api, type AdminUser, type Pending } from "@/lib/api";
import { actions } from "@/lib/jurisia-store";
import { useSession } from "@/lib/session";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ title: "Administrar sistema — JurisIA" }] }),
  component: AdminPage,
});

type Tab = "solicitudes" | "base" | "usuarios";

function AdminPage() {
  const session = useSession();
  const [tab, setTab] = useState<Tab>("solicitudes");
  const [pendingCount, setPendingCount] = useState<number | null>(null);

  if (session && session.user.role !== "admin") {
    return (
      <JurisLayout>
        <div className="flex-1 flex items-center justify-center p-6 text-center">
          <div>
            <p className="text-lg text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
              Esta sección es solo para administradores.
            </p>
            <Link to="/chat" className="text-sm underline text-[var(--navy)]">
              Volver al chat
            </Link>
          </div>
        </div>
      </JurisLayout>
    );
  }

  return (
    <JurisLayout scroll>
      <div className="flex-1 bg-[var(--surface)]">
        <div className="max-w-[1000px] mx-auto px-4 sm:px-6 py-8 sm:py-10">
          <h1 className="text-3xl font-black text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
            Administrar sistema
          </h1>
          <div className="mt-6 flex gap-1 border-b border-[var(--border)] overflow-x-auto">
            {(
              [
                ["solicitudes", `Solicitudes${pendingCount ? ` (${pendingCount})` : ""}`],
                ["base", "Base de conocimiento"],
                ["usuarios", "Usuarios"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-[3px] -mb-px ${
                  tab === key ? "border-[var(--gold)] text-[var(--navy)]" : "border-transparent text-[var(--navy)]/60"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-6">
            {tab === "solicitudes" && <PendingPanel onCount={setPendingCount} />}
            {tab === "base" && <KnowledgeBase mode="admin" isAdmin />}
            {tab === "usuarios" && <UsersPanel me={session?.user.id ?? ""} />}
          </div>
        </div>
      </div>
    </JurisLayout>
  );
}

function PendingPanel({ onCount }: { onCount: (n: number) => void }) {
  const [data, setData] = useState<Pending | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const d = await api.pending();
      setData(d);
      onCount(d.folders.length + d.documents.length + d.relations.length);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudieron cargar las solicitudes");
    }
  }, [onCount]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (entity: "folder" | "document" | "relation", id: string, decision: "aprobar" | "rechazar") => {
    if (decision === "rechazar" && entity === "folder" && !confirm("Al rechazar la carpeta se rechazan también los documentos propuestos en ella. ¿Continuar?"))
      return;
    try {
      await api.review(entity, id, decision, notes[id] ?? "");
      toast.success(decision === "aprobar" ? "Aprobado: ya se usa en las consultas." : "Rechazado.");
      await load();
      void actions.loadFolders();
      void actions.loadRelations();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar la decisión");
    }
  };

  if (!data) return <p className="text-sm text-[var(--muted-foreground)]">Cargando solicitudes...</p>;
  const empty = !data.folders.length && !data.documents.length && !data.relations.length;
  if (empty) return <p className="text-sm text-[var(--muted-foreground)]">No hay solicitudes pendientes.</p>;

  const Actions = ({ entity, id }: { entity: "folder" | "document" | "relation"; id: string }) => (
    <div className="flex flex-col sm:flex-row gap-2 sm:items-center mt-3">
      <input
        value={notes[id] ?? ""}
        onChange={(e) => setNotes({ ...notes, [id]: e.target.value })}
        placeholder="Nota para quien lo propuso (opcional)"
        className="flex-1 px-3 py-1.5 border border-[var(--border)] rounded-md text-xs"
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={() => decide(entity, id, "aprobar")}>Aprobar</Button>
        <Button size="sm" variant="outline" className="text-red-600" onClick={() => decide(entity, id, "rechazar")}>
          Rechazar
        </Button>
      </div>
    </div>
  );

  const Card = ({ children }: { children: React.ReactNode }) => (
    <li className="bg-white border border-[var(--border)] rounded-md p-4 text-sm">{children}</li>
  );
  const By = ({ name, email, at }: { name: string; email: string; at: string }) => (
    <div className="text-xs text-[var(--muted-foreground)] mt-1">
      Propuesto por {name} ({email}) el {new Date(at).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}
    </div>
  );

  return (
    <div className="space-y-8">
      {data.folders.length > 0 && (
        <section>
          <h2 className="text-lg font-bold text-[var(--navy)] mb-3" style={{ fontFamily: "var(--font-serif)" }}>Carpetas</h2>
          <ul className="space-y-3">
            {data.folders.map((f) => (
              <Card key={f.id}>
                <div className="font-semibold text-[var(--navy)]">{f.name}</div>
                {f.description && <div className="text-xs mt-0.5">{f.description}</div>}
                <By name={f.proposed_by_name} email={f.proposed_by_email} at={f.created_at} />
                <Actions entity="folder" id={f.id} />
              </Card>
            ))}
          </ul>
        </section>
      )}
      {data.documents.length > 0 && (
        <section>
          <h2 className="text-lg font-bold text-[var(--navy)] mb-3" style={{ fontFamily: "var(--font-serif)" }}>Documentos y enlaces</h2>
          <ul className="space-y-3">
            {data.documents.map((d) => (
              <Card key={d.id}>
                <div className="font-semibold text-[var(--navy)] break-all">
                  {d.source_type === "enlace" && d.url ? (
                    <a href={d.url} target="_blank" rel="noreferrer" className="underline">{d.name}</a>
                  ) : (
                    d.name
                  )}
                </div>
                <div className="text-xs mt-0.5">
                  Carpeta: {d.folder_name}
                  {d.folder_approval === "pendiente" ? " (carpeta también pendiente)" : ""} · {d.source_type === "enlace" ? "Enlace" : "Archivo"} ·{" "}
                  {d.status === "listo" ? `${d.n_chunks} fragmento(s)` : d.status === "error" ? `Error: ${d.error}` : "Procesando..."}
                </div>
                <By name={d.proposed_by_name} email={d.proposed_by_email} at={d.created_at} />
                <Actions entity="document" id={d.id} />
              </Card>
            ))}
          </ul>
        </section>
      )}
      {data.relations.length > 0 && (
        <section>
          <h2 className="text-lg font-bold text-[var(--navy)] mb-3" style={{ fontFamily: "var(--font-serif)" }}>Relaciones entre normas</h2>
          <ul className="space-y-3">
            {data.relations.map((r) => (
              <Card key={r.id}>
                <div className="font-semibold text-[var(--navy)]">
                  {r.source_name} → {r.target_name} <span className="font-normal text-xs">({r.relation_type})</span>
                </div>
                {r.criterion && <div className="text-xs mt-1">{r.criterion}</div>}
                <div className="text-xs text-[var(--muted-foreground)] mt-1">Propuesta por {r.proposed_by_name}</div>
                <Actions entity="relation" id={r.id} />
              </Card>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function UsersPanel({ me }: { me: string }) {
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<AdminUser[] | null>(null);

  const load = useCallback(async (query: string) => {
    try {
      setUsers(await api.users(query));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudieron cargar los usuarios");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(q), 250);
    return () => clearTimeout(t);
  }, [q, load]);

  const update = async (u: AdminUser, data: { role?: "user" | "admin"; disabled?: boolean }) => {
    const what = data.role ? (data.role === "admin" ? "convertir en administrador a" : "quitar el rol de administrador a") : data.disabled ? "deshabilitar a" : "habilitar a";
    if (!confirm(`¿Seguro que quiere ${what} ${u.name}? Se cerrarán sus sesiones abiertas.`)) return;
    try {
      await api.updateUser(u.id, data);
      await load(q);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo actualizar");
    }
  };

  return (
    <div>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Buscar por nombre o email"
        className="w-full sm:w-80 px-3 py-2 border border-[var(--border)] rounded-md text-sm bg-white"
      />
      <ul className="mt-4 bg-white border border-[var(--border)] rounded-md divide-y divide-[var(--border)]">
        {!users && <li className="px-4 py-3 text-sm text-[var(--muted-foreground)]">Cargando...</li>}
        {users?.length === 0 && <li className="px-4 py-3 text-sm text-[var(--muted-foreground)]">Sin resultados.</li>}
        {users?.map((u) => (
          <li key={u.id} className={`px-4 py-3 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${u.disabled ? "opacity-60" : ""}`}>
            <div className="min-w-0">
              <div className="font-medium text-[var(--navy)] truncate">
                {u.name} {u.id === me && <span className="text-xs font-normal text-[var(--muted-foreground)]">(usted)</span>}
              </div>
              <div className="text-xs text-[var(--muted-foreground)] truncate">
                {u.email} · {u.role === "admin" ? "Administrador" : "Usuario"}
                {u.disabled ? " · Deshabilitado" : ""} · {u.google ? "Google" : ""}
                {u.google && u.has_password ? " + " : ""}
                {u.has_password ? "contraseña" : ""} · último ingreso{" "}
                {u.last_login_at ? new Date(u.last_login_at).toLocaleDateString("es-AR") : "nunca"}
              </div>
            </div>
            {u.id !== me && (
              <div className="flex gap-3 shrink-0 text-xs">
                <button className="underline text-[var(--navy)]" onClick={() => update(u, { role: u.role === "admin" ? "user" : "admin" })}>
                  {u.role === "admin" ? "Quitar admin" : "Hacer admin"}
                </button>
                <button className={u.disabled ? "underline text-[var(--navy)]" : "text-red-600 hover:underline"} onClick={() => update(u, { disabled: !u.disabled })}>
                  {u.disabled ? "Habilitar" : "Deshabilitar"}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
