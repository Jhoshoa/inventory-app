"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { AuthNotice, PasswordField } from "@/features/auth/components/AuthParts";
import { joinStoreWithPasswordAction, joinStoreWithSessionAction } from "../actions";

/** Los motivos de la API en palabras de la tienda. */
export function joinErrorMessage(message: string) {
  const text = message.toLowerCase();
  if (text.includes("otro correo")) return message;
  if (text.includes("ya eres parte")) return "Ya eres parte de esta tienda. Entra y elígela en Cambiar de tienda.";
  if (text.includes("ya estuviste")) return message;
  if (text.includes("credenciales") || text.includes("contraseña") || text.includes("incorrect")) {
    return "La contraseña no es correcta. Si no la recuerdas, puedes crear una nueva.";
  }
  if (text.includes("demasiados")) return "Demasiados intentos. Espera unos minutos e intenta de nuevo.";
  if (text.includes("ya fue utilizada")) return "Esta invitación ya se usó. Entra con tu correo.";
  if (text.includes("invitaci")) return "Esta invitación ya no es válida. Pídele a la tienda que te envíe otra.";
  return message || "No se pudo unir a la tienda. Intenta de nuevo.";
}

/**
 * Invitación para un correo que ya tiene cuenta (plan de sucursales §6.3, Fase 2): se une
 * con su contraseña (o con la sesión que ya tiene abierta con ese correo) y entra directo
 * a la tienda nueva. Sus otras tiendas siguen igual; cambia entre ellas desde el menú.
 */
export function JoinWithAccountForm({
  token,
  email,
  storeName,
  sessionEmail,
}: {
  token: string;
  email: string;
  storeName: string;
  sessionEmail: string | null;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const signedInAsInvited = sessionEmail !== null && sessionEmail.toLowerCase() === email.toLowerCase();

  async function join(action: () => Promise<{ ok: boolean; message: string }>) {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError("");
    try {
      const result = await action();
      if (result.ok) {
        // Recarga completa: la sesión ya es de la tienda nueva (y su base sin conexión).
        window.location.assign("/dashboard");
        return;
      }
      setError(joinErrorMessage(result.message));
    } catch {
      setError("No se pudo conectar con el servidor. Revisa tu conexión.");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (signedInAsInvited) {
    return (
      <div className="flex flex-col gap-4">
        {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}
        <AuthNotice tone="info">
          Entraste como {email}. Al unirte, {storeName} se suma a tus tiendas; las demás siguen igual.
        </AuthNotice>
        <Button
          className="!h-12 w-full text-base"
          type="button"
          disabled={isSubmitting}
          onClick={() => join(() => joinStoreWithSessionAction(token))}
        >
          {isSubmitting ? "Uniéndote…" : `Unirme a ${storeName}`}
        </Button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!password) {
          setError("Escribe tu contraseña.");
          document.getElementById("password")?.focus();
          return;
        }
        void join(() => joinStoreWithPasswordAction(token, password));
      }}
    >
      {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}
      {sessionEmail ? (
        <AuthNotice tone="info">
          Ahora tienes abierta otra cuenta ({sessionEmail}). Al unirte entrarás con {email}.
        </AuthNotice>
      ) : null}
      <p className="text-sm text-text-muted">
        Ya tienes una cuenta con este correo. Entra con tu contraseña de siempre, o con Google si entras así, para
        unirte; no se crea otra cuenta.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="email">Correo electrónico</Label>
        <Input id="email" value={email} disabled readOnly aria-readonly="true" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Tu contraseña</Label>
        <PasswordField
          id="password"
          name="password"
          autoComplete="current-password"
          maxLength={128}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Link href="/forgot-password" className="inline-block text-sm font-semibold text-brand-700 hover:underline">
          ¿Olvidaste tu contraseña?
        </Link>
      </div>
      <Button className="!h-12 w-full text-base" type="submit" disabled={isSubmitting}>
        {isSubmitting ? "Uniéndote…" : `Unirme a ${storeName}`}
      </Button>
    </form>
  );
}
