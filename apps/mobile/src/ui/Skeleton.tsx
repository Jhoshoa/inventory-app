import { useEffect } from "react";
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { theme } from "./theme";

/**
 * Forma gris que "respira" mientras llega la primera carga (ARQUITECTURA.md §3.7).
 * La animación corre en el hilo de la interfaz y se apaga si el sistema pide menos movimiento.
 */
export function Skeleton({ width = "100%", height = 16, radius = 6, style }: { width?: DimensionValue; height?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  const reduceMotion = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (reduceMotion) return;
    opacity.value = withRepeat(withTiming(0.45, { duration: 750 }), -1, true);
  }, [opacity, reduceMotion]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[styles.base, { width, height, borderRadius: radius }, animated, style]} />;
}

/** Varias filas de lista en carga. */
export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <View accessibilityLabel="Cargando" accessibilityRole="progressbar" style={styles.rows}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={styles.row}>
          <View style={styles.rowText}>
            <Skeleton width="70%" height={16} />
            <Skeleton width="40%" height={12} />
          </View>
          <Skeleton width={64} height={16} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  base: { backgroundColor: theme.colors.app.border },
  rows: { gap: theme.space.lg, padding: theme.space.lg },
  row: { flexDirection: "row", alignItems: "center", gap: theme.space.lg },
  rowText: { flex: 1, gap: theme.space.sm },
});
