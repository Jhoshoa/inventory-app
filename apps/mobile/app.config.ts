import type { ConfigContext, ExpoConfig } from "expo/config";

// Builds de EAS (eas.json): el perfil llega en EAS_BUILD_PROFILE. Un APK o AAB sin la API de
// producción no sirve (apuntaría a 10.0.2.2, el backend local): se corta el build aquí.
const profile = process.env.EAS_BUILD_PROFILE;
const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? "";
if ((profile === "preview" || profile === "production") && !apiUrl.startsWith("https://")) {
  throw new Error(`El perfil "${profile}" necesita EXPO_PUBLIC_API_URL con https:// (está "${apiUrl || "vacío"}"). Ver eas.json.`);
}

// Configuración de la app (plan móvil M0). Los valores que cambian por ambiente llegan por
// variables EXPO_PUBLIC_* (ver .env.example): nunca secretos, todo esto queda en el bundle.
// EAS Update: arreglos de JS sin APK nuevo. "fingerprint" calcula la versión del lado nativo
// (librerías, permisos, íconos): una actualización solo baja a los APK con el mismo lado
// nativo, así nunca llega código que pida una librería que ese APK no tiene.
const projectId = "65704694-8491-4fa0-858f-04cab20c6382";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Tu Tiendamiga",
  slug: "inventory-app",
  // Lo que ve la persona. El número interno de Android (versionCode) lo sube EAS solo en
  // cada build (eas.json: appVersionSource "remote"); no se edita aquí.
  version: "0.1.0",
  // La boleta sonriente de la web (apps/web/public/icon-maskable.svg). Fuentes en assets/brand.
  icon: "./assets/icon.png",
  scheme: "tutiendamiga",
  orientation: "portrait",
  // Solo modo claro al inicio (ARQUITECTURA.md §3.9).
  userInterfaceStyle: "light",
  backgroundColor: "#f7f8fa",
  ios: {
    supportsTablet: false,
    // Decidido el 2026-12-28 (PLAN.md §12): no se puede cambiar después de publicar.
    bundleIdentifier: "digital.tutiendamiga.app",
  },
  android: {
    // Decidido el 2026-12-28 (PLAN.md §12): no se puede cambiar después de publicar.
    package: "digital.tutiendamiga.app",
    // Viene en la plantilla de React Native (para depurar); la app no dibuja sobre otras y
    // Google Play pregunta por ese permiso.
    blockedPermissions: ["android.permission.SYSTEM_ALERT_WINDOW"],
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      monochromeImage: "./assets/monochrome-icon.png",
      backgroundColor: "#FFFFFF",
    },
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-sqlite",
    "expo-font",
    "expo-web-browser",
    "expo-updates",
    // Elegir un CSV para cargar stock (F5).
    "expo-document-picker",
    // Escanear códigos en Vender (M3). Solo cámara: ni micrófono ni grabación.
    [
      "expo-camera",
      {
        cameraPermission: "La cámara se usa para escanear el código de barras de tus productos y sacarles foto.",
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    // Foto del producto (M5): sacarla o elegirla de la galería. Sin micrófono.
    [
      "expo-image-picker",
      {
        photosPermission: "Se usa para elegir la foto de un producto de tu galería.",
        cameraPermission: "La cámara se usa para escanear el código de barras de tus productos y sacarles foto.",
        microphonePermission: false,
      },
    ],
    // Elegir la fecha de vencimiento de un lote y el fin de un descuento (M5).
    "@react-native-community/datetimepicker",
    ["expo-splash-screen", { image: "./assets/splash-icon.png", imageWidth: 160, resizeMode: "contain", backgroundColor: "#f7f8fa" }],
  ],
  runtimeVersion: { policy: "fingerprint" },
  updates: {
    url: `https://u.expo.dev/${projectId}`,
    // Revisa al abrir y la baja en segundo plano: se ve la próxima vez que se abre la app
    // (no hace esperar a quien abre la app para vender).
    checkAutomatically: "ON_LOAD",
    fallbackToCacheTimeout: 0,
  },
  experiments: { typedRoutes: true },
});
