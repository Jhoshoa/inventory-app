import Link from "next/link";
import { Alert } from "@/components/ui/Alert";
import { LOCALE_SETTINGS_HREF, type LocaleNotice } from "../localeNotice";

/** Inicio: "Tu negocio está en Bolivia…" hasta abrir la primera caja (sin hooks: sirve en el servidor). */
export function LocaleNoticeBanner({ notice, currencySymbol }: { notice: LocaleNotice; currencySymbol: string }) {
  return (
    <Alert variant="info" className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
      <span>
        Tu negocio está en <strong>{notice.countryName}</strong>: precios en {currencySymbol} ({notice.currency}) y hora de{" "}
        {notice.zone}. Si no es así, cámbialo antes de abrir la primera caja; después la moneda queda fija.
      </span>
      <Link href={LOCALE_SETTINGS_HREF} className="shrink-0 font-bold underline underline-offset-2">
        Cambiar país y moneda
      </Link>
    </Alert>
  );
}
