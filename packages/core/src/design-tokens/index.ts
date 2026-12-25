/**
 * Colores y formas del panel (estilo A "Mostrador", `.theme-app` en
 * apps/web/app/globals.css). La web los usa como variables CSS; el móvil, como tema.
 * apps/web/src/lib/designTokens.test.ts revisa que los dos coincidan.
 */
export const colors = {
  app: {
    background: "#f7f8fa",
    surface: "#ffffff",
    surfaceMuted: "#f9fafb",
    surfaceRaised: "#ffffff",
    border: "#e8eaef",
    borderStrong: "#d0d5dd",
  },
  text: {
    strong: "#101828",
    body: "#344054",
    muted: "#475467",
    disabled: "#98a2b3",
    inverse: "#ffffff",
  },
  focus: {
    ring: "#1f4fd8",
  },
  status: {
    success: "#067647",
    successBg: "#ecfdf3",
    successBorder: "#abefc6",
    warning: "#b54708",
    warningBg: "#fffaeb",
    warningBorder: "#fedf89",
    danger: "#b42318",
    dangerHover: "#912018",
    dangerBg: "#fef3f2",
    dangerBorder: "#fecdca",
    info: "#1f3b99",
    infoBg: "#eef4ff",
    infoBorder: "#c7d7fe",
  },
  brand: {
    "50": "#eef4ff",
    "100": "#dce6ff",
    "500": "#3b6be8",
    "600": "#2a59de",
    "700": "#1f4fd8",
    "800": "#163ba6",
  },
} as const;

/** En puntos (1rem = 16): radios y alto de los controles del panel. */
export const radius = {
  control: 12,
  card: 16,
} as const;

export const controlHeight = 44;

/** Familias de letra del panel (los archivos están en apps/web/src/fonts). */
export const fonts = {
  body: "Inter",
  display: "Archivo Black",
  heading: "Archivo",
  receipt: "JetBrains Mono",
} as const;
