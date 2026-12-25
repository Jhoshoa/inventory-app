"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { updateStoreLocaleAction } from "../actions";
import { timezoneText } from "../sections";
import type { StoreLocaleSettings } from "../types";
import { SettingsCard, SettingsField } from "./SettingsField";

/** "Bs 1.250,00" / "$1.250": cómo se verá un monto con esa moneda y ese país. */
export function sampleAmount(locale: string, currency: string) {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(1250);
  } catch {
    return `${currency} 1250`;
  }
}

/** "21:15": la hora de ahora en esa zona. */
export function timeIn(timezone: string, now = new Date()) {
  try {
    return new Intl.DateTimeFormat("es", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  } catch {
    return "";
  }
}

/**
 * Configuración → País y moneda (plan Internacional I1). El país sugiere moneda y zona; la
 * moneda queda fija al abrir la primera caja y la zona no se cambia con la caja abierta
 * (la API lo vuelve a revisar).
 */
export function StoreLocaleForm({ initial }: { initial: StoreLocaleSettings }) {
  const router = useRouter();
  const [settings, setSettings] = useState(initial);
  const [country, setCountry] = useState(initial.country);
  const [currency, setCurrency] = useState(initial.currency);
  const [timezone, setTimezone] = useState(initial.timezone);
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState<Date | null>(null);

  // La hora de ejemplo solo en el navegador (en el servidor daría otra y no hidrataría).
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const option = useMemo(
    () => settings.countries.find((item) => item.code === country) ?? settings.countries[0],
    [settings.countries, country],
  );
  const currencyName = (code: string) => settings.currencies.find((item) => item.code === code)?.name ?? code;
  const countryChoices = settings.currency_locked
    ? settings.countries.filter((item) => item.currencies.includes(settings.currency))
    : settings.countries;
  const dirty = country !== settings.country || currency !== settings.currency || timezone !== settings.timezone;

  function chooseCountry(code: string) {
    const next = settings.countries.find((item) => item.code === code);
    if (!next) return;
    setCountry(code);
    // Lo que no le sirva al país nuevo vuelve a lo suyo.
    setCurrency((current) => (settings.currency_locked ? settings.currency : next.currencies.includes(current) ? current : next.currency));
    setTimezone((current) => (next.timezones.includes(current) ? current : next.timezones[0]));
  }

  async function save() {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      const result = await updateStoreLocaleAction({ country, currency, timezone });
      if (result.ok) {
        setSettings(result.settings);
        setCountry(result.settings.country);
        setCurrency(result.settings.currency);
        setTimezone(result.settings.timezone);
        toast.success("Guardado");
        router.refresh();
      } else {
        toast.error(result.message);
      }
    } catch {
      toast.error("No se pudo guardar. Revisa tu conexión.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard>
        <SettingsField id="country" label="País" hint="Define el formato de los números y sugiere la moneda y la zona horaria.">
          <Select id="country" value={country} onChange={(event) => chooseCountry(event.target.value)}>
            {countryChoices.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </Select>
        </SettingsField>

        <SettingsField
          id="currency"
          label="Moneda"
          hint={settings.currency_locked ? undefined : "Queda fija al abrir la primera caja. Los precios ya cargados no se convierten."}
        >
          <Select
            id="currency"
            value={currency}
            onChange={(event) => setCurrency(event.target.value)}
            disabled={settings.currency_locked || option.currencies.length < 2}
          >
            {(settings.currency_locked ? [settings.currency] : option.currencies).map((code) => (
              <option key={code} value={code}>
                {currencyName(code)} ({code})
              </option>
            ))}
          </Select>
        </SettingsField>
        {settings.currency_locked ? (
          <Alert variant="info" className="flex items-start gap-2">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>La moneda quedó fija al abrir la primera caja: las ventas ya registradas se leerían en otra moneda.</span>
          </Alert>
        ) : null}

        <SettingsField
          id="timezone"
          label="Zona horaria"
          hint="Marca cuándo empieza y termina el día para ventas, cierres y reportes."
        >
          <Select
            id="timezone"
            value={timezone}
            onChange={(event) => setTimezone(event.target.value)}
            disabled={settings.timezone_locked || option.timezones.length < 2}
          >
            {option.timezones.map((zone) => (
              <option key={zone} value={zone}>
                {timezoneText(zone)}
              </option>
            ))}
          </Select>
        </SettingsField>
        {settings.timezone_locked ? (
          <Alert variant="info">Cierra la caja antes de cambiar la zona horaria.</Alert>
        ) : timezone !== settings.timezone ? (
          <Alert variant="warning">Al cambiar la zona, las ventas de días anteriores pueden pasar a otro día en los reportes.</Alert>
        ) : null}
      </SettingsCard>

      <SettingsCard title="Así se verá">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-text-muted">Un monto</dt>
            <dd className="text-lg font-bold text-text-strong" data-testid="sample-amount">
              {sampleAmount(option.locale, currency)}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">Hora en tu negocio</dt>
            <dd className="text-lg font-bold text-text-strong" suppressHydrationWarning>
              {now ? timeIn(timezone, now) : "—"}
            </dd>
          </div>
        </dl>
      </SettingsCard>

      <div className="flex justify-end gap-2">
        {dirty ? (
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            onClick={() => {
              setCountry(settings.country);
              setCurrency(settings.currency);
              setTimezone(settings.timezone);
            }}
          >
            Descartar
          </Button>
        ) : null}
        <Button type="button" onClick={save} disabled={!dirty || saving}>
          {saving ? "Guardando…" : "Guardar"}
        </Button>
      </div>
    </div>
  );
}
