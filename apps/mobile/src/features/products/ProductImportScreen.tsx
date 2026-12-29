import { canManageProducts } from "@inventory/core/auth";
import {
  checkImportFile,
  countCsvRows,
  IMPORT_MAX_ROWS,
  importErrorsCsv,
  importTemplateCsv,
  spreadsheetRow,
} from "@inventory/core/products/importFile";
import type { ImportJob } from "@inventory/core/products";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { FileSpreadsheet } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";
import { ApiError } from "@/data/api";
import { useImportProducts } from "@/data/queries/products";
import { useIsOnline } from "@/features/sync/useConnection";
import { readText } from "@/features/transfers/stockFile";
import { useStoreFormat } from "@/lib/format";
import { useSession } from "@/session/sessionStore";
import { accessLevel } from "@/session/types";
import { AppText, Banner, Button, Card, EmptyState, theme } from "@/ui";

type Picked = { uri: string; name: string; rows: number };
type Phase = { name: "choose" } | { name: "working" } | { name: "done"; count: number } | { name: "rejected"; job: ImportJob } | { name: "failed"; message: string };

/** Elegir la planilla y revisarla antes de subirla (las mismas reglas que la web). */
export async function pickImportFile(): Promise<{ file: Picked | null; error: string | null } | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ["text/csv", "text/comma-separated-values", "text/plain", "application/vnd.ms-excel", "*/*"],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (picked.canceled || !picked.assets?.[0]) return null;
  const asset = picked.assets[0];
  if (/\.xlsx?$/i.test(asset.name)) {
    return { file: null, error: "Es un archivo de Excel. Guárdalo como CSV (Archivo › Guardar como › CSV) y elígelo otra vez." };
  }
  const problem = checkImportFile({ name: asset.name, size: asset.size ?? 1 });
  if (problem) return { file: null, error: problem };
  let rows: number;
  try {
    rows = countCsvRows(await readText(asset.uri));
  } catch {
    return { file: null, error: "No se pudo leer el archivo. Prueba de nuevo o guárdalo otra vez como CSV." };
  }
  if (rows === 0) return { file: null, error: "El archivo no tiene filas con productos." };
  if (rows > IMPORT_MAX_ROWS) return { file: null, error: `El archivo tiene ${rows.toLocaleString("es-BO")} filas: el máximo es 5.000.` };
  return { file: { uri: asset.uri, name: asset.name, rows }, error: null };
}

async function shareCsv(content: string, filename: string, title: string) {
  const file = new File(Paths.cache, filename);
  if (file.exists) file.delete();
  file.create();
  file.write(content);
  if (!(await Sharing.isAvailableAsync())) throw new Error("Este teléfono no permite compartir archivos.");
  await Sharing.shareAsync(file.uri, { mimeType: "text/csv", UTI: "public.comma-separated-values-text", dialogTitle: title });
}

/**
 * Importar productos desde CSV (tablero P05, como la ventana de la web): plantilla → elegir el
 * archivo → validando → resultado. Todo o nada: si una fila falla no se crea ninguno.
 */
