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
    // Pendiente de decidir (PLAN.md §12): no se puede cambiar después de publicar.
    bundleIdentifier: "com.inventory.app",
  },
  android: {
    // Pendiente de decidir (PLAN.md §12): no se puede cambiar después de publicar.
    package: "com.inventory.app",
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
        cameraPermission: "La cámara se usa para escanear el código de barras de tus productos al vender.",
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    ["expo-splash-screen", { backgroundColor: "#f7f8fa" }],
  ],
  experiments: { typedRoutes: true },
});
