import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

type Item = { id: string | number };
type Render<T> = (
  item: T,
  leaving: boolean,
  ref: RefObject<HTMLElement | null>,
) => ReactNode;

function AnimatedItem<T extends Item>({
  item,
  leaving,
  remove,
  render,
}: {
  item: T;
  leaving: boolean;
  remove: (id: T["id"]) => void;
  render: Render<T>;
}) {
  const node = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!leaving) return;
    const animations =
      node.current
        ?.getAnimations()
        .filter(
          (animation) =>
            animation instanceof CSSAnimation &&
            animation.animationName === "work-float-out",
        ) ?? [];
    if (!animations.length) {
      remove(item.id);
      return;
    }
    let active = true;
    void Promise.allSettled(
      animations.map((animation) => animation.finished),
    ).then(() => {
      if (active) remove(item.id);
    });
    return () => {
      active = false;
    };
  }, [leaving, item.id, remove]);
  return render(item, leaving, node);
}

/** Retain removed notifications or actions only while their own exit animation is playing. */
export function AnimatedItems<T extends Item>({
  items,
  children,
}: {
  items: readonly T[];
  children: Render<T>;
}) {
  const [previous, setPrevious] = useState(items);
  const [exiting, setExiting] = useState<T[]>([]);
  if (previous !== items) {
    setPrevious(items);
    const removed = previous.filter(
      (old) => !items.some((item) => item.id === old.id),
    );
    const retained = exiting.filter(
      (old) => !items.some((item) => item.id === old.id),
    );
    if (removed.length || retained.length !== exiting.length)
      setExiting([...retained, ...removed]);
  }
  const remove = useRef((id: T["id"]) =>
    setExiting((rows) => rows.filter((row) => row.id !== id)),
  ).current;
  return (
    <>
      {[...items, ...exiting].map((item, index) => (
        <AnimatedItem
          key={item.id}
          item={item}
          leaving={index >= items.length}
          render={children}
          remove={remove}
        />
      ))}
    </>
  );
}
