import { useIndicatorLoop, type IndicatorLoop } from "@/components/indicator-motion/loop.web";
import { View } from "react-native";
import { motionKeyframes, type MotionKind } from "./motion";
import type { MotionLayerProps } from "./motion-layer";

function createLoop(kind: MotionKind): IndicatorLoop {
  const { frames, timing } = motionKeyframes(kind);
  return { keyframes: frames, durationMs: Number(timing.duration), phase: "shared" };
}
const loops = {
  "spin-a": createLoop("spin-a"),
  "spin-b": createLoop("spin-b"),
  wobble: createLoop("wobble"),
  halo: createLoop("halo"),
};

/** Browser-timeline motion, without a JavaScript frame loop or per-instance timers. */
export function MotionLayer({ kind, active, children, style }: MotionLayerProps) {
  const ref = useIndicatorLoop(active ? loops[kind] : null);
  return (
    <View ref={ref} style={style}>
      {children}
    </View>
  );
}
