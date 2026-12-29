import type { ComponentProps } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Tabs } from "expo-router";
import { Boxes, House, Menu, ReceiptText, ShoppingCart, type LucideIcon } from "lucide-react-native";
import { usePendingOrders } from "@/data/queries/orders";
import { AppText, theme } from "@/ui";

export type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];

/** Orden y textos de la barra: los mismos que la web en el celular (MobileTabBar, tablero P00). */
export const TAB_ITEMS: Record<string, { label: string; icon: LucideIcon }> = {
  index: { label: "Inicio", icon: House },
  productos: { label: "Productos", icon: Boxes },
  vender: { label: "Vender", icon: ShoppingCart },
  ventas: { label: "Ventas", icon: ReceiptText },
  mas: { label: "Más", icon: Menu },
};

/** Cuánto sobresale Vender por encima de la barra: las barras fijas de abajo dejan ese lugar. */
export const SELL_BUTTON_RISE = 24;

export function badgeText(count: number | null | undefined): string | null {
  if (!count || count < 1) return null;
  return count > 99 ? "99+" : String(count);
}

/**
 * Barra de abajo como la de la web: Vender al centro, grande y elevado; la pestaña actual
 * lleva fondo detrás del ícono (no solo color) y Más muestra los pedidos sin responder.
 */
export function TabBar({ state, emitter, navigateToTab, insets }: TabBarProps) {
  const orders = usePendingOrders();
  const pending = badgeText(orders.data);

  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) + 4 }]} accessibilityRole="tablist">
      {state.routes.map((route, index) => {
        const item = TAB_ITEMS[route.name];
        if (!item) return null;
        const focused = state.index === index;
        const onPress = () => {
          const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        };
        const common = {
          onPress,
          onLongPress: () => emitter.emit({ type: "tabLongPress", target: route.key }),
          accessibilityRole: "tab" as const,
          accessibilityState: { selected: focused },
          testID: `tab-${route.name}`,
        };
        const Icon = item.icon;

        if (route.name === "vender") {
          return (
            <Pressable key={route.key} {...common} accessibilityLabel="Vender" style={styles.tab}>
              <View style={[styles.sell, focused && styles.sellFocused]}>
                <Icon color={theme.colors.text.inverse} size={26} />
              </View>
              <AppText style={styles.sellLabel}>{item.label}</AppText>
            </Pressable>
          );
        }

        const color = focused ? theme.colors.brand[700] : theme.colors.text.muted;
        const showBadge = route.name === "mas" && pending;
        return (
          <Pressable
            key={route.key}
            {...common}
            accessibilityLabel={showBadge ? `${item.label}, ${pending} pedidos sin responder` : item.label}
            style={styles.tab}
          >
            <View style={[styles.pill, focused && styles.pillFocused]}>
              <Icon color={color} size={22} />
              {showBadge ? (
                <View style={styles.badge} testID="tab-mas-badge">
                  <AppText style={styles.badgeText}>{pending}</AppText>
                </View>
              ) : null}
            </View>
            <AppText style={[styles.label, { color, fontFamily: focused ? theme.fonts.bold : theme.fonts.semibold }]}>
              {item.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "flex-end",
    backgroundColor: theme.colors.app.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.app.border,
    paddingHorizontal: 6,
    paddingTop: 6,
  },
  tab: { flex: 1, minHeight: 52, alignItems: "center", justifyContent: "flex-end", gap: 3 },
  pill: { width: 60, height: 32, borderRadius: theme.radius.pill, alignItems: "center", justifyContent: "center" },
  pillFocused: { backgroundColor: theme.colors.brand[100] },
  label: { fontSize: 11 },
  sell: {
    marginTop: -SELL_BUTTON_RISE,
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.brand[700],
    shadowColor: theme.colors.brand[700],
    shadowOpacity: 0.35,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  sellFocused: { borderWidth: 4, borderColor: theme.colors.brand[100] },
  sellLabel: { fontSize: 11, fontFamily: theme.fonts.bold, color: theme.colors.text.strong },
  badge: {
    position: "absolute",
    top: -4,
    right: 6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: theme.colors.app.surface,
    backgroundColor: theme.colors.status.danger,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { fontSize: 10, lineHeight: 12, fontFamily: theme.fonts.extrabold, color: theme.colors.text.inverse },
});
