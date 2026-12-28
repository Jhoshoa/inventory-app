import eas from "../../eas.json";
import app from "../../app.json";
import pkg from "../../package.json";

describe("eas.json", () => {
  it("preview es un APK y production un AAB, los dos contra la API https de producción", () => {
    expect(eas.build.preview.android.buildType).toBe("apk");
    expect(eas.build.production.android.buildType).toBe("app-bundle");
    for (const profile of [eas.build.preview, eas.build.production]) expect(profile.extends).toBe("base");
    expect(eas.build.base.env.EXPO_PUBLIC_API_URL).toBe("https://api.tutiendamiga.digital");
    expect(eas.build.base.env.EXPO_PUBLIC_WEB_URL).toMatch(/^https:\/\//);
  });

  it("el versionCode lo lleva EAS y sube en cada build (Android no instala uno igual o menor)", () => {
    expect(eas.cli.appVersionSource).toBe("remote");
    expect(eas.build.preview.autoIncrement).toBe(true);
    expect(eas.build.production.autoIncrement).toBe(true);
  });

  it("cada perfil tiene su canal de EAS Update y el APK de prueba compila solo arm64", () => {
    expect(eas.build.preview.channel).toBe("preview");
    expect(eas.build.production.channel).toBe("production");
    expect(eas.build.preview.env.ORG_GRADLE_PROJECT_reactNativeArchitectures).toBe("arm64-v8a");
    // Play entrega a cada teléfono su parte: el AAB lleva también los de 32 bits.
    expect(eas.build.production.env.ORG_GRADLE_PROJECT_reactNativeArchitectures).toBe("armeabi-v7a,arm64-v8a");
  });

  it("los scripts de update mandan la misma API que el build (si no, la app apuntaría al backend local)", () => {
    for (const channel of ["preview", "production"] as const) {
      const script = pkg.scripts[`update:${channel}`];
      expect(script).toContain(`EAS_BUILD_PROFILE=${channel}`);
      expect(script).toContain(`EXPO_PUBLIC_API_URL=${eas.build.base.env.EXPO_PUBLIC_API_URL}`);
      expect(script).toContain(`EXPO_PUBLIC_WEB_URL=${eas.build.base.env.EXPO_PUBLIC_WEB_URL}`);
      expect(script).toContain(`--channel ${channel}`);
    }
  });

  it("app.json tiene el proyecto de EAS", () => {
    expect(app.extra.eas.projectId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
