import { canOpenCloseStore } from "@inventory/core/auth";
import { useRouter } from "expo-router";
import { LockKeyhole } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useStoreDay } from "@/data/queries/home";
import { SessionBanners } from "@/features/sync/SessionBanners";
import { useSession } from "@/session/sessionStore";
import { accessLevel, deletionRequested } from "@/session/types";
import { AppText, Button, theme } from "@/ui";

export type SellBlockReason = "read_only" | "closed";

/**
 * Se puede vender? Igual que la web: no con la tienda en consulta (la API la rechazaría) ni
 * con la caja cerrada. Sin red no se sabe si la caja sigue abierta: se deja vender y el
 * servidor decide al enviar (si estaba cerrada, la venta queda por revisar).
 */
export function useSellGate(): { blocked: SellBlockReason | null; owner: boolean } {
  const user = useSession((state) => state.user);
  const storeDay = useStoreDay();
  const owner = canOpenCloseStore(user?.role);
  if (accessLevel(user) !== "full") return { blocked: "read_only", owner };
  if (storeDay.data && storeDay.data.status !== "open") return { blocked: "closed", owner };
  return { blocked: null, owner };
}

export function SellBlocked({ reason, owner }: { reason: SellBlockReason; owner: boolean }) {
  const storeDay = useStoreDay();
  const router = useRouter();
  const deleting = deletionRequested(useSession((state) => state.user));
  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.content}>
        <AppText variant="title" accessibilityRole="header">
          Vender
        </AppText>
        <SessionBanners />
        {reason === "closed" ? (
          <View style={styles.card}>
            <View style={styles.icon}>
              <LockKeyhole size={28} color={theme.colors.status.warning} />
            </View>
            <AppText variant="heading" style={styles.center}>
              La caja está cerrada
            </AppText>
            <AppText variant="body" tone="muted" style={styles.center}>
              {owner
                ? "Para vender, primero abre la caja con el efectivo con el que empiezas el día."
                : "Para vender, el dueño tiene que abrir la caja. Avísale y vuelve aquí."}
            </AppText>
            {owner ? <Button title="Abrir caja" onPress={() => router.push("/caja")} testID="pos-open-cash" /> : null}
            <Button title="Ya está abierta: actualizar" variant="secondary" loading={storeDay.isFetching} onPress={() => void storeDay.refetch()} />
          </View>
        ) : deleting ? (
          // B2: el aviso de arriba ya dice cómo cancelar el pedido de borrado.
          <AppText variant="body" tone="muted">
            Mientras la tienda esté en solo lectura no se puede vender.
          </AppText>
        ) : (
          <AppText variant="body" tone="muted">
            Mientras la tienda esté en modo consulta no se puede vender. Renueva el plan desde la web.
          </AppText>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.app.background },
  content: { padding: theme.space.lg, gap: theme.space.lg },
  card: {
    alignItems: "stretch",
    gap: theme.space.md,
    padding: theme.space.xl,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    backgroundColor: theme.colors.app.surface,
  },
  icon: {
    alignSelf: "center",
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.status.warningBg,
  },
  center: { textAlign: "center" },
});
