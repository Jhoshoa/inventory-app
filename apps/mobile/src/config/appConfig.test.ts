/**
 * app.config.ts: un build de EAS (preview o production) sin la API https se corta, y el
 * ícono y el esquema de Google quedan donde los busca Android.
 */
import type { ConfigContext, ExpoConfig } from "expo/config";

function load(env: Record<string, string | undefined>): ExpoConfig {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete process.env[key];
  try {
    let config!: ExpoConfig;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const make = require("../../app.config").default as (context: ConfigContext) => ExpoConfig;
      config = make({ config: {} } as ConfigContext);
    });
    return config;
  } finally {
    process.env = saved;
  }
}

describe("app.config.ts", () => {
  it("en desarrollo no pide nada", () => {
    expect(load({ EAS_BUILD_PROFILE: undefined, EXPO_PUBLIC_API_URL: undefined }).scheme).toBe("tutiendamiga");
  });

  it.each(["preview", "production"])("el perfil %s sin https:// no se puede construir", (profile) => {
    expect(() => load({ EAS_BUILD_PROFILE: profile, EXPO_PUBLIC_API_URL: undefined })).toThrow("necesita EXPO_PUBLIC_API_URL");
    expect(() => load({ EAS_BUILD_PROFILE: profile, EXPO_PUBLIC_API_URL: "http://10.0.2.2:8001" })).toThrow("https://");
  });

  it("con la API de producción arma el paquete, el ícono y el esquema de vuelta de Google", () => {
    const config = load({ EAS_BUILD_PROFILE: "preview", EXPO_PUBLIC_API_URL: "https://api.tutiendamiga.digital" });
    expect(config.android?.package).toBe("digital.tutiendamiga.app");
    expect(config.icon).toBe("./assets/icon.png");
    expect(config.android?.adaptiveIcon).toMatchObject({ foregroundImage: "./assets/adaptive-icon.png", monochromeImage: "./assets/monochrome-icon.png" });
    expect(config.android?.blockedPermissions).toContain("android.permission.SYSTEM_ALERT_WINDOW");
    expect(config.scheme).toBe("tutiendamiga");
  });

  it("EAS Update: la dirección es la del proyecto de app.json y la versión sale de lo nativo", () => {
    const config = load({ EAS_BUILD_PROFILE: "preview", EXPO_PUBLIC_API_URL: "https://api.tutiendamiga.digital" });
    const app = require("../../app.json") as { extra: { eas: { projectId: string } } };
    expect(config.updates?.url).toBe(`https://u.expo.dev/${app.extra.eas.projectId}`);
    expect(config.runtimeVersion).toEqual({ policy: "fingerprint" });
    expect(config.plugins).toEqual(expect.arrayContaining(["expo-updates", "expo-document-picker"]));
  });
});
