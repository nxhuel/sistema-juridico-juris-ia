// Sesion del usuario: tokens en localStorage y estado reactivo.
// El access token (JWT) dura poco; el refresh token rota en cada renovacion.
import { useSyncExternalStore } from "react";

export type Role = "guest" | "user" | "admin";
export type SessionUser = {
  id: string;
  email: string | null;
  name: string;
  role: Role;
  has_password: boolean;
  google: boolean;
};
export type Session = { access_token: string; refresh_token: string; user: SessionUser };

const KEY = "jurisia-session-v1";
let current: Session | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = localStorage.getItem(KEY);
    current = raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    current = null;
  }
}

export function getSession(): Session | null {
  load();
  return current;
}

export function setSession(s: Session | null) {
  load();
  const previousUser = current?.user.id;
  current = s;
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* sin almacenamiento */
  }
  listeners.forEach((l) => l());
  if (previousUser !== s?.user.id) userChangeHandlers.forEach((h) => h());
}

/** Se ejecuta cuando cambia el usuario (login, logout, otro usuario): limpia datos en memoria. */
const userChangeHandlers = new Set<() => void>();
export function onUserChange(handler: () => void) {
  userChangeHandlers.add(handler);
}

export function useSession(): Session | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    getSession,
    () => null,
  );
}

// Otra pestaña cerro sesion o cambio de usuario
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    loaded = false;
    const before = current?.user.id;
    load();
    listeners.forEach((l) => l());
    if (before !== current?.user.id) userChangeHandlers.forEach((h) => h());
  });
}

export const ROLE_LABEL: Record<Role, string> = { guest: "Invitado", user: "Usuario", admin: "Administrador" };
