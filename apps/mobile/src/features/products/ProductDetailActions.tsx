import { useRouter } from "expo-router";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { SvgXml } from "react-native-svg";
import { ApiError } from "@/data/api/errors";
import { useDeleteProduct } from "@/data/queries/products";
import { AppText, Banner, Button, Sheet, TextField, theme } from "@/ui";
import { ActionRow } from "./ActionRow";

/** Lo que hay que escribir para borrar (como la web). */
export const DELETE_CONFIRM_WORD = "ELIMINAR";

type View_ = "menu" | "qr" | "delete";

/**
 * "⋯" del detalle (tablero P03, el menú de la web en el celular): Ver QR, Duplicar y
 * Eliminar…. El QR se arma en el teléfono y sirve sin conexión; duplicar y eliminar
 * necesitan internet. Duplicar y eliminar son del dueño.
 */
export function ProductDetailActions({
  visible,
  onClose,
  product,
  online,
  canDuplicate,
  canDelete,
  canPrintLabel,
  onDeleted,
}: {
  visible: boolean;
  onClose: () => void;
  product: { id: string; name: string; qrCode: string | null };
  online: boolean;
  canDuplicate: boolean;
  canDelete: boolean;
  canPrintLabel: boolean;
  onDeleted: (name: string) => void;
}) {
  const router = useRouter();
  const [view, setView] = useState<View_>("menu");
  const code = product.qrCode?.trim() ?? "";

  function close() {
    setView("menu");
    onClose();
  }

  function go(href: Parameters<typeof router.push>[0]) {
    close();
    router.push(href);
  }

  const offlineHint = "Necesita internet";
  return (
    <>
      <Sheet visible={visible && view === "menu"} title="Más acciones" subtitle={product.name} onClose={close} testID="product-more-sheet">
        <View>
          {code ? <ActionRow title="Ver QR" hint="Para escanear o imprimir" onPress={() => setView("qr")} testID="product-more-qr" first /> : null}
          {code && canPrintLabel ? (
            <ActionRow
              title="Imprimir etiqueta"
              hint="Con el precio y el código"
              onPress={() => go({ pathname: "/ajustes/etiquetas", params: { producto: product.id } })}
              testID="product-more-label"
            />
          ) : null}
          {canDuplicate ? (
            <ActionRow
              title="Duplicar"
              hint={online ? "Uno nuevo con estos datos" : offlineHint}
              disabled={!online}
              onPress={() => go({ pathname: "/productos/nuevo", params: { duplicar: product.id } })}
              testID="product-more-duplicate"
              first={!code}
            />
          ) : null}
          {canDelete ? (
            <ActionRow
              title="Eliminar…"
              hint={online ? "Deja de venderse" : offlineHint}
              disabled={!online}
              onPress={() => setView("delete")}
              danger
              testID="product-more-delete"
            />
          ) : null}
        </View>
        <Button title="Cerrar" variant="secondary" onPress={close} testID="product-more-close" />
      </Sheet>
      {code ? (
        <QrSheet
          visible={visible && view === "qr"}
          code={code}
          name={product.name}
          onClose={close}
          onPrint={canPrintLabel ? () => go({ pathname: "/ajustes/etiquetas", params: { producto: product.id } }) : undefined}
        />
      ) : null}
      {canDelete ? (
        <DeleteSheet
          visible={visible && view === "delete"}
          product={product}
          onClose={close}
          onDeleted={() => {
            setView("menu");
            onDeleted(product.name);
          }}
        />
      ) : null}
    </>
  );
}

/** El QR del código del producto, como "Ver QR" en la web. */
function QrSheet({ visible, code, name, onClose, onPrint }: { visible: boolean; code: string; name: string; onClose: () => void; onPrint?: () => void }) {
  // El resultado va con su código: si cambia el código, el anterior ya no se muestra.
  const [result, setResult] = useState<{ code: string; svg: string | null } | null>(null);

  useEffect(() => {
    if (!visible) return;
    let current = true;
    QRCode.toString(code, { type: "svg", errorCorrectionLevel: "M", margin: 2, width: 240 })
      .then((xml) => {
        if (current) setResult({ code, svg: xml });
      })
      .catch(() => {
        if (current) setResult({ code, svg: null });
      });
    return () => {
      current = false;
    };
  }, [visible, code]);
  const ready = result?.code === code ? result : null;
  const svg = ready?.svg ?? null;
  const failed = !!ready && !ready.svg;

  return (
    <Sheet visible={visible} title="QR del producto" subtitle={`${code} · ${name}`} onClose={onClose} testID="product-qr-sheet">
      <View style={styles.qrBox}>
        {failed ? (
          <AppText variant="body" tone="muted">
            No se pudo generar el QR.
          </AppText>
        ) : svg ? (
          <View accessible accessibilityRole="image" accessibilityLabel={`QR para ${code}`} testID="product-qr-image" style={styles.qrImage}>
            <SvgXml xml={svg} width={240} height={240} />
          </View>
        ) : (
          <ActivityIndicator color={theme.colors.brand[600]} accessibilityLabel="Generando QR" />
        )}
      </View>
      {onPrint ? <Button title="Imprimir etiqueta" onPress={onPrint} testID="product-qr-print" /> : null}
      <Button title="Cerrar" variant="secondary" onPress={onClose} testID="product-qr-close" />
    </Sheet>
  );
}

/** "¿Eliminar…?": escribir ELIMINAR para confirmar (como la web), DELETE /products/{id}. */
function DeleteSheet({
  visible,
  product,
  onClose,
  onDeleted,
}: {
  visible: boolean;
  product: { id: string; name: string };
  onClose: () => void;
  onDeleted: () => void;
}) {
  const remove = useDeleteProduct();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const confirmed = text.trim() === DELETE_CONFIRM_WORD;

  function close() {
    if (remove.isPending) return;
    setText("");
    setError(null);
    onClose();
  }

  async function submit() {
    if (!confirmed || remove.isPending) return;
    setError(null);
    try {
      await remove.mutateAsync(product.id);
      setText("");
      onDeleted();
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "No se pudo eliminar. Revisa tu conexión e intenta de nuevo.");
    }
  }

  return (
    <Sheet visible={visible} title={`¿Eliminar ${product.name}?`} onClose={close} testID="product-delete-sheet">
      <AppText variant="body" tone="muted">
        Deja de aparecer en Productos, Vender y el catálogo. Las ventas pasadas y su historial se conservan.
      </AppText>
      {error ? <Banner variant="danger">{error}</Banner> : null}
      <TextField
        label={`Escribe ${DELETE_CONFIRM_WORD} para confirmar`}
        value={text}
        onChangeText={setText}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        editable={!remove.isPending}
        testID="product-delete-confirm"
      />
      <Button
        title={remove.isPending ? "Eliminando…" : "Eliminar producto"}
        variant="danger"
        onPress={() => void submit()}
        disabled={!confirmed}
        loading={remove.isPending}
        testID="product-delete-submit"
      />
      <Button title="Cancelar" variant="secondary" onPress={close} disabled={remove.isPending} testID="product-delete-cancel" />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  qrBox: {
    minHeight: 272,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.app.border,
    backgroundColor: theme.colors.app.surfaceMuted,
    padding: theme.space.lg,
  },
  qrImage: { backgroundColor: "#ffffff", borderRadius: 8, padding: theme.space.sm },
});
