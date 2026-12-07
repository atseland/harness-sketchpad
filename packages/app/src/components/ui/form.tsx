import { type ComponentProps, type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";

const control =
  "w-full rounded-lg border border-line bg-control px-2.5 py-2 text-[13px] text-text outline-none transition-[border-color,box-shadow] duration-100 ease-out focus:border-accent focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_18%,transparent)] placeholder:text-faint";

export const Input = ({ className, ...props }: ComponentProps<"input">) => <input className={cn(control, className)} {...props} />;

export const Textarea = ({ className, ...props }: ComponentProps<"textarea">) => (
  <textarea className={cn(control, "min-h-[72px] resize-y leading-normal", className)} {...props} />
);

export function NativeSelect({
  className,
  options,
  ...props
}: ComponentProps<"select"> & { options: readonly (string | readonly [string, string])[] }) {
  return (
    <select className={cn(control, "py-1.5", className)} {...props}>
      {options.map((o) => {
        const [value, label] = typeof o === "string" ? [o, o] : o;
        return (
          <option key={value} value={value}>
            {label}
          </option>
        );
      })}
    </select>
  );
}

export function Checkbox({ label, className, ...props }: ComponentProps<"input"> & { label: ReactNode }) {
  return (
    <label className={cn("my-1.5 flex cursor-pointer items-center gap-2", className)}>
      <input type="checkbox" className="size-3.5 accent-[var(--accent)]" {...props} />
      <span>{label}</span>
    </label>
  );
}

/** Labelled form field. Children receive the generated id via render prop. */
export function Field({
  label,
  help,
  children,
  className,
}: {
  label: string;
  help?: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("my-3", className)}>
      <label htmlFor={id} className="mb-1.5 block text-[11px] font-medium leading-4 tracking-[0.3px] text-muted">
        {label}
      </label>
      {children(id)}
      {help && <div className="mt-1 text-xs leading-[18px] text-faint">{help}</div>}
    </div>
  );
}

export const Eyebrow = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn("text-[11px] font-medium uppercase leading-4 tracking-[0.8px] text-muted", className)}>{children}</div>
);

export const Hint = ({ children, className }: { children: ReactNode; className?: string }) => (
  <p className={cn("my-2 text-xs leading-[18px] text-muted", className)}>{children}</p>
);

export const Section = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn("mt-4 border-t border-line pt-3.5", className)}>{children}</div>
);
