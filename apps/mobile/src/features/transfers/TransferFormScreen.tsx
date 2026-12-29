import {
  MAX_TRANSFER_QUANTITY,
  TRANSFER_NOTE_MAX,
  addTransferLine,
  clampTransferQuantity,
  shortLines,
  type TransferFormLine,
} from "@inventory/core/transfers/payload";
import type { Transfer, TransferDestination } from "@inventory/core/transfers/types";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { ScanBarcode, Search, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { ApiError } from "@/data/api/errors";
import type { CatalogProduct } from "@/data/db/catalogRepository";
import { openCatalog } from "@/data/db/database";
import { useSaveTransfer, useTransfer, useTransferDestinations, useTransferStep, useTransferSummary } from "@/data/queries/transfers";
import { CodeScannerModal } from "@/features/products/CodeScannerModal";
import { useCatalogSearch } from "@/features/products/useCatalog";
import { useIsOnline } from "@/features/sync/useConnection";
import { sessionScope, useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Banner, Button, Card, Chip, ChipRow, EmptyState, ListRow, QuantityStepper, Separator, Skeleton, TextField, theme } from "@/ui";
import { newClientKey } from "./transferView";

const MIN_QUERY = 2;
const RESULTS = 8;

/** Nueva transferencia (sin id) o editar un borrador (con id). */
export function TransferFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const offline = online === false;
  const summary = useTransferSummary();
  const canSend = (summary.data?.can_send ?? false) && accessLevel(user) === "full";
  const destinations = useTransferDestinations(canSend && !offline && !id);
  const transfer = useTransfer(id, !!id && !offline);
  // El borrador como se abrió: al enviarlo desde acá la caché pasa a "enviada" antes de salir
  // de la pantalla, y no debe verse "Ya no es un borrador" por un instante.
  const [opened, setOpened] = useState<Transfer | null>(null);
  if (transfer.data && !opened) setOpened(transfer.data);

  if (offline) {
    return <EmptyState title="Sin conexión" body="Para crear o editar una transferencia necesitas internet." />;
  }
  if (summary.isPending || (id ? transfer.isPending : canSend && destinations.isPending)) {
    return (
      <View style={styles.content}>
        <Skeleton height={80} radius={theme.radius.card} />
        <Skeleton height={160} radius={theme.radius.card} />
      </View>
    );
  }
  if (!canSend) {
    return (
      <EmptyState
        title="No puedes enviar transferencias"
        body="Enviar stock a otra sucursal es para el dueño o el encargado, con Multi-sucursal activa."
      />
    );
  }
  if (id) {
    const draft = opened ?? transfer.data ?? null;
    if (!draft) return <EmptyState title="No se pudo cargar la transferencia" body={transfer.error?.message ?? "Intenta de nuevo."} />;
    if (draft.status !== "draft") {
      return <EmptyState title="Ya no es un borrador" body="Solo se edita una transferencia antes de enviarla." />;
    }
    return <TransferForm originName={draft.from_branch_name} destinations={[]} transfer={draft} />;
  }
  if (!destinations.data) {
    return <EmptyState title="No se pudieron cargar las sucursales" body={destinations.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void destinations.refetch()} />;
  }
  if (destinations.data.length === 0) {
    return <EmptyState title="No hay otra sucursal" body="Para enviar stock necesitas otra sucursal activa. Se crean en Configuración › Sucursales." />;
  }
  return <TransferForm originName={user?.branch_name ?? "esta sucursal"} destinations={destinations.data} transfer={null} />;
}

