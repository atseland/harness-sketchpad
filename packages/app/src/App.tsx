import { ReactFlowProvider } from "@xyflow/react";
import { X } from "lucide-react";
import { type CSSProperties, useEffect, useState } from "react";
import { Toaster } from "sonner";
import { Canvas } from "@/canvas/Canvas";
import { QuickAdd } from "@/canvas/QuickAdd";
import { Button } from "@/components/ui/button";
import { DialogHost } from "@/dialogs/Dialogs";
import { Inspector } from "@/panels/Inspector";
import { Library } from "@/panels/Library";
import { Rail } from "@/panels/Rail";
import { TopBar } from "@/panels/TopBar";
import { useAutosave } from "@/store/autosave";
import { useEditor } from "@/store/editor";
import { useShortcuts } from "@/store/shortcuts";

const THEME_KEY = "harness-sketchpad-theme";
const readTheme = (): "dark" | "light" => {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
};

const LIBRARY_WIDTH = 300;
const INSPECTOR_WIDTH = 340;

/** Canvas-first workspace: space stays open for building until you ask to inspect or edit. */
export function App() {
  const [theme, setTheme] = useState(readTheme);
  const leftOpen = useEditor((s) => s.leftOpen);
  const inspectorOpen = useEditor((s) => s.rightOpen);
  const ready = useAutosave();
  useShortcuts();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // per-viewer convenience only
    }
  }, [theme]);

  const insets = {
    "--inset-left": "0px",
    "--inset-right": inspectorOpen ? `${INSPECTOR_WIDTH + 12}px` : "0px",
    "--library": leftOpen ? `${LIBRARY_WIDTH}px` : "0px",
  } as CSSProperties;

  return (
    <ReactFlowProvider>
      <div className="relative h-dvh overflow-hidden bg-canvas" style={insets}>
        <Rail theme={theme} onTheme={() => setTheme(theme === "dark" ? "light" : "dark")} />
        {leftOpen && (
          <aside
            aria-label="Building blocks"
            className="absolute inset-y-0 left-[52px] z-[15] flex w-[300px] min-h-0 flex-col border-r border-line bg-panel animate-[drawer-in-left_200ms_var(--ease-enter)] max-[650px]:w-[min(300px,calc(100vw-52px))] max-[650px]:shadow-panel"
          >
            <Library />
          </aside>
        )}
        {/* The block drawer docks beside the canvas, so drops and fit-to-view never land under it. */}
        <main
          className="absolute inset-y-0 right-0 left-[calc(52px+var(--library))] min-w-0 max-[650px]:left-[52px]"
          aria-label="Harness design canvas"
        >
          {ready ? <Canvas theme={theme} /> : <div className="grid h-full place-items-center text-muted">Loading…</div>}
          <TopBar />
          {inspectorOpen && <InspectorDrawer />}
        </main>
      </div>
      <QuickAdd />
      <DialogHost />
      <Toaster
        position="top-center"
        offset={64}
        theme={theme}
        toastOptions={{
          style: { background: "var(--panel)", color: "var(--text)", borderColor: "var(--line)", fontFamily: "var(--font-sans)" },
        }}
      />
    </ReactFlowProvider>
  );
}

function InspectorDrawer() {
  const { setUi } = useEditor.getState();
  return (
    <aside
      aria-label="Inspector"
      className="absolute top-[64px] right-3 bottom-3 z-[15] flex w-[340px] max-w-[calc(100%-24px)] min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-panel animate-[drawer-in-right_200ms_var(--ease-enter)]"
    >
      <Inspector
        close={
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-full"
            aria-label="Close inspector"
            title="Close (Esc)"
            onClick={() => setUi({ rightOpen: false })}
          >
            <X size={15} strokeWidth={1.75} />
          </Button>
        }
      />
    </aside>
  );
}
