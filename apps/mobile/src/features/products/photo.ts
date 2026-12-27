import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import type { PhotoFile } from "@/data/queries/products";

/** Lado más largo de la foto que se sube: nítida en el catálogo y liviana por datos móviles. */
export const PHOTO_MAX_SIDE = 1200;
/** La API acepta hasta 5 MB; achicada queda muy por debajo (unos 150–400 KB). */
const JPEG_QUALITY = 0.8;

/** Tamaño final manteniendo la proporción; no agranda fotos chicas. */
export function photoTargetSize(width: number, height: number, maxSide = PHOTO_MAX_SIDE) {
  const longest = Math.max(width, height);
  if (!longest || longest <= maxSide) return null;
  // Con un solo lado, el manipulador mantiene la proporción.
  return width >= height ? { width: maxSide } : { height: maxSide };
}

export type PhotoSource = "camera" | "library";

export type PickPhotoResult =
  | { status: "ok"; photo: PhotoFile }
  | { status: "cancelled" }
  | { status: "denied"; canAskAgain: boolean };

/** Saca o elige la foto, la achica a JPEG y la deja lista para subir. */
export async function pickProductPhoto(source: PhotoSource): Promise<PickPhotoResult> {
  const permission =
    source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) return { status: "denied", canAskAgain: permission.canAskAgain };

  // Sin el recorte del selector: en Android, tras sacar la foto con la cámara y recortarla, la
  // promesa no volvía (probado en el emulador con Expo Go). La foto se sube como se sacó, achicada.
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1 };
  const result = source === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets[0]) return { status: "cancelled" };

  const asset = result.assets[0];
  const context = ImageManipulator.manipulate(asset.uri);
  const size = photoTargetSize(asset.width, asset.height);
  if (size) context.resize(size);
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG });
  return { status: "ok", photo: { uri: saved.uri, mimeType: "image/jpeg", name: "producto.jpg" } };
}
