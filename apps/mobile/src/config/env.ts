import Constants from "expo-constants";
import { Platform } from "react-native";

const trim = (url: string) => url.replace(/\/+$/, "");

/** API del backend. Sin .env se usa el backend local visto desde el emulador de Android. */
export const API_URL = trim(process.env.EXPO_PUBLIC_API_URL || "http://10.0.2.2:8001");
export const WEB_URL = trim(process.env.EXPO_PUBLIC_WEB_URL || "http://10.0.2.2:3010");

/** Versión de esta app (no la de Expo Go): la usa el backend para pedir actualizar (B1). */
export const APP_VERSION = Constants.expoConfig?.version ?? "0.0.0";
export const CLIENT_PLATFORM = Platform.OS === "ios" ? "ios" : "android";

/** Id de la app en Google Play (no cambia nunca, aunque cambie el nombre o el dominio). */
export const ANDROID_PACKAGE = Constants.expoConfig?.android?.package ?? "digital.tutiendamiga.app";
