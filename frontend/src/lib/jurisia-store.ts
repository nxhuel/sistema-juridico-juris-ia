// Estado global de la UI conectado al backend (sin simulaciones).
// Mantiene la misma idea del store original (useSyncExternalStore + actions),
// pero todas las acciones llaman a la API y la base de datos es la fuente de verdad.
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  api,
  type ApiCase,
  type ApiDocument,
  type ApiFolder,
  type ApiMessage,
  type ApiModel,
  type ApiRelation,
} from "./api";

export type ChatPrefs = { model: string; folderIds: string[] | null; relate: boolean };

type State = {
  cases: ApiCase[];
  casesLoaded: boolean;
  activeCaseId: string | null;
  docs: Record<string, ApiDocument[]>;
  messages: Record<string, ApiMessage[]>;
  folders: ApiFolder[];
  foldersLoaded: boolean;
  relations: ApiRelation[];
  models: ApiModel[];
  modelsConfigured: boolean;
  respondingCaseIds: string[];
  prefs: Record<string, ChatPrefs>;
  backendDown: boolean;
};

const PREFS_KEY = "jurisia-prefs-v2";
const ACTIVE_KEY = "jurisia-active-case";

const initialState: State = {
  cases: [],
  casesLoaded: false,
  activeCaseId: null,
  docs: {},
  messages: {},
  folders: [],
  foldersLoaded: false,
  relations: [],
  models: [],
  modelsConfigured: true,
  respondingCaseIds: [],
  prefs: {},
  backendDown: false,
};

let state: State = initialState;
const listeners = new Set<() => void>();

function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  listeners.forEach((l) => l());
}

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs));
    if (state.activeCaseId) localStorage.setItem(ACTIVE_KEY, state.activeCaseId);
  } catch {
    /* sin almacenamiento */
  }
}

function fail(err: unknown, fallback = "Ocurrió un error") {
  const msg = err instanceof Error ? err.message : fallback;
  if (err instanceof TypeError) set({ backendDown: true });
  toast.error(msg);
}

// ---------------------------------------------------------------------------
// Arranque y sondeo periodico
// ---------------------------------------------------------------------------
let started = false;
function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) state = { ...state, prefs: JSON.parse(raw) };
  } catch {
    /* ignorar */
  }
  void actions.loadCases();
  void actions.loadFolders();
  void actions.loadRelations();
  void actions.loadModels();

  // documentos en proceso: refrescar estado cada 2,5 s
  setInterval(() => {
    const id = state.activeCaseId;
    if (id && state.docs[id]?.some((d) => d.status === "procesando")) void actions.loadDocs(id);
    if (state.folders.some((f) => f.documents.some((d) => d.status === "procesando")))
      void actions.loadFolders();
  }, 2500);
  // disponibilidad de modelos gratuitos
  setInterval(() => void actions.loadModels(), 30000);
}

export const getJurisiaSnapshot = () => state;

