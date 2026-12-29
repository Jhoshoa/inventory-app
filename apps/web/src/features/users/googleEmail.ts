/**
 * ¿Ese correo puede ser una cuenta de Google? Para mostrar "Continuar con Google" en la
 * invitación, donde ya sabemos el correo.
 *
 * Se oculta solo cuando seguro que no: Hotmail, Outlook, Yahoo, iCloud… nunca son de Google.
 * Gmail sí, y un correo de empresa también puede serlo (Google Workspace), así que se muestra.
 */
const NOT_GOOGLE = [
  /^(hotmail|outlook|live|msn|windowslive)\.[a-z.]+$/,
  /^(yahoo|ymail|rocketmail)\.[a-z.]+$/,
  /^(icloud|me|mac)\.com$/,
  /^(aol|aim)\.com$/,
  /^(proton\.me|protonmail\.(com|ch)|pm\.me)$/,
  /^(gmx|web)\.[a-z.]+$/,
  /^(zoho|mail|yandex|mail\.ru)\.[a-z.]+$/,
];

export function mayUseGoogle(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  if (!domain) return false;
  return !NOT_GOOGLE.some((pattern) => pattern.test(domain));
}
