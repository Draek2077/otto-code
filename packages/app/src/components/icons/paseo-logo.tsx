import Svg, { Circle, Line } from "react-native-svg";
import { withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";

const foregroundColorMapping = (theme: Theme) => ({
  color: theme.colors.foreground,
});

export interface PaseoLogoProps {
  size?: number;
  color?: string;
}

export interface PaseoLockupProps {
  height?: number;
  color?: string;
}

// OTTO(identity): keep both upstream mark entry points on the Otto artwork.
function PaseoLogoMark({ size = 64, color }: PaseoLogoProps) {
  const fill = color ?? "currentColor";
  return (
    <Svg width={size} height={size} viewBox="0 0 512 512" fill="none">
      <Circle cx={114.72778} cy={280} r={70} stroke={fill} strokeWidth={28} />
      <Circle cx={397.27271} cy={280} r={70} stroke={fill} strokeWidth={28} />
      <Line x1={155.08434} y1={162} x2={251.08434} y2={162} stroke={fill} strokeWidth={28} />
      <Line x1={216} y1={162} x2={216} y2={364} stroke={fill} strokeWidth={28} />
      <Line x1={260.91559} y1={162} x2={356.91559} y2={162} stroke={fill} strokeWidth={28} />
      <Line x1={296} y1={162} x2={296} y2={364} stroke={fill} strokeWidth={28} />
      <Circle cx={114.72778} cy={280} r={22} fill={fill} />
      <Circle cx={397.27271} cy={280} r={22} fill={fill} />
    </Svg>
  );
}

function PaseoLockupMark({ height = 22, color }: PaseoLockupProps) {
  return <PaseoLogoMark size={height} color={color} />;
}

const ThemedPaseoLogo = withUnistyles(PaseoLogoMark, foregroundColorMapping);

const ThemedPaseoLockup = withUnistyles(PaseoLockupMark, foregroundColorMapping);

export function PaseoLogo({ size = 64, color }: PaseoLogoProps) {
  if (color !== undefined) {
    return <PaseoLogoMark size={size} color={color} />;
  }
  return <ThemedPaseoLogo size={size} />;
}

export function PaseoLockup({ height = 22, color }: PaseoLockupProps) {
  if (color !== undefined) {
    return <PaseoLockupMark height={height} color={color} />;
  }
  return <ThemedPaseoLockup height={height} />;
}
