import type { BlockDef, NodeRole } from "@harness/core";
import { Layers, type LucideIcon } from "lucide-react";
import { BLOCK_ICONS, blockIconFamily } from "@/lib/block-icons";
import { roleColor, roleTint } from "@/lib/roles";

function IconBadge({ icon: Icon, family, role, size }: { icon: LucideIcon; family: string; role?: NodeRole; size: number }) {
  return (
    <span
      className="pointer-events-none grid shrink-0 place-items-center rounded-md bg-sunken text-muted"
      style={{ width: size, height: size, ...(role && { color: roleColor(role), background: roleTint(role) }) }}
      aria-hidden="true"
    >
      <Icon size={Math.round(size * 0.59)} strokeWidth={1.8} data-block-icon={family} />
    </span>
  );
}

/** The icon describes the block's function; its tint describes its role. Always pair it with text. */
export function BlockGlyph({ block, size = 29 }: { block: Pick<BlockDef, "id" | "role"> | null; size?: number }) {
  const family = blockIconFamily(block?.id);
  return <IconBadge icon={BLOCK_ICONS[family]} family={family} role={block?.role} size={size} />;
}

/** A folded group is a view, not a workflow block or a block role. */
export function GroupGlyph({ size = 32 }: { size?: number }) {
  return <IconBadge icon={Layers} family="group" size={size} />;
}
