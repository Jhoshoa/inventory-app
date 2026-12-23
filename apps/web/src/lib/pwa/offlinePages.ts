import { PAGES_CACHE } from "./runtimeCaching";

/**
 * Pantallas que se guardan en el equipo para abrirlas sin conexión.
 *
 * El service worker solo guardaba una página al abrirla con una carga completa; al
 * entrar a Vender desde el menú (navegación dentro de la app) nunca quedaba guardada, y
 * al recargar o reabrir la app sin internet salía "Sin conexión". Aquí se guarda a
 * propósito, una vez por persona cada pocas horas.
 *
 * Seguridad: solo Vender (lo mínimo para vender sin internet: Inicio, Ventas o Reportes
 * tienen totales y no se guardan). La página no lleva credenciales (las cookies de sesión
 * son httpOnly y no viajan en el HTML). Al cerrar sesión o entrar otra persona se borra
 * (deviceData.ts).
 *
 * Rendimiento: corre cuando el navegador está libre, con prioridad baja, nunca con
 * "ahorro de datos" o conexión 2G, y no se repite antes de REFRESH_MS.
 */
export const OFFLINE_PAGES = ["/dashboard/pos"] as const;

const STATE_KEY = "tiendastock-offline-pages";
export const REFRESH_MS = 6 * 60 * 60 * 1000;

interface WarmState {
  userId: string;
  at: number;
}

// Sube al borrar los datos del equipo: un guardado que ya estaba en camino no escribe
// después del borrado.
let generation = 0;

export function invalidateOfflinePages(): void {
  generation += 1;
  try {
    localStorage.removeItem(STATE_KEY);
  } catch {
    // Sin localStorage (modo privado): no hay nada que olvidar.
  }
}

function readState(): WarmState | null {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    return raw ? (JSON.parse(raw) as WarmState) : null;
  } catch {
    return null;
  }
}

function writeState(state: WarmState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // Sin localStorage: se volverá a guardar la próxima vez, no pasa nada.
  }
}

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

/** Ahorro de datos o conexión muy lenta: no se gastan datos en esto. */
export function prefersSavingData(): boolean {
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  return Boolean(connection?.saveData) || connection?.effectiveType === "slow-2g" || connection?.effectiveType === "2g";
}

function canWarm(): boolean {
  return (
    typeof window !== "undefined" &&
    "caches" in window &&
    navigator.onLine &&
    Boolean(navigator.serviceWorker?.controller) &&
    !prefersSavingData()
  );
}

/** Guarda las pantallas de OFFLINE_PAGES para `userId`. Devuelve las que guardó. */
export async function warmOfflinePages(userId: string, now = Date.now()): Promise<string[]> {
  if (!canWarm()) return [];
  const started = generation;
  const cache = await caches.open(PAGES_CACHE);
  const state = readState();
  const recent = state?.userId === userId && now - state.at < REFRESH_MS;
  const saved: string[] = [];
  let attempted = false;

  for (const path of OFFLINE_PAGES) {
    const url = new URL(path, window.location.origin).href;
    if (recent && (await cache.match(url, { ignoreVary: true }))) continue;
    attempted = true;
    let response: Response;
    try {
      response = await fetch(path, {
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "text/html" },
        // Prioridad baja: nunca compite con lo que la persona está cargando.
        priority: "low",
      } as RequestInit);
    } catch {
      continue;
    }
    // Solo la página pedida y completa: nunca una redirección (p. ej. al login si la
    // sesión venció) ni un error.
    const html = response.headers.get("content-type")?.includes("text/html");
    if (!response.ok || response.redirected || !html || new URL(response.url).pathname !== path) continue;
    if (generation !== started) return saved;
    await cache.put(url, response);
    saved.push(path);
  }

  // La fecha solo se renueva cuando de verdad se descargó: así la copia se refresca.
  if (attempted && generation === started) writeState({ userId, at: now });
  return saved;
}
