import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { Button, type ButtonProps } from "./ui/button";

interface ToolbarActionProps extends Omit<ButtonProps, "size"> {
  icon: ReactNode;
  label: string;
}

/** Shows only the icon on narrow screens and adds the label from `sm` up. */
export function ToolbarAction({ icon, label, className, ...buttonProps }: ToolbarActionProps) {
  return (
    <Button
      size="sm"
      title={label}
      aria-label={label}
      className={cn("w-8 px-0 sm:w-auto sm:px-3", className)}
      {...buttonProps}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}
