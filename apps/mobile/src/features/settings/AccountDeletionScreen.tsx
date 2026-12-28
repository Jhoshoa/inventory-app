import {
  DELETION_REASON_MAX,
  DELETION_WAIT_DAYS,
  deletionCountdown,
  deletionImpact,
  deletionStoreEffect,
  normalizeDeletionReason,
  type MyDeletion,
} from "@inventory/core/account";
import { formatDateLong } from "@inventory/core/format";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { Check } from "lucide-react-native";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { WEB_URL } from "@/config/env";
import { api } from "@/data/api";
import { useIsOnline } from "@/features/sync/useConnection";
import { switchContext } from "@/session/auth";
import { useSession } from "@/session/sessionStore";
import { AppText, Banner, Button, Card, Separator, SkeletonRows, TextField, theme } from "@/ui";

export const DELETION_QUERY = "account-deletion";

/**
 * Borrar mi cuenta (fase B2, docs/mobile/PLAN.md §8; Google Play lo exige dentro de la app).
 * La misma regla que la web: 30 días para cancelar, las tiendas donde es la única dueña quedan
 * en solo lectura y la plataforma borra después. Necesita internet.
 */
export function AccountDeletionScreen() {
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [understood, setUnderstood] = useState(false);
  const key = [DELETION_QUERY, user?.id];

  const mine = useQuery({
    queryKey: key,
    queryFn: () => api.request<MyDeletion>("/me/account-deletion"),
    enabled: online !== false,
  });

  /** La sesión trae el nivel de acceso: se pide de nuevo para que los avisos cambien ya. */
  async function refreshSession() {
    if (user?.store_id) await switchContext(user.store_id, user.branch_id ?? null).catch(() => undefined);
  }

  const ask = useMutation({
    mutationFn: () =>
      api.request<MyDeletion>("/me/account-deletion", {
        method: "POST",
        body: { source: "app", reason: normalizeDeletionReason(reason) },
      }),
    onSuccess: async (data) => {
      queryClient.setQueryData(key, data);
      setReason("");
      setUnderstood(false);
      await refreshSession();
    },
    onError: (error) => Alert.alert("No se pudo enviar", error instanceof Error ? error.message : "Intenta de nuevo."),
  });

  const cancel = useMutation({
    mutationFn: () => api.request<MyDeletion>("/me/account-deletion", { method: "DELETE" }),
    onSuccess: async (data) => {
      queryClient.setQueryData(key, data);
      await refreshSession();
      Alert.alert("Cancelaste el borrado", "Tu cuenta sigue como antes.");
    },
    onError: (error) => Alert.alert("No se pudo cancelar", error instanceof Error ? error.message : "Intenta de nuevo."),
  });

  function confirmAsk() {
    Alert.alert(
      "¿Pedir el borrado?",
      `Tienes ${DELETION_WAIT_DAYS} días para cancelarlo. Pasado ese plazo se borra para siempre.`,
      [
        { text: "No, volver", style: "cancel" },
        { text: "Pedir el borrado", style: "destructive", onPress: () => ask.mutate() },
      ],
    );
  }

  if (online === false && !mine.data) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Banner variant="offline" title="Necesitas internet">
          Para pedir o cancelar el borrado de tu cuenta, conéctate y vuelve a abrir esta pantalla.
        </Banner>
      </ScrollView>
    );
  }
  if (mine.isPending) {
    return (
      <View style={styles.content}>
        <SkeletonRows rows={4} />
      </View>
    );
  }
  if (mine.isError || !mine.data) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Banner variant="danger" title="No se pudo cargar" actionLabel="Reintentar" onAction={() => void mine.refetch()}>
          {mine.error instanceof Error ? mine.error.message : "Intenta de nuevo."}
        </Banner>
      </ScrollView>
    );
  }

  const { request, last, stores } = mine.data;
  const { deleted } = deletionImpact(stores);
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {request ? (
        <Banner variant="danger" title={`Pediste borrar tu cuenta el ${formatDateLong(request.requested_at)}`}>
          {`Se puede borrar desde el ${formatDateLong(request.scheduled_for)}. ${deletionCountdown(request.scheduled_for)}.`}
        </Banner>
      ) : (
        <AppText>
          {`Pides borrar tu cuenta y tienes ${DELETION_WAIT_DAYS} días para arrepentirte. Pasado ese plazo la borramos.`}
        </AppText>
      )}
      {!request && last?.decision_note ? (
        <Banner variant="info" title="Respuesta a tu pedido anterior">
          {last.decision_note}
        </Banner>
      ) : null}

      <Card padded={false}>
        {stores.length === 0 ? (
          <View style={styles.row}>
            <AppText variant="caption">No trabajas en ninguna tienda: solo se borra tu usuario.</AppText>
          </View>
        ) : (
          stores.map((store, index) => (
            <View key={store.store_id}>
              {index > 0 ? <Separator /> : null}
              <View style={styles.row}>
                <AppText variant="bodyStrong">{store.name}</AppText>
                <AppText variant="caption" tone={store.deleted ? "danger" : "muted"}>
                  {deletionStoreEffect(store)}
                </AppText>
              </View>
            </View>
          ))
        )}
      </Card>

      {request ? (
        <>
          <AppText>Si cambiaste de opinión, cancélalo y todo vuelve a funcionar al instante.</AppText>
          <Button title="Cancelar el borrado" loading={cancel.isPending} onPress={() => cancel.mutate()} testID="deletion-cancel" />
        </>
      ) : (
        <>
          <View style={styles.list}>
            {deleted.length ? (
              <AppText>• Mientras tanto, esas tiendas quedan en solo lectura: no se puede vender ni editar.</AppText>
            ) : null}
            <AppText>• Pasado el plazo, la plataforma borra tus datos. Eso ya no se puede deshacer.</AppText>
            <AppText>• Los pagos que ya hiciste quedan registrados en la plataforma.</AppText>
          </View>
          {deleted.length ? (
            <Button
              title="Descargar mis datos en la web"
              variant="ghost"
              onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/dashboard/reports/descargas`)}
            />
          ) : null}
          <TextField
            label="¿Por qué te vas? (opcional)"
            value={reason}
            onChangeText={setReason}
            maxLength={DELETION_REASON_MAX}
            multiline
          />
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: understood }}
            onPress={() => setUnderstood((value) => !value)}
            style={styles.check}
            testID="deletion-understood"
          >
            <View style={[styles.box, understood && styles.boxOn]}>
              {understood ? <Check size={16} color={theme.colors.text.inverse} /> : null}
            </View>
            <AppText variant="bodyStrong" style={styles.flex}>
              {`Entiendo que, pasados ${DELETION_WAIT_DAYS} días, se borra para siempre.`}
            </AppText>
          </Pressable>
          <Button
            title="Pedir el borrado"
            variant="danger"
            disabled={!understood}
            loading={ask.isPending}
            onPress={confirmAsk}
            testID="deletion-ask"
          />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  row: { paddingHorizontal: theme.space.lg, paddingVertical: theme.space.md, gap: 2 },
  list: { gap: theme.space.xs },
  check: { flexDirection: "row", alignItems: "center", gap: theme.space.md, minHeight: 48 },
  box: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: theme.colors.app.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  boxOn: { backgroundColor: theme.colors.status.danger, borderColor: theme.colors.status.danger },
  flex: { flex: 1 },
});
