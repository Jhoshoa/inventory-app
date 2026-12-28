import type { StoreLocaleSettings } from "@inventory/core/settings";
import { useMemo, useState } from "react";
import { useStoreLocale, useUpdateStoreLocale } from "@/data/queries/store";
import { AppText, Banner, Button, Card, Chip, ChipRow, EmptyState } from "@/ui";
import { ReadOnlyNotice, SettingsGate, SettingsLoading, SettingsScroll, settingsStyles, useCanSave } from "./common";

/** "Bs 1.250,00": cómo se verá un monto con esa moneda y ese país (igual que la web). */
export function sampleAmount(locale: string, currency: string) {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(1250);
  } catch {
    return `${currency} 1250`;
  }
}

/** "America/La_Paz" → "La Paz". */
export function timezoneCity(timezone: string) {
  return timezone.split("/").pop()!.replace(/_/g, " ");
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

export function StoreLocaleForm({ settings }: { settings: StoreLocaleSettings }) {
  const save = useUpdateStoreLocale();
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
          <Banner variant="info">La moneda quedó fija al abrir la primera caja: las ventas ya registradas se leerían en otra moneda.</Banner>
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
          <Banner variant="info">Cierra la caja antes de cambiar la zona horaria.</Banner>
        ) : (
          <>
            <AppText variant="caption">Marca cuándo empieza y termina el día para ventas, cierres y reportes.</AppText>
            <ChipRow label="Zona horaria" radio>
              {option.timezones.map((zone) => (
                <Chip
                  key={zone}
                  radio
                  label={timezoneCity(zone)}
                  active={zone === timezone}
                  onPress={() => {
                    setTimezone(zone);
                    setSaved(false);
                  }}
                  testID={`locale-timezone-${zone}`}
                />
              ))}
            </ChipRow>
            {timezone !== settings.timezone ? <AppText variant="caption">Al cambiar la zona, las ventas de días anteriores pueden pasar a otro día en los reportes.</AppText> : null}
          </>
        )}
      </Card>
      <Card style={settingsStyles.gap}>
        <AppText variant="label">Así se verá un monto</AppText>
        <AppText variant="money" testID="locale-sample">
          {sampleAmount(option.locale, currency)}
        </AppText>
      </Card>
      {save.error ? <Banner variant="danger">{save.error.message || "No se pudo guardar. Revisa tu conexión."}</Banner> : null}
      {saved ? <Banner variant="success">Guardado. Los montos ya se ven con el formato nuevo.</Banner> : null}
      <Button
        title="Guardar"
        onPress={() => save.mutate({ country, currency, timezone }, { onSuccess: () => setSaved(true) })}
        loading={save.isPending}
        disabled={!canSave || !dirty}
        testID="locale-save"
      />
    </SettingsScroll>
  );
}
