import { getSession, setSession, type Session, type SessionUser } from "./session";

// Cliente HTTP del backend JurisIA. Todas las rutas cuelgan de /api
// (nginx en Docker o el proxy de Vite en desarrollo las envian al backend).

export type DocStatus = "procesando" | "listo" | "error";

export type ApiDocument = {
  id: string;
  name: string;
  status: DocStatus;
  selected: boolean;
  created_at: string;
  sha256: string | null;
  size_bytes: number | null;
  source_type: "archivo" | "enlace";
  url: string | null;
  error: string | null;
  n_chunks: number;
  approval?: Approval;
  review_note?: string | null;
  proposed_by_name?: string | null;
  mine?: boolean;
};

export type Approval = "pendiente" | "aprobado" | "rechazado";

export type ApiCase = {
  id: string;
  ticket_number: number;
  name: string;
  status: "abierto" | "cerrado";
  kind: "individual" | "grupal";
  my_role: "owner" | "member";
  member_count: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  doc_count: number;
  message_count: number;
};

export type Source = {
  label: string;
  chunk_id: number;
  document_id: string;
  document_name: string;
  folder_name: string | null;
  article: string | null;
  origin: string;
  score: number | null;
  excerpt: string;
};

export type RelationInfo = {
  analisis: null | {
    encuadra_en_origen?: boolean | null;
    excede?: boolean | null;
    fundamento?: string | null;
    modelo?: string;
    error?: string;
  };
  relaciones: {
    id: string;
    tipo: string;
    origen: string;
    destino: string;
    criterio: string;
    aplicada: boolean | null;
    motivo: string | null;
  }[];
  nota?: string;
};

export type ApiMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model: string | null;
  created_by: string;
  created_at: string;
  meta: {
    fuentes?: Source[];
    relacion_normativa?: RelationInfo | null;
    error?: { mensaje: string; reintentar_desde: string | null };
    normativa?: { id: string; nombre: string }[];
    documentos_caso?: { id: string; nombre: string }[];
    relacionar_normas?: boolean;
    modelo_solicitado?: string;
    intentos?: { modelo: string; estado: string; http?: number; detalle?: string }[];
  };
};

export type ApiFolder = {
  id: string;
  name: string;
  description: string;
  created_at: string;
  approval: Approval;
  review_note: string | null;
  proposed_by_name: string | null;
  mine: boolean;
  documents: ApiDocument[];
};

export type ApiRelation = {
  id: string;
  source_folder_id: string;
  target_folder_id: string;
  source_name: string;
  target_name: string;
  relation_type: "derivacion" | "jerarquia" | "supletoria";
  criterion: string;
  active: boolean;
  approval: Approval;
  review_note: string | null;
  proposed_by_name: string | null;
  mine: boolean;
};

export type Member = { id: string; name: string; email: string; role: "owner" | "member" };

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  disabled: boolean;
  created_at: string;
  last_login_at: string | null;
  has_password: boolean;
  google: boolean;
};

export type Pending = {
  folders: { id: string; name: string; description: string; created_at: string; proposed_by_name: string; proposed_by_email: string }[];
  documents: (ApiDocument & { folder_name: string; folder_approval: Approval; proposed_by_name: string; proposed_by_email: string })[];
  relations: (ApiRelation & { created_at: string })[];
};

export type ApiModel = {
  id: string;
  name: string;
  context_length: number | null;
  available: boolean;
  seconds_left: number;
  cooldown_until: string | null;
  last_error: string | null;
};

export type AuditEvent = {
  id: number;
  entity: string;
  entity_id: string | null;
  action: string;
  actor: string;
  payload: Record<string, unknown>;
  created_at: string;
  prev_hash: string | null;
  hash: string;
};

export type CaseAudit = {
  caso: ApiCase;
  eventos: AuditEvent[];
  llamadas_ia: {
    id: number;
    purpose: string;
    model: string;
    status: string;
    http_status: number | null;
    latency_ms: number | null;
    error: string | null;
    created_at: string;
  }[];
};

// En Docker/desarrollo queda vacio (mismo origen, /api). En Vercel: VITE_API_URL=https://tu-backend
export const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let refreshing: Promise<boolean> | null = null;

