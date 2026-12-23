import { withUnistyles } from "react-native-unistyles";
import type { LucideIcon } from "lucide-react-native";
import { ICON_SIZE, ICON_STROKE_WIDTH } from "@/styles/theme";
import { mutedIconColorMapping } from "@/components/ui/icon-color";

const Glyph = withUnistyles(function Glyph({
  icon: Icon,
  color,
}: {
  icon: LucideIcon;
  color: string;
}) {
  return <Icon size={ICON_SIZE.sm} color={color} strokeWidth={ICON_STROKE_WIDTH} />;
});

export function KnowledgeIcon({ icon }: { icon: LucideIcon }) {
  return <Glyph icon={icon} uniProps={mutedIconColorMapping} />;
}
