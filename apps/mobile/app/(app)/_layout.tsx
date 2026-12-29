import { Redirect, Stack } from "expo-router";
import { View } from "react-native";
import { StackTabBar } from "@/features/navigation/StackTabBar";
import { UpdateRequiredScreen } from "@/features/settings/UpdateRequiredScreen";
import { useSyncTriggers } from "@/features/sync/useSyncTriggers";
import { useSession } from "@/session/sessionStore";
import { theme } from "@/ui";

/** Todo lo que necesita sesión. Sin sesión se vuelve a "Entrar". */
export default function AppLayout() {
  const status = useSession((state) => state.status);
  const updateRequired = useSession((state) => state.updateRequired);
  useSyncTriggers();

  if (status !== "signedIn") return <Redirect href="/entrar" />;
  if (updateRequired) return <UpdateRequiredScreen />;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.app.background }}>
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: theme.colors.app.background },
          headerTitleStyle: { fontFamily: theme.fonts.bold, color: theme.colors.text.strong },
          headerTintColor: theme.colors.brand[700],
          headerBackButtonDisplayMode: "minimal",
          contentStyle: { backgroundColor: theme.colors.app.background },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="productos/[id]" options={{ title: "Producto" }} />
        <Stack.Screen name="productos/nuevo" options={{ title: "Nuevo producto" }} />
        <Stack.Screen name="productos/importar" options={{ title: "Importar productos" }} />
        <Stack.Screen name="productos/editar/[id]" options={{ title: "Editar producto" }} />
        <Stack.Screen name="productos/stock/[id]" options={{ title: "Stock", presentation: "modal" }} />
        <Stack.Screen name="vender/cobrar" options={{ title: "Cobrar" }} />
        <Stack.Screen name="vender/escanear" options={{ headerShown: false, presentation: "fullScreenModal", animation: "slide_from_bottom" }} />
        <Stack.Screen name="ventas-por-revisar" options={{ title: "Ventas por revisar" }} />
        <Stack.Screen name="caja" options={{ title: "Caja y jornada" }} />
        <Stack.Screen name="ventas/[id]" options={{ title: "Venta" }} />
        <Stack.Screen name="reportes/index" options={{ title: "Reportes" }} />
        <Stack.Screen name="reportes/cierres" options={{ title: "Cierres de caja" }} />
        <Stack.Screen name="reportes/caja" options={{ title: "Movimientos de caja" }} />
        <Stack.Screen name="reportes/stock" options={{ title: "Movimientos de stock" }} />
        <Stack.Screen name="reportes/descargas" options={{ title: "Descargas" }} />
        <Stack.Screen name="borrar-cuenta" options={{ title: "Borrar mi cuenta" }} />
        <Stack.Screen name="ajustes/index" options={{ title: "Configuración" }} />
        <Stack.Screen name="ajustes/tienda" options={{ title: "Datos de la tienda" }} />
        <Stack.Screen name="ajustes/vitrina" options={{ title: "Catálogo público" }} />
        <Stack.Screen name="ajustes/pais" options={{ title: "País y moneda" }} />
        <Stack.Screen name="ajustes/precios" options={{ title: "Precios y descuentos" }} />
        <Stack.Screen name="ajustes/plan" options={{ title: "Plan y pagos" }} />
        <Stack.Screen name="ajustes/perfil" options={{ title: "Mi perfil" }} />
        <Stack.Screen name="ajustes/equipo/index" options={{ title: "Usuarios y permisos" }} />
        <Stack.Screen name="ajustes/equipo/invitar" options={{ title: "Invitar" }} />
        <Stack.Screen name="ajustes/equipo/[id]" options={{ title: "Sucursales de la persona" }} />
        <Stack.Screen name="ajustes/sucursales/index" options={{ title: "Sucursales" }} />
        <Stack.Screen name="ajustes/sucursales/nueva" options={{ title: "Nueva sucursal" }} />
        <Stack.Screen name="ajustes/sucursales/[id]" options={{ title: "Editar sucursal" }} />
        <Stack.Screen name="ajustes/categorias/index" options={{ title: "Categorías" }} />
        <Stack.Screen name="ajustes/categorias/nueva" options={{ title: "Nueva categoría" }} />
        <Stack.Screen name="ajustes/categorias/[id]" options={{ title: "Editar categoría" }} />
        <Stack.Screen name="ajustes/lugares/index" options={{ title: "Lugares" }} />
        <Stack.Screen name="ajustes/lugares/nuevo" options={{ title: "Nuevo lugar" }} />
        <Stack.Screen name="ajustes/lugares/[id]" options={{ title: "Editar lugar" }} />
        <Stack.Screen name="ajustes/etiquetas" options={{ title: "Etiquetas" }} />
        <Stack.Screen name="pedidos/index" options={{ title: "Pedidos" }} />
        <Stack.Screen name="pedidos/[id]" options={{ title: "Pedido" }} />
        <Stack.Screen name="transferencias/index" options={{ title: "Transferencias" }} />
        <Stack.Screen name="transferencias/[id]" options={{ title: "Transferencia" }} />
        <Stack.Screen name="transferencias/nueva" options={{ title: "Nueva transferencia" }} />
        <Stack.Screen name="transferencias/cargar" options={{ title: "Cargar por planilla" }} />
        <Stack.Screen name="transferencias/editar/[id]" options={{ title: "Editar transferencia" }} />
      </Stack>
      <StackTabBar />
    </View>
  );
}
  