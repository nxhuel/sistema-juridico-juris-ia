import { createFileRoute, Link } from "@tanstack/react-router";
import { JurisLayout } from "@/components/JurisLayout";
import { CasesWorkspace } from "@/components/CasesWorkspace";
import { useSession } from "@/lib/session";

// Chat grupal: solo usuarios con cuenta. El creador invita a otros usuarios registrados.
export const Route = createFileRoute("/grupos")({
  head: () => ({ meta: [{ title: "Chat grupal — JurisIA" }] }),
  component: GroupsPage,
});

function GroupsPage() {
  const session = useSession();
  return (
    <JurisLayout>
      {session?.user.role === "guest" ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md text-center space-y-4">
            <h2 className="text-xl font-bold text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
              Los chats grupales requieren una cuenta
            </h2>
            <p className="text-sm text-[var(--muted-foreground)]">
              Con una cuenta puede trabajar un caso junto a su equipo, socios o colegas: todos ven las consultas, los
              documentos y la auditoría del ticket.
            </p>
            <Link
              to="/ingresar"
              search={{ modo: "registro" }}
              className="inline-flex rounded-md bg-[var(--navy)] px-5 py-2.5 text-sm font-semibold text-white"
            >
              Crear cuenta (conserva sus chats)
            </Link>
          </div>
        </div>
      ) : (
        <CasesWorkspace kind="grupal" />
      )}
    </JurisLayout>
  );
}
