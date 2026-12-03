import type { ReactNode } from "react";

/** Keep the inner track measurable on close, but immediately remove it from keyboard navigation. */
export function Collapse({
  open,
  id,
  children,
}: {
  open: boolean;
  id?: string;
  children: ReactNode;
}) {
  return (
    <div
      className="work-collapse"
      id={id}
      data-open={open}
      inert={!open}
      aria-hidden={!open}
    >
      <div>{children}</div>
    </div>
  );
}
