import { useRouter, type Href } from "expo-router";
import { Globe2, Percent, Store, Storefront } from "@/features/store-settings/icons";
import { Card, ListRow, theme } from "@/ui";
import { SettingsGate, SettingsScroll } from "./common";

interface Section {
  href: Href;
  title: string;
  subtitle: string;
  icon: (color: string) => React.ReactNode;
  testID: string;
}

/** Ajustes de la tienda (antes se abrían en la web). Cada fase suma sus secciones aquí. */
export const STORE_SECTIONS: Section[] = [
  { href: "/ajustes/tienda", title: "Datos de la tienda", subtitle: "Nombre, dirección y teléfono", icon: (c) => <Store size={20} color={c} />, testID: "settings-store" },
  { href: "/ajustes/vitrina", title: "Vitrina", subtitle: "Link, horario y destacados", icon: (c) => <Storefront size={20} color={c} />, testID: "settings-storefront" },
  { href: "/ajustes/pais", title: "País y moneda", subtitle: "Moneda, formatos y zona horaria", icon: (c) => <Globe2 size={20} color={c} />, testID: "settings-locale" },
  { href: "/ajustes/precios", title: "Precios y descuentos", subtitle: "Tipos de descuento y topes", icon: (c) => <Percent size={20} color={c} />, testID: "settings-discounts" },
];

export function SettingsHomeScreen() {
  const router = useRouter();
  return (
    <SettingsGate>
      <SettingsScroll>
        <Card padded={false}>
          {STORE_SECTIONS.map((section) => (
            <ListRow
              key={section.testID}
              left={section.icon(theme.colors.brand[600])}
              title={section.title}
              subtitle={section.subtitle}
              onPress={() => router.push(section.href)}
              testID={section.testID}
            />
          ))}
        </Card>
      </SettingsScroll>
    </SettingsGate>
  );
}
