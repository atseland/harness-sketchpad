import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border text-[13px] font-medium leading-[18px] tracking-[0.1px] transition-colors duration-100 ease-out cursor-pointer disabled:cursor-default disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
  {
    variants: {
      variant: {
        default: "border-line bg-panel text-text hover:bg-raised hover:border-outline",
        primary: "border-transparent bg-accent text-accent-ink font-semibold hover:brightness-110",
        ghost: "border-transparent bg-transparent text-muted hover:bg-raised hover:text-text",
        danger: "border-line bg-panel text-danger hover:bg-raised hover:border-danger",
      },
      size: {
        default: "h-8 px-2.5",
        sm: "h-6 px-2 text-[11px] leading-4 tracking-[0.3px]",
        icon: "size-8 p-0 text-base",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild, type = "button", ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
