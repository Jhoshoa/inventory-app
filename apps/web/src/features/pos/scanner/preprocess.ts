/**
 * Prepara un cuadro de la cámara para que el decodificador lo lea mejor. Trabaja sobre una
 * copia (el canvas del recorte): la cámara y lo que se ve en pantalla no cambian.
 */

/**
 * Como un lector con luz roja: usa solo el canal rojo y estira el contraste.
 *
 * Con luz roja las barras azules, verdes o negras se ven oscuras y el fondo blanco claro, así
 * que un código azul (que en gris queda pálido) pasa a tener buen contraste. El estiramiento
 * lleva lo más oscuro a negro y lo más claro a blanco, ignorando el 2 % de los extremos
 * (brillos del plástico, sombras), para que un código con poca luz también se lea.
 */
export function redChannelContrast(image: { data: Uint8ClampedArray; width: number; height: number }): void {
  const { data } = image;
  const histogram = new Uint32Array(256);
  const pixels = data.length / 4;
  for (let i = 0; i < data.length; i += 4) histogram[data[i]] += 1;

  const cut = Math.floor(pixels * 0.02);
  let low = 0;
  for (let seen = 0; low < 255 && seen + histogram[low] <= cut; low += 1) seen += histogram[low];
  let high = 255;
  for (let seen = 0; high > 0 && seen + histogram[high] <= cut; high -= 1) seen += histogram[high];
  const range = Math.max(high - low, 1);

  const lookup = new Uint8ClampedArray(256);
  for (let value = 0; value < 256; value += 1) lookup[value] = ((value - low) * 255) / range;

  for (let i = 0; i < data.length; i += 4) {
    const value = lookup[data[i]];
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
  }
}

/**
 * El recorte del cuadro a decodificar: el centro (donde está el marco) y a lo sumo
 * `maxSide` píxeles de lado, así cada intento procesa poco aunque la cámara dé mucha
 * resolución.
 */
export function centerCrop(videoWidth: number, videoHeight: number, fraction: number, maxSide: number) {
  const side = Math.min(videoWidth, videoHeight) * fraction;
  const width = Math.min(videoWidth, side * 1.4);
  const height = side;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    sx: Math.round((videoWidth - width) / 2),
    sy: Math.round((videoHeight - height) / 2),
    sw: Math.round(width),
    sh: Math.round(height),
    dw: Math.round(width * scale),
    dh: Math.round(height * scale),
  };
}
