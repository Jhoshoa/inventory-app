import { colors, controlHeight, radius } from "@inventory/core/design-tokens";

/**
 * Tema de la app: los mismos colores y formas que el panel de la web (`.theme-app`),
 * desde @inventory/core/design-tokens. Ninguna pantalla escribe un color a mano.
 */
export const theme = {
  colors,
  radius: { ...radius, pill: 999 },
  /** Alto mínimo de botones y campos: 44 en la web; 48 acá para dedos (guía de Android). */
  controlHeight: Math.max(controlHeight, 48),
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  fonts: {
    regular: "Inter_400Regular",
    medium: "Inter_500Medium",
    semibold: "Inter_600SemiBold",
    bold: "Inter_700Bold",
    extrabold: "Inter_800ExtraBold",
    display: "ArchivoBlack_400Regular",
  },
} as const;

export type Theme = typeof theme;
