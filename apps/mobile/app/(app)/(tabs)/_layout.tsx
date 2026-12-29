import { Tabs } from "expo-router";
import { TabBar } from "@/features/navigation/TabBar";
import { theme } from "@/ui";

/**
 * Pestañas en el orden de la web en el celular: Inicio · Productos · Vender · Ventas · Más.
 * Vender va al centro y destacado (ver TabBar).
 */
export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: theme.colors.app.background } }}
    >
      <Tabs.Screen name="index" options={{ title: "Inicio" }} />
      <Tabs.Screen name="productos" options={{ title: "Productos" }} />
      <Tabs.Screen name="vender" options={{ title: "Vender" }} />
      <Tabs.Screen name="ventas" options={{ title: "Ventas" }} />
      <Tabs.Screen name="mas" options={{ title: "Más" }} />
    </Tabs>
  );
}
