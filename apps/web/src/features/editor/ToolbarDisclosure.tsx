import { type MouseEvent, type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { Icon } from "./Icon";
import type { Tool } from "./surface";

const toolLabels = {
  pen: "Pen",
  highlighter: "Highlighter",
  eraser: "Eraser",
  shapes: "Shapes",
  keyboard: "Keyboard",
} as const;

interface Props {
  activeTool: Tool | "keyboard";
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}

export function ToolbarDisclosure({ activeTool, collapsed, onToggle, children }: Props) {
  const id = useId();
  const expand = useRef<HTMLButtonElement>(null);
  const collapse = useRef<HTMLButtonElement>(null);
  const transferFocus = useRef(false);
  const expandLabel = `Expand toolbar (${toolLabels[activeTool]})`;

  useLayoutEffect(() => {
    if (transferFocus.current) {
      transferFocus.current = false;
      (collapsed ? expand : collapse).current?.focus({ preventScroll: true });
    }
  }, [collapsed]);

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    transferFocus.current = event.currentTarget === document.activeElement;
    onToggle();
  }

  return (
    <div className="nb-toolbar-dock" data-collapsed={collapsed}>
      <button
        type="button"
        ref={expand}
        className="nb-toolbar-pill"
        aria-label={expandLabel}
        title={expandLabel}
        aria-controls={id}
        aria-expanded={false}
        inert={!collapsed}
        onClick={toggle}
      >
        <span className="nb-toolbar-current" data-tool-icon>
          <Icon name={activeTool} />
        </span>
        <span className="nb-toolbar-chevron" data-toolbar-chevron>
          <Icon name="chevronUp" />
        </span>
      </button>
      <div id={id} className="nb-toolstrip" inert={collapsed}>
        {children}
        <button
          type="button"
          ref={collapse}
          className="nb-toolbar-toggle"
          aria-label="Collapse toolbar"
          title="Collapse toolbar"
          aria-controls={id}
          aria-expanded={true}
          onClick={toggle}
        >
          <Icon name="chevronUp" />
        </button>
      </div>
    </div>
  );
}
