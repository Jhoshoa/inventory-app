"use client";

import { useRouter } from "next/navigation";
import { Button, type ButtonProps } from "@/components/ui/Button";
import { clearDeviceData } from "@/lib/offline/deviceData";
import { toast } from "sonner";

export const OFFLINE_LOGOUT_MESSAGE = "Sin conexión: no se pudo cerrar la sesión. Vuelve a intentarlo cuando tengas internet.";

export function LogoutButton(props: ButtonProps) {
  const router = useRouter();

  async function logout() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Sin internet la sesión no se puede cerrar en el servidor: se avisa y no se borra
      // nada del equipo (la persona sigue con su sesión y puede seguir vendiendo).
      toast.error(OFFLINE_LOGOUT_MESSAGE, { id: OFFLINE_LOGOUT_MESSAGE });
      return;
    }
    // Ya sin sesión: quien use el equipo después no ve lo de esta tienda, ni sin
    // internet. Las ventas sin enviar se quedan hasta enviarse (deviceData.ts).
    await clearDeviceData().catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }

  return <Button variant="secondary" onClick={logout} {...props} />;
}
