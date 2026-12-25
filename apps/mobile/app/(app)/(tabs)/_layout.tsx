import { Tabs } from "expo-router";
import { Boxes, House, Menu } from "lucide-react-native";
import { theme } from "@/ui";

/** Pestañas: solo lo que ya funciona (Vender y Ventas llegan en la próxima tanda). */
export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.brand[600],
        tabBarInactiveTintColor: theme.colors.text.muted,
        tabBarLabelStyle: { fontFamily: theme.fonts.semibold, fontSize: 12 },
        tabBarStyle: { backgroundColor: theme.colors.app.surface, borderTopColor: theme.colors.app.border },
        sceneStyle: { backgroundColor: theme.colors.app.background },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Inicio", tabBarIcon: ({ color, size }) => <House color={color} size={size} /> }} />
      <Tabs.Screen name="productos" options={{ title: "Productos", tabBarIcon: ({ color, size }) => <Boxes color={color} size={size} /> }} />
      <Tabs.Screen name="mas" options={{ title: "Más", tabBarIcon: ({ color, size }) => <Menu color={color} size={size} /> }} />
    </Tabs>
  );
}