export function TransferForm({
  originName,
  destinations,
  transfer,
}: {
  originName: string;
  destinations: TransferDestination[];
  /** Borrador a editar (el destino ya no cambia). */
  transfer: Transfer | null;
}) {
  const router = useRouter();
  const user = useSession((state) => state.user);
  const save = useSaveTransfer();
  const step = useTransferStep();
  const [toBranchId, setToBranchId] = useState(transfer?.to_branch_id ?? (destinations.length === 1 ? destinations[0].id : ""));
  const [lines, setLines] = useState<TransferFormLine[]>(
    () =>
      transfer?.items?.map((item) => ({ productId: item.product_id, name: item.product_name, unit: item.unit, stock: null, quantity: item.quantity })) ?? [],
  );
  const [note, setNote] = useState(transfer?.note ?? "");
  const [query, setQuery] = useState("");
  const [scanning, setScanning] = useState(false);
  const [pending, setPending] = useState<"draft" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanNote, setScanNote] = useState<string | null>(null);
  // Una por pantalla: dos toques en "Guardar" crean un solo borrador.
  const [clientKey] = useState(newClientKey);
  const [savedId, setSavedId] = useState<string | null>(transfer?.id ?? null);

  const trimmed = query.trim();
  const search = useCatalogSearch({ query: trimmed.length >= MIN_QUERY ? trimmed : "" });
  const results = trimmed.length >= MIN_QUERY ? (search.data?.pages[0] ?? []).slice(0, RESULTS) : [];
  const short = shortLines(lines);
  const units = lines.reduce((sum, line) => sum + line.quantity, 0);
  const busy = pending !== null || save.isPending || step.isPending;

  // El stock de lo que ya estaba en el borrador sale del catálogo del teléfono.
  useEffect(() => {
    const scope = sessionScope(user);
    if (!scope || !transfer) return;
    let alive = true;
    void (async () => {
      const catalog = await openCatalog(scope);
      const known = await Promise.all((transfer.items ?? []).map((item) => catalog.getById(item.product_id)));
      if (!alive) return;
      setLines((current) => current.map((line) => ({ ...line, stock: known.find((product) => product?.id === line.productId)?.stock ?? line.stock })));
    })();
    return () => {
      alive = false;
    };
  }, [transfer, user]);

  function add(product: CatalogProduct) {
    setLines((current) => addTransferLine(current, { productId: product.id, name: product.name, unit: product.unit, stock: product.stock }));
    setQuery("");
    setError(null);
  }

  async function addByCode(code: string) {
    setScanning(false);
    const scope = sessionScope(user);
    if (!scope) return;
    const product = await (await openCatalog(scope)).findByCode(code);
    if (product) {
      add(product);
      setScanNote(`Agregado: ${product.name}`);
    } else {
      setScanNote(`No hay un producto con el código ${code} en este teléfono.`);
    }
  }

  function setQuantity(productId: string, quantity: number) {
    setLines((current) => current.map((line) => (line.productId === productId ? { ...line, quantity: clampTransferQuantity(quantity) } : line)));
  }

  async function submit(andSend: boolean) {
    setError(null);
    if (!toBranchId) {
      setError("Elige a qué sucursal va.");
      return;
    }
    if (lines.length === 0) {
      setError("Agrega al menos un producto.");
      return;
    }
    setPending(andSend ? "send" : "draft");
    try {
      const items = lines.map((line) => ({ productId: line.productId, quantity: line.quantity }));
      const saved = await save.mutateAsync(
        savedId ? { mode: "edit", transferId: savedId, items, note } : { mode: "create", toBranchId, items, note, clientKey },
      );
      setSavedId(saved.id);
      if (andSend) {
        try {
          await step.mutateAsync({ kind: "send", id: saved.id });
        } catch (sendError) {
          // El borrador quedó guardado: se corrige y se vuelve a enviar.
          const message = sendError instanceof ApiError ? sendError.message : "No se pudo enviar. Revisa tu conexión.";
          setError(`${message} El borrador ${saved.code} quedó guardado.`);
          return;
        }
      }
      // Editando se vuelve al detalle que quedó abajo (ya tiene la respuesta); nueva, se
      // reemplaza el formulario por el detalle para que "atrás" vuelva a la lista.
      if (transfer) router.back();
      else router.replace(`/transferencias/${saved.id}`);
    } catch (saveError) {
      setError(saveError instanceof ApiError ? saveError.message : "No se pudo guardar. Revisa tu conexión.");
    } finally {
      setPending(null);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen options={{ title: transfer ? `Editar ${transfer.code}` : "Nueva transferencia" }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card style={styles.gap}>
          <AppText variant="label">Desde</AppText>
          <AppText variant="bodyStrong">{transfer?.from_branch_name ?? originName}</AppText>
          <AppText variant="label">Hacia</AppText>
          {transfer ? (
            <AppText variant="bodyStrong">{transfer.to_branch_name}</AppText>
          ) : (
            <ChipRow radio label="Sucursal destino">
              {destinations.map((branch) => (
                <Chip key={branch.id} radio label={branch.name} active={toBranchId === branch.id} onPress={() => setToBranchId(branch.id)} testID={`to-${branch.id}`} />
              ))}
            </ChipRow>
          )}
        </Card>

        <Card style={styles.gap}>
          <AppText variant="heading">Productos</AppText>
          <View style={styles.searchRow}>
            <View style={styles.search}>
              <Search size={18} color={theme.colors.text.muted} />
              <TextInput
                accessibilityLabel="Buscar producto"
                placeholder="Buscar por nombre o código…"
                placeholderTextColor={theme.colors.text.disabled}
                value={query}
                onChangeText={(text) => {
                  setQuery(text);
                  setScanNote(null);
                }}
                style={styles.searchInput}
                autoCorrect={false}
                testID="transfer-search"
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Escanear código"
              onPress={() => setScanning(true)}
              style={({ pressed }) => [styles.scan, pressed && styles.pressed]}
              testID="transfer-scan"
            >
              <ScanBarcode size={22} color={theme.colors.brand[700]} />
            </Pressable>
          </View>
          {trimmed.length > 0 && trimmed.length < MIN_QUERY ? <AppText variant="caption">Escribe al menos {MIN_QUERY} letras.</AppText> : null}
          {scanNote ? <AppText variant="caption">{scanNote}</AppText> : null}
          {trimmed.length >= MIN_QUERY && !search.isPending && results.length === 0 ? <AppText variant="caption">No hay productos con “{trimmed}”.</AppText> : null}
          {results.length > 0 ? (
            <View style={styles.results}>
              {results.map((product, index) => (
                <View key={product.id}>
                  {index > 0 ? <Separator /> : null}
                  <ListRow title={product.name} subtitle={`Hay ${product.stock}`} onPress={() => add(product)} testID={`result-${product.id}`} />
                </View>
              ))}
            </View>
          ) : null}

          {lines.length === 0 ? (
            <AppText variant="body" tone="muted" style={styles.center}>
              Todavía no agregaste productos.
            </AppText>
          ) : (
            lines.map((line, index) => {
              const over = line.stock !== null && line.quantity > line.stock;
              return (
                <View key={line.productId} style={[styles.line, index > 0 && styles.lineBorder]} testID={`line-${line.productId}`}>
                  <View style={styles.lineTop}>
                    <AppText variant="bodyStrong" numberOfLines={2} style={styles.flex}>
                      {line.name}
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Quitar ${line.name}`}
                      onPress={() => setLines((current) => current.filter((item) => item.productId !== line.productId))}
                      hitSlop={10}
                    >
                      <X size={20} color={theme.colors.text.muted} />
                    </Pressable>
                  </View>
                  <View style={styles.lineTop}>
                    <AppText variant="caption" tone={over ? "danger" : "muted"} style={styles.flex}>
                      {line.stock === null ? "" : `Hay ${line.stock} en ${transfer?.from_branch_name ?? originName}${over ? `: pides ${line.quantity}` : ""}`}
                    </AppText>
                    <QuantityStepper
                      value={line.quantity}
                      min={1}
                      max={MAX_TRANSFER_QUANTITY}
                      name={line.name}
                      onChange={(value) => setQuantity(line.productId, value)}
                      testID={`qty-${line.productId}`}
                    />
                  </View>
                </View>
              );
            })
          )}
        </Card>

        <Card>
          <TextField
            label="Nota (opcional)"
            value={note}
            onChangeText={setNote}
            maxLength={TRANSFER_NOTE_MAX}
            placeholder="Ej. va en la camioneta de la tarde"
            testID="transfer-note"
          />
        </Card>

        {error ? (
          <Banner variant="danger" title="No se guardó">
            {error}
          </Banner>
        ) : null}
        {lines.length > 0 ? (
          <AppText variant="caption" style={styles.center}>
            {lines.length === 1 ? "1 producto" : `${lines.length} productos`} · {units} u.
          </AppText>
        ) : null}
        <Button
          title={short.length > 0 ? `Corrige ${short.length === 1 ? "1 producto" : `${short.length} productos`}` : "Enviar"}
          onPress={() => void submit(true)}
          loading={pending === "send"}
          disabled={busy || short.length > 0}
          testID="transfer-submit-send"
        />
        <Button title="Guardar borrador" variant="secondary" onPress={() => void submit(false)} loading={pending === "draft"} disabled={busy} testID="transfer-submit-draft" />
      </ScrollView>
      <CodeScannerModal visible={scanning} onCode={(code) => void addByCode(code)} onClose={() => setScanning(false)} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: theme.space.lg, gap: theme.space.lg, paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.sm },
  center: { textAlign: "center" },
  searchRow: { flexDirection: "row", gap: theme.space.sm, alignItems: "center" },
  search: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.sm,
    minHeight: 48,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.app.borderStrong,
    backgroundColor: theme.colors.app.surface,
  },
  searchInput: { flex: 1, fontFamily: theme.fonts.regular, fontSize: 16, color: theme.colors.text.strong, paddingVertical: theme.space.sm },
  scan: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radius.control,
    borderWidth: 1,
    borderColor: theme.colors.brand[100],
    backgroundColor: theme.colors.brand[50],
  },
  pressed: { opacity: 0.7 },
  results: { borderWidth: 1, borderColor: theme.colors.app.border, borderRadius: theme.radius.control, overflow: "hidden" },
  line: { gap: theme.space.xs, paddingVertical: theme.space.sm },
  lineTop: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
  lineBorder: { borderTopWidth: 1, borderTopColor: theme.colors.app.border },
});
