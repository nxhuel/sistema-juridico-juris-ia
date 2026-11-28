import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { api, type Member } from "@/lib/api";
import { actions } from "@/lib/jurisia-store";
import { getSession } from "@/lib/session";

/** Miembros de un chat grupal: el creador invita y quita; los miembros pueden salir. */
export function MembersDialog({ caseId, isOwner, count }: { caseId: string; isOwner: boolean; count: number }) {
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const me = getSession()?.user.id;

  const load = async () => {
    try {
      setMembers(await api.members(caseId));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudieron cargar los miembros");
    }
  };

  const invite = async () => {
    if (!email.trim()) return;
    setBusy(true);
    try {
      const m = await api.addMember(caseId, email.trim());
      toast.success(`${m.name} ahora participa del chat.`);
      setEmail("");
      await load();
      void actions.loadCases();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo invitar");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (m: Member) => {
    if (!confirm(`¿Quitar a ${m.name} del chat? Dejará de ver los mensajes y documentos.`)) return;
    try {
      await api.removeMember(caseId, m.id);
      await load();
      void actions.loadCases();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo quitar");
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) void load();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">Miembros ({count})</Button>
      </DialogTrigger>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-lg p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle style={{ fontFamily: "var(--font-serif)" }}>Miembros del chat grupal</DialogTitle>
          <DialogDescription>
            Todos los miembros ven los mensajes, los documentos del caso y la auditoría del ticket.
          </DialogDescription>
        </DialogHeader>
        {isOwner && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && invite()}
              placeholder="Email de un usuario registrado"
              className="flex-1 px-3 py-2 border border-[var(--border)] rounded-md text-sm"
            />
            <Button onClick={invite} disabled={busy || !email.trim()}>
              Invitar
            </Button>
          </div>
        )}
        <ul className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-md max-h-72 overflow-y-auto">
          {!members && <li className="px-3 py-3 text-sm text-[var(--muted-foreground)]">Cargando...</li>}
          {members?.map((m) => (
            <li key={m.id} className="px-3 py-2.5 flex items-center justify-between gap-3 text-sm">
              <div className="min-w-0">
                <div className="font-medium text-[var(--navy)] truncate">
                  {m.name} {m.id === me && <span className="text-[var(--muted-foreground)] font-normal">(usted)</span>}
                </div>
                <div className="text-xs text-[var(--muted-foreground)] truncate">
                  {m.email} · {m.role === "owner" ? "Creador" : "Miembro"}
                </div>
              </div>
              {isOwner && m.role === "member" && (
                <button onClick={() => remove(m)} className="text-xs text-red-600 hover:underline shrink-0">
                  Quitar
                </button>
              )}
              {!isOwner && m.id === me && (
                <button
                  onClick={() => {
                    if (confirm("¿Salir de este chat grupal?")) {
                      setOpen(false);
                      void actions.leaveCase(caseId, m.id);
                    }
                  }}
                  className="text-xs text-red-600 hover:underline shrink-0"
                >
                  Salir del chat
                </button>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
