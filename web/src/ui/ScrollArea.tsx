import type { ComponentPropsWithRef } from "react";
import { clsx } from "clsx";
import "./scroll-area.css";

export function ScrollArea({
  className,
  ...props
}: ComponentPropsWithRef<"div">) {
  return <div className={clsx("work-scroll-area", className)} {...props} />;
}
