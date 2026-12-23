import { startVisualMockBackend } from "./visual-fixtures";

/**
 * Un solo backend falso (puerto 8001, el API_URL del servidor de Next) para toda la
 * corrida: si cada archivo levantaba el suyo, dos workers chocaban por el puerto.
 */
export default async function globalSetup() {
  const backend = await startVisualMockBackend();
  return () => backend.close();
}
