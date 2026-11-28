# JurisIA — Frontend

SPA en React 19 + TanStack Router (rutas por archivo en `src/routes`), Tailwind 4 y componentes shadcn/ui.

- `src/lib/api.ts`: cliente HTTP del backend (`/api`).
- `src/lib/jurisia-store.ts`: estado global; todas las acciones llaman a la API.
- `src/routes/index.tsx`: Consultas (expedientes, documentos del caso, chat).
- `src/routes/base-conocimiento.tsx`: carpetas de normativa y relaciones entre normas.
- `src/components/ChatControls.tsx`: selector de modelo gratuito, normativa y "Relacionar normas".
- `src/components/AuditDialog.tsx`: auditoría del ticket.

```bash
npm install
npm run dev      # http://localhost:5173 (proxy /api -> http://localhost:8000)
npm run build    # genera dist/ (lo sirve nginx en Docker)
```
