import { usePathname, useRouter } from "expo-router";
import { useContext, useEffect, useState } from "react";
import { Keyboard } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { TabBarView } from "./TabBar";
import { activeTabFor, showsStackTabBar, TAB_HREFS } from "./tabBarRoutes";

/**
 * La barra de abajo en las pantallas que se abren encima de las pestañas (Configuración,
 * Reportes, el detalle de un producto…), igual que en la web: tocar una pestaña vuelve a ella.
 * Con el teclado abierto se esconde, para no quitarle lugar a lo que se escribe.
 */
export function StackTabBar() {
  const pathname = usePathname();
  const router = useRouter();
  // Sin proveedor (tests) se toma 0.
  const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const keyboard = useKeyboardVisible();
  if (keyboard || !showsStackTabBar(pathname)) return null;
  return <TabBarView active={activeTabFor(pathname)} bottomInset={bottomInset} onSelect={(tab) => router.navigate(TAB_HREFS[tab])} />;
}

function useKeyboardVisible() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setVisible(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}