export function useJurisia() {
  return useSyncExternalStore(
    (cb) => {
      start();
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    getJurisiaSnapshot,
    () => initialState,
  );
}

export function prefsFor(caseId: string): ChatPrefs {
  return state.prefs[caseId] ?? { model: "auto", folderIds: null, relate: false };
}

/** Carpetas efectivas: si el usuario no eligio, se usan las que tienen documentos listos. */
export function effectiveFolderIds(s: State, caseId: string): string[] {
  const p = s.prefs[caseId];
  const alive = new Set(s.folders.map((f) => f.id));
  if (p?.folderIds) return p.folderIds.filter((id) => alive.has(id));
  return s.folders.filter((f) => f.documents.some((d) => d.status === "listo")).map((f) => f.id);
}

// ---------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------
export const actions = {
  async loadCases() {
    try {
      const cases = await api.listCases();
      let active = state.activeCaseId;
      if (!active) {
        try {
          active = localStorage.getItem(ACTIVE_KEY);
        } catch {
          active = null;
        }
      }
      if (!cases.some((c) => c.id === active)) active = cases[0]?.id ?? null;
      set({ cases, casesLoaded: true, backendDown: false, activeCaseId: active });
      if (active) void actions.openCase(active);
    } catch (e) {
      set({ casesLoaded: true });
      fail(e, "No se pudo conectar con el backend");
    }
  },

  async openCase(id: string) {
    set({ activeCaseId: id });
    savePrefs();
    await Promise.all([actions.loadDocs(id), actions.loadMessages(id)]);
  },

  selectCase(id: string) {
    void actions.openCase(id);
  },

  async loadDocs(caseId: string) {
    try {
      const docs = await api.caseDocuments(caseId);
      set((s) => ({
        docs: { ...s.docs, [caseId]: docs },
        cases: s.cases.map((c) => (c.id === caseId ? { ...c, doc_count: docs.length } : c)),
      }));
    } catch (e) {
      fail(e);
    }
  },

  async loadMessages(caseId: string) {
    try {
      const messages = await api.messages(caseId);
      set((s) => ({ messages: { ...s.messages, [caseId]: messages } }));
    } catch (e) {
      fail(e);
    }
  },

  async createCase(name: string) {
    try {
      const c = await api.createCase(name);
      set((s) => ({ cases: [c, ...s.cases], docs: { ...s.docs, [c.id]: [] }, messages: { ...s.messages, [c.id]: [] } }));
      await actions.openCase(c.id);
    } catch (e) {
      fail(e);
    }
  },

  async deleteCase(id: string) {
    try {
      await api.deleteCase(id);
      const cases = state.cases.filter((c) => c.id !== id);
      set({ cases, activeCaseId: state.activeCaseId === id ? (cases[0]?.id ?? null) : state.activeCaseId });
      if (state.activeCaseId) void actions.openCase(state.activeCaseId);
      toast.success("Caso eliminado. Su ticket de auditoría se conserva.");
    } catch (e) {
      fail(e);
    }
  },

  async setCaseStatus(id: string, status: "abierto" | "cerrado") {
    try {
      const c = await api.updateCase(id, { status });
      set((s) => ({ cases: s.cases.map((x) => (x.id === id ? { ...x, ...c } : x)) }));
    } catch (e) {
      fail(e);
    }
  },

  async addCaseDocs(files: File[]) {
    const caseId = state.activeCaseId;
    if (!caseId || !files.length) return;
    try {
      await api.uploadCaseDocuments(caseId, files);
    } catch (e) {
      fail(e);
    }
    await actions.loadDocs(caseId);
  },

  async toggleDocSelected(docId: string) {
    const caseId = state.activeCaseId;
    if (!caseId) return;
    const doc = state.docs[caseId]?.find((d) => d.id === docId);
    if (!doc || doc.status !== "listo") return;
    set((s) => ({
      docs: { ...s.docs, [caseId]: s.docs[caseId].map((d) => (d.id === docId ? { ...d, selected: !d.selected } : d)) },
    }));
    try {
      await api.setDocSelected(docId, !doc.selected);
    } catch (e) {
      fail(e);
      void actions.loadDocs(caseId);
    }
  },

  async setAllDocsSelected(selected: boolean) {
    const caseId = state.activeCaseId;
    if (!caseId) return;
    try {
      await api.selectAll(caseId, selected);
    } catch (e) {
      fail(e);
    }
    await actions.loadDocs(caseId);
  },

  async removeCaseDoc(docId: string) {
    const caseId = state.activeCaseId;
    if (!caseId) return;
    try {
      await api.deleteDocument(docId);
    } catch (e) {
      fail(e);
    }
    await actions.loadDocs(caseId);
  },

  async reprocessDoc(docId: string) {
    try {
      await api.reprocessDocument(docId);
    } catch (e) {
      fail(e);
    }
    if (state.activeCaseId) void actions.loadDocs(state.activeCaseId);
    void actions.loadFolders();
  },

  setPrefs(caseId: string, patch: Partial<ChatPrefs>) {
    set((s) => ({ prefs: { ...s.prefs, [caseId]: { ...prefsFor(caseId), ...patch } } }));
    savePrefs();
  },

  async sendMessage(text: string) {
    const caseId = state.activeCaseId;
    const query = text.trim();
    if (!caseId || !query || state.respondingCaseIds.includes(caseId)) return;
    const prefs = prefsFor(caseId);
    // se capturan los parametros al enviar: cambiar de caso no altera la consulta
    const folderIds = effectiveFolderIds(state, caseId);
    const optimistic: ApiMessage = {
      id: `tmp-${Date.now()}`,
      role: "user",
      content: query,
      model: null,
      created_by: "",
      created_at: new Date().toISOString(),
      meta: {},
    };
    set((s) => ({
      respondingCaseIds: [...s.respondingCaseIds, caseId],
      messages: { ...s.messages, [caseId]: [...(s.messages[caseId] ?? []), optimistic] },
    }));
    try {
      const res = await api.ask(caseId, {
        content: query,
        model: prefs.model,
        folder_ids: folderIds,
        relate_laws: prefs.relate,
      });
      set((s) => ({
        messages: {
          ...s.messages,
          [caseId]: [
            ...(s.messages[caseId] ?? []).filter((m) => m.id !== optimistic.id),
            res.user_message,
            res.assistant_message,
          ],
        },
      }));
      if (res.assistant_message.meta.error) toast.error(res.assistant_message.meta.error.mensaje);
    } catch (e) {
      fail(e);
      void actions.loadMessages(caseId);
    } finally {
      set((s) => ({ respondingCaseIds: s.respondingCaseIds.filter((x) => x !== caseId) }));
      void actions.loadModels();
    }
  },

  // ---- Base de conocimiento ----
  async loadFolders() {
    try {
      const folders = await api.folders();
      set({ folders, foldersLoaded: true });
    } catch (e) {
      set({ foldersLoaded: true });
      if (!state.backendDown) fail(e);
    }
  },

  async createFolder(name: string) {
    try {
      await api.createFolder(name);
    } catch (e) {
      fail(e);
    }
    await actions.loadFolders();
  },

  async deleteFolder(id: string) {
    try {
      await api.deleteFolder(id);
    } catch (e) {
      fail(e);
    }
    await Promise.all([actions.loadFolders(), actions.loadRelations()]);
  },

  async addFolderFiles(folderId: string, files: File[]) {
    if (!files.length) return;
    try {
      await api.uploadFolderDocuments(folderId, files);
    } catch (e) {
      fail(e);
    }
    await actions.loadFolders();
  },

  async addFolderLink(folderId: string, url: string) {
    try {
      await api.addFolderLink(folderId, url);
    } catch (e) {
      fail(e);
    }
    await actions.loadFolders();
  },

  async removeFolderItem(docId: string) {
    try {
      await api.deleteDocument(docId);
    } catch (e) {
      fail(e);
    }
    await actions.loadFolders();
  },

  // ---- Relaciones entre normas ----
  async loadRelations() {
    try {
      set({ relations: await api.relations() });
    } catch {
      /* el aviso ya lo da loadCases */
    }
  },

  async createRelation(data: { source_folder_id: string; target_folder_id: string; relation_type: string; criterion: string }) {
    try {
      await api.createRelation(data);
      toast.success("Relación creada");
    } catch (e) {
      fail(e);
    }
    await actions.loadRelations();
  },

  async toggleRelation(id: string, active: boolean) {
    try {
      await api.updateRelation(id, { active });
    } catch (e) {
      fail(e);
    }
    await actions.loadRelations();
  },

  async deleteRelation(id: string) {
    try {
      await api.deleteRelation(id);
    } catch (e) {
      fail(e);
    }
    await actions.loadRelations();
  },

  // ---- Modelos ----
  async loadModels() {
    try {
      const r = await api.models();
      set({ models: r.models, modelsConfigured: r.configured });
    } catch {
      /* silencioso: se reintenta */
    }
  },
};
