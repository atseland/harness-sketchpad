import {
  Blocks,
  CircleHelp,
  Crosshair,
  FolderOpen,
  Frame,
  LayoutTemplate,
  Moon,
  PanelRight,
  Search,
  SquareStack,
  Sun,
  Terminal,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useEditor } from "@/store/editor";
import { useLiveSession } from "@/store/live-session";

function RailButton({
  label,
  title,
  icon: Icon,
  active,
  onClick,
}: {
  label: string;
  title?: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={title ?? label}
      onClick={onClick}
      className={cn(
        "relative grid size-9 cursor-pointer place-items-center rounded-lg text-muted transition-colors duration-100 ease-out hover:bg-raised hover:text-text focus-visible:outline-2 focus-visible:outline-accent",
        active && "bg-raised text-accent before:absolute before:-left-2 before:h-5 before:w-0.5 before:rounded-full before:bg-accent",
      )}
    >
      <Icon size={18} strokeWidth={1.75} />
    </button>
  );
}

const Divider = () => <div className="my-1 h-px w-6 bg-line" />;

/** The 52px icon rail: drawers and dialogs on demand, so the canvas keeps the viewport. */
export function Rail({ theme, onTheme, children }: { theme: "dark" | "light"; onTheme: () => void; children?: ReactNode }) {
  const leftOpen = useEditor((s) => s.leftOpen);
  const rightOpen = useEditor((s) => s.rightOpen);
  const connected = useLiveSession((s) => s.phase === "on");
  const pending = useLiveSession((s) => !!s.pending);
  const setUi = useEditor((s) => s.setUi);
  return (
    <nav
      aria-label="Workspace"
      className="absolute inset-y-0 left-0 z-20 flex w-[52px] flex-col items-center gap-1 border-r border-line bg-bg py-2.5"
    >
      <div
        className="mb-2 grid size-8 place-items-center rounded-lg bg-accent font-display text-[15px] font-semibold text-accent-ink"
        title={`Harness Sketchpad ${__APP_VERSION__}`}
      >
        ⌘
      </div>
      <RailButton label="Building blocks" icon={Blocks} active={leftOpen} onClick={() => setUi({ leftOpen: !leftOpen })} />
      <RailButton label="Templates" icon={LayoutTemplate} onClick={() => setUi({ dialog: { name: "templates" } })} />
      <RailButton label="Projects" icon={FolderOpen} onClick={() => setUi({ dialog: { name: "projects" } })} />
      <RailButton label="Search" title="Search graphs and nodes" icon={Search} onClick={() => setUi({ dialog: { name: "search" } })} />
      <RailButton
        label="Agent access"
        title={pending ? "Agent access · proposal awaiting review" : connected ? "Agent access · session open" : "Agent access"}
        icon={Terminal}
        active={connected}
        onClick={() => setUi({ dialog: { name: "agent-access" } })}
      />
      <RailButton
        label="Target"
        title="Target, packages and agents"
        icon={Crosshair}
        onClick={() => setUi({ dialog: { name: "target" } })}
      />
      <Divider />
      <RailButton
        label="New subharness"
        title="New subharness: a reusable nested graph"
        icon={SquareStack}
        onClick={() => setUi({ dialog: { name: "subharness" } })}
      />
      <RailButton label="Group" title="Group nodes in a visual layer" icon={Frame} onClick={() => setUi({ dialog: { name: "group" } })} />
      {children}
      <div className="flex-1" />
      <RailButton
        label="Inspector"
        title="Keep the inspector open, also with nothing selected"
        icon={PanelRight}
        active={rightOpen}
        onClick={() => setUi({ rightOpen: !rightOpen })}
      />
      <RailButton label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} icon={theme === "dark" ? Sun : Moon} onClick={onTheme} />
      <RailButton label="Help" title="Help and shortcuts" icon={CircleHelp} onClick={() => setUi({ dialog: { name: "help" } })} />
    </nav>
  );
}
