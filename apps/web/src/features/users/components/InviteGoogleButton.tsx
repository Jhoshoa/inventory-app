"use client";

import { toast } from "sonner";
import { AuthDivider, GoogleButton } from "@/features/auth/components/AuthParts";

/**
 * "Continuar con Google" en la invitación: al volver de Google la persona queda en esta
 * tienda (con su cuenta de siempre, o con una nueva que nace aquí), sin contraseña. Solo
 * sirve la cuenta de Google del correo invitado.
 */
export function InviteGoogleButton({ token }: { token: string }) {
  return (
    <div className="flex flex-col gap-4">
      <AuthDivider />
      <GoogleButton label="Continuar con Google" invite={token} onError={(message) => toast.error(message)} />
    </div>
  );
}
