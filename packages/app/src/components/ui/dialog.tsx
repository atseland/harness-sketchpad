import { Dialog as D } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
};

/** shadcn-style modal dialog on Radix. */
export function Dialog({ open, onOpenChange, title, description, children, footer, className }: Props) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/45 data-[state=open]:animate-[fade-in_200ms_var(--ease-enter)]" />
        <D.Content
          className={cn(
            "fixed top-1/2 left-1/2 z-50 max-h-[88vh] w-[min(560px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl border border-line bg-panel p-6 text-text shadow-panel outline-none data-[state=open]:animate-[surface-enter_200ms_var(--ease-enter)]",
            className,
          )}
          aria-describedby={description ? undefined : undefined}
        >
          <D.Title className="mb-3 font-display text-[22px] leading-7 font-semibold tracking-[-0.25px]">{title}</D.Title>
          {description ? (
            <D.Description className="mb-2 text-sm leading-5 text-muted">{description}</D.Description>
          ) : (
            <D.Description className="sr-only">{title}</D.Description>
          )}
          {children}
          <div className="mt-5 flex justify-end gap-2">
            {footer}
            <D.Close asChild>
              <Button>Close</Button>
            </D.Close>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Clickable card used in lists (templates, exports, projects…). */
export function Card({
  title,
  detail,
  onClick,
  children,
  className,
}: {
  title: ReactNode;
  detail?: ReactNode;
  onClick?: () => void;
  children?: ReactNode;
  className?: string;
}) {
  const interactive = !!onClick;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: role="button" and key handling are applied whenever onClick is set.
    <div
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={onClick}
      onKeyDown={(e) => {
        if (interactive && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick?.();
        }
      }}
      className={cn(
        "my-2 rounded-lg border border-line bg-sunken p-3 transition-colors duration-100 ease-out",
        interactive && "cursor-pointer hover:border-accent hover:bg-raised",
        className,
      )}
    >
      <strong className="block font-display text-sm font-medium leading-5">{title}</strong>
      {detail && <small className="mt-0.5 block text-xs leading-[18px] text-muted">{detail}</small>}
      {children}
    </div>
  );
}
