import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { actions, effectiveFolderIds, prefsFor, usableFolders, useJurisia } from "@/lib/jurisia-store";

function waitLabel(seconds: number) {
  if (seconds <= 0) return "";
  if (seconds < 90) return `${seconds} s`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} h`;
}

/** Selector de modelo gratuito, normativa a consultar y relacion entre normas. */
export function ChatControls({ caseId }: { caseId: string }) {
  const s = useJurisia();
  const prefs = prefsFor(caseId);
  const folderIds = effectiveFolderIds(s, caseId);
  const folders = usableFolders(s);
  const anyAvailable = s.models.some((m) => m.available);
  const selectedModel = s.models.find((m) => m.id === prefs.model);
  const modelValue = selectedModel && selectedModel.available ? prefs.model : "auto";

  const toggleFolder = (id: string) => {
    const next = folderIds.includes(id) ? folderIds.filter((x) => x !== id) : [...folderIds, id];
    actions.setPrefs(caseId, { folderIds: next });
  };

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--navy)]">
      <label className="flex items-center gap-2 w-full sm:w-auto">
        <span className="font-semibold">Modelo</span>
        <select
          value={modelValue}
          onChange={(e) => actions.setPrefs(caseId, { model: e.target.value })}
          className="flex-1 min-w-0 sm:flex-none sm:max-w-[280px] px-2 py-1.5 border border-[var(--border)] rounded-md bg-white text-xs"
        >
          <option value="auto">
            Automático {anyAvailable ? "" : " — todos en espera"}
          </option>
          {s.models.map((m) => (
            <option key={m.id} value={m.id} disabled={!m.available} title={m.last_error ?? undefined}>
              {m.name}
              {!m.available ? ` — en espera ${waitLabel(m.seconds_left)}` : ""}
            </option>
          ))}
        </select>
      </label>
      {!s.modelsConfigured && (
        <span className="text-destructive">Falta OPENROUTER_API_KEY en el .env del backend</span>
      )}

      <Popover>
        <PopoverTrigger asChild>
          <button className="px-2 py-1.5 border border-[var(--border)] rounded-md bg-white hover:bg-[var(--celeste-soft)]">
            <span className="font-semibold">Normativa:</span> {folderIds.length} de {folders.length} carpeta(s)
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(340px,calc(100vw-2rem))] p-3">
          <p className="text-xs font-semibold text-[var(--navy)] mb-2">Carpetas de la Base de Conocimiento a consultar</p>
          <div className="max-h-64 overflow-y-auto space-y-1">
            {folders.map((f) => {
              const ready = f.documents.filter((d) => d.status === "listo").length;
              return (
                <label key={f.id} className="flex items-start gap-2 text-xs py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={folderIds.includes(f.id)}
                    onChange={() => toggleFolder(f.id)}
                    className="mt-0.5 accent-[var(--navy)]"
                  />
                  <span>
                    {f.name}
                    <span className="text-[var(--muted-foreground)]"> · {ready} doc(s) listos</span>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="flex gap-2 mt-3">
            <button className="text-xs underline" onClick={() => actions.setPrefs(caseId, { folderIds: folders.map((f) => f.id) })}>
              Todas
            </button>
            <button className="text-xs underline" onClick={() => actions.setPrefs(caseId, { folderIds: [] })}>
              Ninguna
            </button>
            <button className="text-xs underline" onClick={() => actions.setPrefs(caseId, { folderIds: null })}>
              Las que tienen documentos
            </button>
          </div>
        </PopoverContent>
      </Popover>

      <label className="flex items-center gap-2 cursor-pointer" title="Ej.: primero verifica el régimen militar y, si el hecho lo excede, deriva al Código Penal. Configure las relaciones en Base de Conocimiento.">
        <input
          type="checkbox"
          checked={prefs.relate}
          onChange={(e) => actions.setPrefs(caseId, { relate: e.target.checked })}
          className="accent-[var(--navy)]"
        />
        <span className="font-semibold">Relacionar normas</span>
        <span className="hidden md:inline text-[var(--muted-foreground)]">(derivación, jerarquía, supletoria)</span>
      </label>
    </div>
  );
}
