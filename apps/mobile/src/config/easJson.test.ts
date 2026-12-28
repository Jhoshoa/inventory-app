import eas from "../../eas.json";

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
});
