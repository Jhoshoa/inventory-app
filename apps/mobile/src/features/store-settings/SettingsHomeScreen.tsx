import { useRouter, type Href } from "expo-router";
import { BadgeCheck, Building2, Globe2, MapPin, Percent, Store, Storefront, Tag, Tags, Users } from "@/features/store-settings/icons";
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
  { href: "/ajustes/plan", title: "Plan", subtitle: "Estado, fechas e historial", icon: (c) => <BadgeCheck size={20} color={c} />, testID: "settings-plan" },
];

export const TEAM_SECTIONS: Section[] = [
  { href: "/ajustes/equipo", title: "Equipo", subtitle: "Invitar, roles y permisos del cajero", icon: (c) => <Users size={20} color={c} />, testID: "settings-team" },
  { href: "/ajustes/sucursales", title: "Sucursales", subtitle: "Agregar, editar y cómo va cada una", icon: (c) => <Building2 size={20} color={c} />, testID: "settings-branches" },
];

export const CATALOG_SECTIONS: Section[] = [
  { href: "/ajustes/categorias", title: "Categorías", subtitle: "Grupos de productos y su SKU", icon: (c) => <Tags size={20} color={c} />, testID: "settings-categories" },
  { href: "/ajustes/lugares", title: "Lugares", subtitle: "Pasillos y estantes de la tienda", icon: (c) => <MapPin size={20} color={c} />, testID: "settings-locations" },
  { href: "/ajustes/etiquetas", title: "Etiquetas", subtitle: "Con QR, para imprimir o en PDF", icon: (c) => <Tag size={20} color={c} />, testID: "settings-labels" },
];

function SectionCard({ sections }: { sections: Section[] }) {
  const router = useRouter();
  return (
    <Card padded={false}>
      {sections.map((section) => (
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
  );
}

export function SettingsHomeScreen() {
  return (
    <SettingsGate>
      <SettingsScroll>
        <SectionCard sections={STORE_SECTIONS} />
        <SectionCard sections={CATALOG_SECTIONS} />
        <SectionCard sections={TEAM_SECTIONS} />
      </SettingsScroll>
    </SettingsGate>
  );
}
