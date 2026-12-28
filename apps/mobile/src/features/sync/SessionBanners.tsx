import { View } from "react-native";
import { useRouter } from "expo-router";
import { accessLevel, deletionRequested } from "@/session/types";
import { useSession } from "@/session/sessionStore";
import { Banner, theme } from "@/ui";
import { useIsOnline } from "./useConnection";

/** Avisos fijos arriba de cada pestaña: sin conexión y plan en consulta (igual que la web). */
export function SessionBanners() {
  const online = useIsOnline();
  const user = useSession((state) => state.user);
  const router = useRouter();
  const level = accessLevel(user);
  const deleting = deletionRequested(user);
  if (online !== false && level === "full") return null;
  return (
    <View style={{ gap: theme.space.sm }}>
      {online === false ? <Banner variant="offline">Sin conexión. Vender y Productos funcionan igual; las ventas se envían solas al volver la red.</Banner> : null}
      {deleting ? (
        user?.role === "owner" ? (
          <Banner
            variant="warning"
            title="Pediste borrar tu cuenta"
            actionLabel="Ver o cancelar"
            onAction={() => router.push("/borrar-cuenta")}
          >
            La tienda está en solo lectura hasta que se borre o lo canceles.
          </Banner>
        ) : (
          <Banner variant="warning" title="Se pidió borrar esta tienda">
            La dueña o el dueño lo pidió: puedes ver todo, pero no vender ni editar.
          </Banner>
        )
      ) : null}
      {level === "read_only" && !deleting ? (
        <Banner variant="warning" title="Tu tienda está en modo consulta">
          Puedes ver todo, pero no hacer cambios hasta renovar el plan.
        </Banner>
      ) : null}
      {level === "archived" && !deleting ? (
        <Banner variant="danger" title="Tu tienda está archivada">
          Renueva el plan desde la web para volver a usarla.
        </Banner>
      ) : null}
    </View>
  );
}