/** Renueva el access token con el refresh token (una sola renovacion a la vez). */
export function refreshSession(): Promise<boolean> {
  const s = getSession();
  if (!s) return Promise.resolve(false);
  if (!refreshing) {
    refreshing = fetch(`${API_BASE}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: s.refresh_token }),
    })
      .then(async (r) => {
        if (!r.ok) {
          setSession(null);
          return false;
        }
        setSession((await r.json()) as Session);
        return true;
      })
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

async function rawRequest(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {};
  const s = getSession();
  if (s) headers["Authorization"] = `Bearer ${s.access_token}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  return fetch(`${API_BASE}/api${path}`, { method, headers, body: payload });
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res = await rawRequest(method, path, body);
  if (res.status === 401 && getSession() && !path.startsWith("/auth/")) {
    // access token vencido: se renueva y se reintenta una vez
    if (await refreshSession()) res = await rawRequest(method, path, body);
  }
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try {
      const data = await res.json();
      msg = typeof data.detail === "string" ? data.detail : msg;
    } catch {
      /* respuesta no JSON */
    }
    if (res.status === 401 && !path.startsWith("/auth/")) setSession(null);
    throw new ApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

function files(list: File[]) {
  const fd = new FormData();
  list.forEach((f) => fd.append("files", f, f.name));
  return fd;
}

export const api = {
  // ---- autenticacion ----
  authConfig: () => request<{ google: boolean; email_reset: boolean }>("GET", "/auth/config"),
  register: (name: string, email: string, password: string) =>
    request<Session>("POST", "/auth/register", { name, email, password }),
  login: (email: string, password: string) => request<Session>("POST", "/auth/login", { email, password }),
  guest: () => request<Session>("POST", "/auth/guest"),
  logout: (refresh_token: string) => request<{ ok: true }>("POST", "/auth/logout", { refresh_token }),
  logoutAll: () => request<{ ok: true }>("POST", "/auth/logout-all"),
  me: () => request<SessionUser>("GET", "/auth/me"),
  forgot: (email: string) => request<{ ok: true; detail: string }>("POST", "/auth/forgot", { email }),
  reset: (token: string, password: string) => request<Session>("POST", "/auth/reset", { token, password }),
  googleExchange: (code: string) => request<Session>("POST", "/auth/google/exchange", { code }),
  googleStartUrl: () => `${API_BASE}/api/auth/google/start`,

  listCases: () => request<ApiCase[]>("GET", "/cases"),
  createCase: (name: string, kind: "individual" | "grupal") => request<ApiCase>("POST", "/cases", { name, kind }),
  members: (id: string) => request<Member[]>("GET", `/cases/${id}/members`),
  addMember: (id: string, email: string) => request<Member>("POST", `/cases/${id}/members`, { email }),
  removeMember: (id: string, userId: string) => request<{ ok: true }>("DELETE", `/cases/${id}/members/${userId}`),
  updateCase: (id: string, data: { name?: string; status?: "abierto" | "cerrado" }) =>
    request<ApiCase>("PATCH", `/cases/${id}`, data),
  deleteCase: (id: string) => request<{ ok: true }>("DELETE", `/cases/${id}`),

  caseDocuments: (id: string) => request<ApiDocument[]>("GET", `/cases/${id}/documents`),
  uploadCaseDocuments: (id: string, list: File[]) =>
    request<ApiDocument[]>("POST", `/cases/${id}/documents`, files(list)),
  selectAll: (id: string, selected: boolean) =>
    request<{ ok: true }>("POST", `/cases/${id}/documents/select`, { selected }),
  setDocSelected: (docId: string, selected: boolean) =>
    request<ApiDocument>("PATCH", `/documents/${docId}`, { selected }),
  deleteDocument: (docId: string) => request<{ ok: true }>("DELETE", `/documents/${docId}`),
  reprocessDocument: (docId: string) => request<{ ok: true }>("POST", `/documents/${docId}/reprocess`),

  messages: (id: string) => request<ApiMessage[]>("GET", `/cases/${id}/messages`),
  ask: (
    id: string,
    data: { content: string; model: string; folder_ids: string[]; relate_laws: boolean },
  ) =>
    request<{ user_message: ApiMessage; assistant_message: ApiMessage }>(
      "POST",
      `/cases/${id}/messages`,
      data,
    ),

  audit: (id: string) => request<CaseAudit>("GET", `/cases/${id}/audit`),
  /**
   * Abre (o descarga) el archivo original de un documento. Se pide con el token y se
   * muestra como blob; solo PDF y texto se abren en pestaña, el resto se descarga.
   */
  async openDocument(id: string, name: string, download = false) {
    const win = download ? null : window.open("", "_blank");
    if (win) win.opener = null;
    try {
      const path = `/documents/${id}/file${download ? "?download=true" : ""}`;
      let res = await rawRequest("GET", path);
      if (res.status === 401 && (await refreshSession())) res = await rawRequest("GET", path);
      if (!res.ok) {
        let msg = "No se pudo abrir el documento";
        try {
          msg = (await res.json()).detail ?? msg;
        } catch {
          /* sin detalle */
        }
        throw new ApiError(res.status, msg);
      }
      const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
      const viewable = type === "application/pdf" ? type : type === "text/plain" ? "text/plain;charset=utf-8" : null;
      const blob = new Blob([await res.arrayBuffer()], { type: viewable ?? "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      if (win && viewable) {
        win.location.href = url;
      } else {
        win?.close();
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      win?.close();
      throw e;
    }
  },

  /** Descarga el ticket con el token (un enlace directo no llevaria la autorizacion). */
  async downloadTicket(id: string, filename: string) {
    let res = await rawRequest("GET", `/cases/${id}/audit/export`);
    if (res.status === 401 && (await refreshSession())) res = await rawRequest("GET", `/cases/${id}/audit/export`);
    if (!res.ok) throw new ApiError(res.status, "No se pudo descargar el ticket");
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  },
  verifyAudit: () =>
    request<{ total_eventos: number; integra: boolean; eventos_alterados: number[] }>(
      "GET",
      "/audit/verify",
    ),

  folders: (all = false) => request<ApiFolder[]>("GET", `/kb/folders${all ? "?all=true" : ""}`),
  createFolder: (name: string, description = "") =>
    request<{ id: string; approval: Approval }>("POST", "/kb/folders", { name, description }),
  deleteFolder: (id: string) => request<{ ok: true }>("DELETE", `/kb/folders/${id}`),
  uploadFolderDocuments: (id: string, list: File[]) =>
    request<{ ok: true; approval: Approval }>("POST", `/kb/folders/${id}/documents`, files(list)),
  addFolderLink: (id: string, url: string) =>
    request<{ ok: true; approval: Approval }>("POST", `/kb/folders/${id}/links`, { url }),

  relations: (all = false) => request<ApiRelation[]>("GET", `/relations${all ? "?all=true" : ""}`),
  createRelation: (data: {
    source_folder_id: string;
    target_folder_id: string;
    relation_type: string;
    criterion: string;
  }) => request<{ id: string; approval: Approval }>("POST", "/relations", data),
  updateRelation: (id: string, data: { active?: boolean; criterion?: string }) =>
    request<{ ok: true }>("PATCH", `/relations/${id}`, data),
  deleteRelation: (id: string) => request<{ ok: true }>("DELETE", `/relations/${id}`),

  // ---- administracion ----
  pending: () => request<Pending>("GET", "/admin/pending"),
  review: (entity: "folder" | "document" | "relation", id: string, decision: "aprobar" | "rechazar", note = "") =>
    request<{ ok: true }>("POST", "/admin/review", { entity, id, decision, note }),
  users: (q = "") => request<AdminUser[]>("GET", `/admin/users?q=${encodeURIComponent(q)}`),
  updateUser: (id: string, data: { role?: "user" | "admin"; disabled?: boolean }) =>
    request<{ ok: true }>("PATCH", `/admin/users/${id}`, data),

  models: () =>
    request<{ configured: boolean; models: ApiModel[]; any_available: boolean }>("GET", "/models"),
};
