import { createFileRoute } from "@tanstack/react-router";
import { JurisLayout } from "@/components/JurisLayout";
import { CasesWorkspace } from "@/components/CasesWorkspace";

// Chat individual: invitados, usuarios y administradores. Cada caso es privado de su creador.
export const Route = createFileRoute("/chat")({
  head: () => ({ meta: [{ title: "Chat individual — JurisIA" }] }),
  component: () => (
    <JurisLayout>
      <CasesWorkspace kind="individual" />
    </JurisLayout>
  ),
});
