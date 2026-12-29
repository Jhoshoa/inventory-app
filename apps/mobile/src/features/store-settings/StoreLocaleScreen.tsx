import type { StoreLocaleSettings } from "@inventory/core/settings";
import { timezoneText } from "@inventory/core/settings/sections";
import { Lock } from "lucide-react-native";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useStoreLocale, useUpdateStoreLocale } from "@/data/queries/store";
import { AppText, Banner, Button, Card, Chip, ChipRow, EmptyState, theme } from "@/ui";
import { ReadOnlyNotice, SettingsGate, SettingsIntro, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "./common";

/** "Bs 1.250,00": cómo se verá un monto con esa moneda y ese país (igual que la web). */
export function sampleAmount(locale: string, currency: string) {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(1250);
  } catch {
    return `${currency} 1250`;
  }
}

/** "21:15": la hora de ahora en esa zona (igual que la web). */
export function timeIn(timezone: string, now = new Date()) {
  try {
    return new Intl.DateTimeFormat("es", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  } catch {
    return "";
  }
}

/** País y moneda (plan Internacional I1). La API bloquea la moneda tras la primera caja y la zona con la caja abierta. */
export function StoreLocaleScreen() {
  return (
    <SettingsGate>
      <Loader />
    </SettingsGate>
  );
}

function Loader() {
  const locale = useStoreLocale();
  if (locale.isPending) return <SettingsLoading />;
  if (!locale.data) return <EmptyState title="No se pudo cargar" body={locale.error?.message ?? "Intenta de nuevo."} actionLabel="Reintentar" onAction={() => void locale.refetch()} />;
  return <StoreLocaleForm settings={locale.data} />;
}

export function StoreLocaleForm({ settings: initial }: { settings: StoreLocaleSettings }) {
  const save = useUpdateStoreLocale();
  // Lo guardado: después de guardar, lo que devolvió la API (así "Descartar" vuelve a eso).
  const [settings, setSettings] = useState(initial);
  const canSave = useCanSave();
  const [country, setCountry] = useState(settings.country);
  const [currency, setCurrency] = useState(settings.currency);
  const [timezone, setTimezone] = useState(settings.timezone);
  const [saved, setSaved] = useState(false);
  const option = useMemo(() => settings.countries.find((item) => item.code === country) ?? settings.countries[0], [settings.countries, country]);
  const currencyName = (code: string) => settings.currencies.find((item) => item.code === code)?.name ?? code;
  const countryChoices = settings.currency_locked ? settings.countries.filter((item) => item.currencies.includes(settings.currency)) : settings.countries;
  const dirty = country !== settings.country || currency !== settings.currency || timezone !== settings.timezone;

  function chooseCountry(code: string) {
    const next = settings.countries.find((item) => item.code === code);
    if (!next) return;
    setSaved(false);
    setCountry(code);
    // Lo que no le sirva al país nuevo vuelve a lo suyo.
    setCurrency((current) => (settings.currency_locked ? settings.currency : next.currencies.includes(current) ? current : next.currency));
    setTimezone((current) => (next.timezones.includes(current) ? current : next.timezones[0]));
  }

  return (
    <SettingsScroll>
      <SettingsIntro>Con qué moneda cobras y en qué hora trabaja tu negocio.</SettingsIntro>
      <ReadOnlyNotice />
      <Card style={settingsStyles.gap}>
        <AppText variant="heading">País</AppText>
        <AppText variant="caption">Define el formato de los números y sugiere la moneda y la zona horaria.</AppText>
        <ChipRow label="País" radio>
          {countryChoices.map((item) => (
            <Chip key={item.code} radio label={item.name} active={item.code === country} onPress={() => chooseCountry(item.code)} testID={`locale-country-${item.code}`} />
          ))}
        </ChipRow>
      </Card>
      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Moneda</AppText>
        {settings.currency_locked ? (
          <>
            <View style={styles.locked}>
              <Lock size={16} color={theme.colors.text.muted} />
              <AppText variant="bodyStrong" testID="locale-currency-locked">
                {currencyName(settings.currency)} ({settings.currency})
              </AppText>
            </View>
            <Banner variant="info">La moneda quedó fija al abrir la primera caja: las ventas ya registradas se leerían en otra moneda.</Banner>
          </>
        ) : (
          <>
            <AppText variant="caption">Queda fija al abrir la primera caja. Los precios ya cargados no se convierten.</AppText>
            <ChipRow label="Moneda" radio>
              {option.currencies.map((code) => (
                <Chip
                  key={code}
                  radio
                  label={`${currencyName(code)} (${code})`}
                  active={code === currency}
                  onPress={() => {
                    setCurrency(code);
                    setSaved(false);
                  }}
                  testID={`locale-currency-${code}`}
                />
              ))}
            </ChipRow>
          </>
        )}
      </Card>
      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Zona horaria</AppText>
        {settings.timezone_locked ? (
          <>
            <View style={styles.locked}>
              <Lock size={16} color={theme.colors.text.muted} />
              <AppText variant="bodyStrong">{timezoneText(settings.timezone)}</AppText>
            </View>
            <Banner variant="info">Cierra la caja antes de cambiar la zona horaria.</Banner>
          </>
        ) : (
          <>
            <AppText variant="caption">Marca cuándo empieza y termina el día para ventas, cierres y reportes.</AppText>
            <ChipRow label="Zona horaria" radio>
              {option.timezones.map((zone) => (
                <Chip
                  key={zone}
                  radio
                  label={timezoneText(zone)}
                  active={zone === timezone}
                  onPress={() => {
                    setTimezone(zone);
                    setSaved(false);
                  }}
                  testID={`locale-timezone-${zone}`}
                />
              ))}
            </ChipRow>
            {timezone !== settings.timezone ? (
              <Banner variant="warning">Al cambiar la zona, las ventas de días anteriores pueden pasar a otro día en los reportes.</Banner>
            ) : null}
          </>
        )}
      </Card>
      <Card style={settingsStyles.gap}>
        <AppText variant="heading">Así se verá</AppText>
        <View style={styles.samples}>
          <View style={styles.flex}>
            <AppText variant="caption">Un monto</AppText>
            <AppText variant="heading" testID="locale-sample">
              {sampleAmount(option.locale, currency)}
            </AppText>
          </View>
          <View style={styles.flex}>
            <AppText variant="caption">Hora en tu negocio</AppText>
            <AppText variant="heading" testID="locale-time">
              {timeIn(timezone) || "—"}
            </AppText>
          </View>
        </View>
      </Card>
      {save.error ? <Banner variant="danger">{save.error.message || "No se pudo guardar. Revisa tu conexión."}</Banner> : null}
      {saved ? <Banner variant="success">Guardado. Los montos ya se ven con el formato nuevo.</Banner> : null}
      <View style={styles.actions}>
        {dirty ? (
          <Button
            title="Descartar"
            variant="secondary"
            disabled={save.isPending}
            onPress={() => {
              setCountry(settings.country);
              setCurrency(settings.currency);
              setTimezone(settings.timezone);
            }}
            style={styles.flex}
            testID="locale-discard"
          />
        ) : null}
        <Button
          title="Guardar"
          onPress={() =>
            save.mutate(
              { country, currency, timezone },
              {
                onSuccess: (fresh) => {
                  setSettings(fresh);
                  setCountry(fresh.country);
                  setCurrency(fresh.currency);
                  setTimezone(fresh.timezone);
                  setSaved(true);
                },
              },
            )
          }
          loading={save.isPending}
          disabled={!canSave || !dirty}
          style={styles.flex}
          testID="locale-save"
        />
      </View>
    </SettingsScroll>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  locked: { flexDirection: "row", alignItems: "center", gap: theme.space.sm },
  samples: { flexDirection: "row", gap: theme.space.md },
  actions: { flexDirection: "row", gap: theme.space.sm },
});
