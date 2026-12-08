import { VIZ } from "../styles/tokens";

/**
 * Pose-overlay colours by body side (design/tokens.yaml `viz`): left steel blue, right
 * terracotta, centre neutral, so the two sides never read alike. Keys are segment / landmark names (`left_forearm`, `neck`, …).
 */
export const BODY_COLORS = {
  head: VIZ.center,
  torso: VIZ.center,
  leftArm: VIZ.left,
  leftLeg: VIZ.left,
  rightArm: VIZ.right,
  rightLeg: VIZ.right,
} as const;

const ARM = /^(clavicle|upper_arm|forearm|hand|shoulder|elbow|wrist)$/;
const LEG = /^(thigh|shin|foot|hip|knee|ankle|heel|toe)$/;

export function bodyColor(name: string): string {
  const side = name.startsWith("left_") ? "left" : name.startsWith("right_") ? "right" : null;
  const part = name.replace(/^(left|right)_/, "");
  if (side && ARM.test(part)) return side === "left" ? BODY_COLORS.leftArm : BODY_COLORS.rightArm;
  if (side && LEG.test(part)) return side === "left" ? BODY_COLORS.leftLeg : BODY_COLORS.rightLeg;
  if (/^(head|neck|nose|eye|ear)$/.test(part)) return BODY_COLORS.head;
  return BODY_COLORS.torso;
}
