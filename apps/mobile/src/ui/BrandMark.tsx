import Svg, { Circle, Path } from "react-native-svg";

/** La boleta sonriente: el mismo dibujo que el logo de la web (BrandMark) y el ícono de la app. */
export function BrandMark({ size = 56 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="3 3 42 42" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="brand-mark">
      <Path
        d="M11 5H37Q40 5 40 8V39L36 43L32 39L28 43L24 39L20 43L16 39L12 43L8 39V8Q8 5 11 5Z"
        fill="#FFE14D"
        stroke="#111111"
        strokeWidth={3}
        strokeLinejoin="round"
      />
      <Circle cx={19} cy={18} r={2.8} fill="#111111" />
      <Circle cx={29} cy={18} r={2.8} fill="#111111" />
      <Path d="M17 25Q24 31 31 25" fill="none" stroke="#111111" strokeWidth={3} strokeLinecap="round" />
    </Svg>
  );
}
