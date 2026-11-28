import { useState, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";

/** Campo de contraseña con botón para mostrar u ocultar. */
export function PasswordInput({
  value,
  onChange,
  placeholder = "Contraseña",
  autoComplete = "current-password",
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoComplete?: string;
  id?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="w-full pl-3 pr-11 py-2.5 border border-[var(--border)] rounded-md text-sm bg-white focus:outline-none focus:border-[var(--celeste)]"
      />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? "Ocultar contraseña" : "Mostrar contraseña"}
        title={show ? "Ocultar contraseña" : "Mostrar contraseña"}
        className="absolute inset-y-0 right-0 px-3 flex items-center text-[var(--navy)]/60 hover:text-[var(--navy)]"
      >
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

/** Reglas visibles de la contraseña (las mismas que valida el backend). */
export function PasswordRules({ value }: { value: string }) {
  const rules = [
    { ok: value.length >= 8, text: "8 caracteres o más" },
    { ok: /[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(value) && /\d/.test(value), text: "letras y números" },
  ];
  return (
    <ul className="text-[11px] mt-1.5 flex gap-4">
      {rules.map((r) => (
        <li key={r.text} className={r.ok ? "text-[var(--navy)]" : "text-[var(--muted-foreground)]"}>
          {r.ok ? "✓" : "·"} {r.text}
        </li>
      ))}
    </ul>
  );
}

export const passwordOk = (v: string) => v.length >= 8 && /[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(v) && /\d/.test(v);

/** Marco visual de las pantallas de ingreso. */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="min-h-[100dvh] flex flex-col bg-[var(--surface)]">
      <header className="bg-white border-b-[3px] border-[var(--gold)] px-4 sm:px-8 py-4">
        <div className="font-black text-[var(--navy)] text-2xl sm:text-3xl leading-none" style={{ fontFamily: "var(--font-serif)" }}>
          JurisIA
        </div>
        <div className="text-xs text-[var(--navy)]/70 mt-1">Asistente Legal con Inteligencia Artificial</div>
      </header>
      <main className="flex-1 flex items-start sm:items-center justify-center px-4 py-8">
        <div className="w-full max-w-md bg-white border border-[var(--border)] rounded-lg p-5 sm:p-8 shadow-sm">
          <h1 className="text-2xl font-bold text-[var(--navy)]" style={{ fontFamily: "var(--font-serif)" }}>
            {title}
          </h1>
          {subtitle && <p className="text-sm text-[var(--muted-foreground)] mt-1.5">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}

export function Field({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="text-xs font-semibold text-[var(--navy)]">
        {label}
      </label>
      {children}
    </div>
  );
}

export const inputClass =
  "w-full px-3 py-2.5 border border-[var(--border)] rounded-md text-sm bg-white focus:outline-none focus:border-[var(--celeste)]";
