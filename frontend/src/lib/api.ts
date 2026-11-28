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
};

export type ApiCase = {
  id: string;
  ticket_number: number;
  name: string;
  status: "abierto" | "cerrado";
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

const USER_KEY = "jurisia-usuario";

export function getUser(): string {
  if (typeof window === "undefined") return "";
  try {
    return localStorage.getItem(USER_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setUser(name: string) {
  try {
    localStorage.setItem(USER_KEY, name);
  } catch {
    /* sin almacenamiento */
  }
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "X-Usuario": encodeURIComponent(getUser()) };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API_BASE}/api${path}`, { method, headers, body: payload });
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try {
      const data = await res.json();
      msg = typeof data.detail === "string" ? data.detail : msg;
    } catch {
      /* respuesta no JSON */
    }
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
  listCases: () => request<ApiCase[]>("GET", "/cases"),
  createCase: (name: string) => request<ApiCase>("POST", "/cases", { name }),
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
  auditExportUrl: (id: string) => `${API_BASE}/api/cases/${id}/audit/export`,
  verifyAudit: () =>
    request<{ total_eventos: number; integra: boolean; eventos_alterados: number[] }>(
      "GET",
      "/audit/verify",
    ),

  folders: () => request<ApiFolder[]>("GET", "/kb/folders"),
  createFolder: (name: string, description = "") =>
    request<ApiFolder>("POST", "/kb/folders", { name, description }),
  deleteFolder: (id: string) => request<{ ok: true }>("DELETE", `/kb/folders/${id}`),
  uploadFolderDocuments: (id: string, list: File[]) =>
    request<ApiDocument[]>("POST", `/kb/folders/${id}/documents`, files(list)),
  addFolderLink: (id: string, url: string) =>
    request<ApiDocument>("POST", `/kb/folders/${id}/links`, { url }),

  relations: () => request<ApiRelation[]>("GET", "/relations"),
  createRelation: (data: {
    source_folder_id: string;
    target_folder_id: string;
    relation_type: string;
    criterion: string;
  }) => request<ApiRelation>("POST", "/relations", data),
  updateRelation: (id: string, data: { active?: boolean; criterion?: string }) =>
    request<ApiRelation>("PATCH", `/relations/${id}`, data),
  deleteRelation: (id: string) => request<{ ok: true }>("DELETE", `/relations/${id}`),

  models: () =>
    request<{ configured: boolean; models: ApiModel[]; any_available: boolean }>("GET", "/models"),
};
