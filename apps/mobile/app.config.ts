import type { ConfigContext, ExpoConfig } from "expo/config";

// Configuración de la app (plan móvil M0). Los valores que cambian por ambiente llegan por
// variables EXPO_PUBLIC_* (ver .env.example): nunca secretos, todo esto queda en el bundle.
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Tu Tiendamiga",
  slug: "inventory-app",
  version: "0.1.0",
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
    adaptiveIcon: { backgroundColor: "#2a59de" },
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-sqlite",
    "expo-font",
    "expo-web-browser",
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
    ["expo-splash-screen", { backgroundColor: "#f7f8fa" }],
  ],
  experiments: { typedRoutes: true },
});
