import { PAGES_CACHE } from "@/lib/pwa/runtimeCaching";
import { invalidateOfflinePages } from "@/lib/pwa/offlinePages";
import { clearOfflineStoreData, getOfflineScope, isOfflineDbOfStore, listOfflineStoreDbs, offlineDbName } from "./db";

/**
 * Datos de la tienda que quedan en el equipo (páginas guardadas y catálogo sin conexión)
 * y cuándo se borran. Importa en equipos compartidos (una computadora en el mostrador,
 * el celular de la tienda): quien entra después no debe poder ver, ni sin internet, lo
 * de la persona anterior.
 *
 * Lo único que nunca se borra son las **ventas sin enviar o por revisar**: siguen en el
 * equipo, con su negocio y su vendedor, hasta que se envían (perder una venta es peor).
 */
const LAST_USER_KEY = "tiendastock-last-user";

function readLastUser(): string | null {
  try {
    return localStorage.getItem(LAST_USER_KEY);
  } catch {
    return null;
  }
}

function writeLastUser(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(LAST_USER_KEY, userId);
    else localStorage.removeItem(LAST_USER_KEY);
  } catch {
    // Sin localStorage (modo privado): nada queda guardado entre sesiones.
  }
}

async function deletePagesCache(): Promise<void> {
  if (typeof caches === "undefined") return;
  await caches.delete(PAGES_CACHE).catch(() => false);
}

async function clearStores(dbNames: string[]): Promise<void> {
  await Promise.all(dbNames.map((name) => clearOfflineStoreData(name).catch(() => 0)));
}

/** Al cerrar sesión: borra páginas guardadas y los datos sin conexión de todos los negocios. */
export async function clearDeviceData(): Promise<void> {
  invalidateOfflinePages();
  await deletePagesCache();
  const current = getOfflineScope();
  const names = new Set(await listOfflineStoreDbs().catch(() => []));
  if (current) names.add(offlineDbName(current.storeId, current.branchId));
  await clearStores([...names]);
  writeLastUser(null);
}

/**
 * Al abrir la app: si en este equipo había entrado otra persona (sin cerrar sesión, p. ej.
 * porque venció), se borra lo suyo antes de guardar nada nuevo. Las bases de otros
 * negocios también; la del negocio actual se conserva (es el mismo catálogo).
 */
export async function forgetPreviousUser(userId: string, storeId: string | null): Promise<boolean> {
  const previous = readLastUser();
  writeLastUser(userId);
  if (!previous || previous === userId) return false;
  invalidateOfflinePages();
  await deletePagesCache();
  // Las del negocio actual se conservan (la de cada sucursal y la de antes de la 1d).
  const names = (await listOfflineStoreDbs().catch(() => [])).filter(
    (name) => !storeId || !isOfflineDbOfStore(name, storeId),
  );
  await clearStores(names);
  return true;
}

/**
 * Antes de cambiar de tienda (Fase 2): las páginas guardadas para usar sin internet son de
 * la tienda actual; sin borrarlas, sin conexión se verían en la otra. Las bases sin
 * conexión no se tocan: cada tienda tiene la suya y sus ventas sin enviar esperan ahí.
 */
export async function forgetPagesOfThisStore(): Promise<void> {
  invalidateOfflinePages();
  await deletePagesCache();
}