export function ProductImportScreen() {
  const router = useRouter();
  const user = useSession((state) => state.user);
  const online = useIsOnline();
  const fmt = useStoreFormat();
  const upload = useImportProducts();
  const [file, setFile] = useState<Picked | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: "choose" });

  if (!canManageProducts(user?.role)) return <EmptyState title="Solo el dueño" body="Los productos los carga el dueño de la tienda." />;
  if (accessLevel(user) !== "full") {
    return <EmptyState title="Solo lectura" body="Con el plan vencido puedes ver tus productos, pero no cargar nuevos." />;
  }

  async function choose() {
    setShareError(null);
    const result = await pickImportFile();
    if (!result) return;
    setFile(result.file);
    setFileError(result.error);
    setPhase({ name: "choose" });
  }

  async function start() {
    if (!file) return;
    setPhase({ name: "working" });
    try {
      const job = await upload.mutateAsync({ uri: file.uri, name: file.name });
      if (job.status === "completed" && job.error_count === 0 && job.imported_count > 0) {
        setFile(null);
        setPhase({ name: "done", count: job.imported_count });
      } else if (job.status === "completed") setPhase({ name: "rejected", job });
      else setPhase({ name: "failed", message: "La importación no terminó a tiempo. Intenta de nuevo." });
    } catch (error) {
      setPhase({
        name: "failed",
        message: error instanceof ApiError || error instanceof Error ? error.message : "No se pudo importar. Revisa tu conexión e intenta de nuevo.",
      });
    }
  }

  async function share(content: string, filename: string, title: string) {
    setShareError(null);
    try {
      await shareCsv(content, filename, title);
    } catch (error) {
      setShareError(error instanceof Error ? error.message : "No se pudo compartir el archivo.");
    }
  }

  const working = phase.name === "working";
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {online === false ? <Banner variant="offline">Sin conexión. Para importar necesitas internet.</Banner> : null}
      {shareError ? <Banner variant="danger">{shareError}</Banner> : null}

      {phase.name === "done" ? (
        <Card style={styles.gap}>
          <Banner variant="success" title={phase.count === 1 ? "Se importó 1 producto" : `Se importaron ${phase.count} productos`}>
            Ya aparecen en Productos y en Vender.
          </Banner>
          <Button title="Ver productos" onPress={() => (router.canGoBack() ? router.back() : router.replace("/productos"))} testID="import-done" />
          <Button title="Importar otro archivo" variant="secondary" onPress={() => setPhase({ name: "choose" })} />
        </Card>
      ) : working ? (
        <Card style={styles.working} testID="import-working">
          <ActivityIndicator size="large" color={theme.colors.brand[600]} />
          <AppText variant="bodyStrong">Validando filas…</AppText>
          <AppText variant="caption" style={styles.center}>
            No cierres esta pantalla. Con muchas filas puede tardar un poco.
          </AppText>
        </Card>
      ) : (
        <>
          {phase.name === "rejected" ? (
            <Card style={styles.gap} testID="import-rejected">
              <Banner variant="danger" title="No se importó ningún producto">
                {`${phase.job.error_count === 1 ? "Hay 1 problema." : `Hay ${phase.job.error_count} problemas.`} La fila es la de la planilla (la 1 son los títulos).`}
              </Banner>
              {phase.job.errors.slice(0, 50).map((error, index) => (
                <View key={`${error.row}-${error.field}-${index}`} style={styles.errorRow} testID="import-error">
                  <AppText variant="label" tone="strong">
                    {spreadsheetRow(error.row) ? `Fila ${spreadsheetRow(error.row)}` : "Archivo"}
                    {error.field ? ` · ${error.field}` : ""}
                  </AppText>
                  <AppText variant="body">{error.message}</AppText>
                </View>
              ))}
              {phase.job.errors.length > 50 ? <AppText variant="caption">Y {phase.job.errors.length - 50} más: compártelos para verlos todos.</AppText> : null}
              <Button
                title="Compartir los errores"
                variant="secondary"
                onPress={() => void share(importErrorsCsv(phase.job.errors), "errores-importacion.csv", "Errores de la importación")}
                testID="import-share-errors"
              />
            </Card>
          ) : null}
          {phase.name === "failed" ? <Banner variant="danger">{phase.message}</Banner> : null}

          <Card style={styles.gap}>
            <AppText variant="heading">1. Arma la planilla</AppText>
            <AppText variant="body">
              Columnas obligatorias: <AppText variant="bodyStrong">name, price, stock</AppText>. Opcionales: category, sku, unit, min_stock, cost_price, qr_code, photo_url, vence, aviso_dias.
            </AppText>
            <AppText variant="caption">
              {fmt.locale.currencyDecimals === 0 ? "Precio en números enteros (1250)." : "Precio con punto (7.50)."} vence como 31/12/2026. Si la categoría existe, el SKU se arma solo. Guarda el archivo como CSV.
            </AppText>
            <Button
              title="Compartir la plantilla"
              variant="secondary"
              onPress={() => void share(importTemplateCsv(new Date(), fmt.locale.currencyDecimals), "plantilla-productos.csv", "Plantilla de productos")}
              testID="import-template"
            />
          </Card>

          <Card style={styles.gap}>
            <AppText variant="heading">2. Elige el archivo</AppText>
            {file ? (
              <View style={styles.file} testID="import-file">
                <FileSpreadsheet size={22} color={theme.colors.brand[600]} />
                <View style={styles.flex}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {file.name}
                  </AppText>
                  <AppText variant="caption">{file.rows === 1 ? "1 producto" : `${file.rows.toLocaleString("es-BO")} productos`}</AppText>
                </View>
              </View>
            ) : (
              <AppText variant="caption">.csv · hasta 5 MB · hasta 5.000 filas. Desde Archivos, Drive o Descargas.</AppText>
            )}
            {fileError ? (
              <AppText variant="caption" tone="danger" testID="import-file-error">
                {fileError}
              </AppText>
            ) : null}
            <Button title={file ? "Elegir otro archivo" : "Elegir archivo"} variant="secondary" onPress={() => void choose()} testID="import-choose" />
          </Card>

          <Button
            title={file ? (file.rows === 1 ? "Importar 1 producto" : `Importar ${file.rows.toLocaleString("es-BO")} productos`) : "Importar"}
            onPress={() => void start()}
            disabled={!file || online === false}
            testID="import-start"
          />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space.lg, gap: theme.space.md, paddingBottom: theme.space.xxl },
  gap: { gap: theme.space.md },
  working: { alignItems: "center", gap: theme.space.md, paddingVertical: theme.space.xxl },
  center: { textAlign: "center" },
  errorRow: { gap: 2, paddingVertical: theme.space.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.app.border },
  file: { flexDirection: "row", alignItems: "center", gap: theme.space.md },
  flex: { flex: 1 },
});
