import { View } from "react-native";
import { accessLevel } from "@/session/types";
import { useSession } from "@/session/sessionStore";
import { Banner, theme } from "@/ui";
import { useIsOnline } from "./useConnection";

/** Avisos fijos arriba de cada pestaña: sin conexión y plan en consulta (igual que la web). */
export function SessionBanners() {
  const online = useIsOnline();
  const user = useSession((state) => state.user);
  const level = accessLevel(user);
  if (online !== false && level === "full") return null;
  return (
    <View style={{ gap: theme.space.sm }}>
      {online === false ? <Banner variant="offline">Sin conexión. Vender y Productos funcionan igual; las ventas se envían solas al volver la red.</Banner> : null}
      {level === "read_only" ? (
        <Banner variant="warning" title="Tu tienda está en modo consulta">
          Puedes ver todo, pero no hacer cambios hasta renovar el plan.
        </Banner>
      ) : null}
      {level === "archived" ? (
        <Banner variant="danger" title="Tu tienda está archivada">
          Renueva el plan desde la web para volver a usarla.
        </Banner>
      ) : null}
    </View>
  );
}
