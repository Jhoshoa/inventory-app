/**
 * Enlaces que abren la app. La vuelta de Google (`…/auth/callback?code=…`) la recibe
 * `loginWithGoogle` (expo-web-browser); aquí solo se evita que el router busque esa pantalla,
 * que no existe, y se queda en Entrar.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  if (path.includes("auth/callback")) return "/entrar";
  return path;
}
