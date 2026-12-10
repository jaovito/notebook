import {
  defaultTextColor,
  type PageSize,
  pageTextTop,
  ruledLineHeight,
  textLineHeight,
  textWidth,
} from "@notebook/document-model/render";
import type { NotebookPage, TextBlock } from "@shared/notebook";
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Edit } from "./edits";
import { bounded, type Position } from "./geometry";
import { PageText } from "./PageText";

export function useInlineText(
  page: RefObject<NotebookPage>,
  commit: RefObject<(edit: Edit) => void>,
) {
  const [draft, setDraft] = useState<TextBlock | null>(null);
  const active = useRef<TextBlock | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const finish = useCallback(
    (accept: boolean) => {
      const block = active.current;
      if (!block) {
        return;
      }
      const value = field.current?.value ?? block.text;
      active.current = null;
      setDraft(null);
      if (!accept || value === block.text) {
        return;
      }
      const text = value.trim() ? value : "";
      const index = page.current.texts.findIndex((item) => item.id === block.id);
      const original = page.current.texts[index];
      if (text || original) {
        commit.current({
          kind: "text",
          block: { ...block, text },
          ...(original ? { previous: { index, value: original } } : {}),
        });
      }
    },
    [page, commit],
  );

  function open(block: TextBlock) {
    finish(true);
    active.current = block;
    // WebKit opens the software keyboard during the tap that placed the field.
    flushSync(() => setDraft(block));
    field.current?.focus({ preventScroll: true });
  }

  return { draft, field, open, finish };
}

type TextEditor = ReturnType<typeof useInlineText>;

function fitField(field: HTMLTextAreaElement, lineHeight: number) {
  field.style.height = "0";
  field.style.height = `${Math.max(lineHeight, field.scrollHeight)}px`;
}

export function TextActions({ onExit }: { onExit: (accept: boolean) => void }) {
  return (
    <div className="nb-text-actions" data-text-action>
      <button
        type="button"
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => onExit(false)}
      >
        Cancel
      </button>
      <button
        type="button"
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => onExit(true)}
      >
        Done
      </button>
    </div>
  );
}

interface Props {
  texts: readonly TextBlock[];
  size: PageSize;
  color: string | undefined;
  ruled: boolean;
  editor: TextEditor;
  enabled: boolean;
  onExit: (accept: boolean) => void;
  onReveal: (point: Position) => void;
}

export function InlinePageText({
  texts,
  size,
  color,
  ruled,
  editor,
  enabled,
  onExit,
  onReveal,
}: Props) {
  const { draft, field, open, finish } = editor;
  const lineHeight = ruled ? ruledLineHeight : textLineHeight;
  const draftTop = draft ? pageTextTop(draft.y, ruled) : 0;

  useLayoutEffect(() => {
    const input = field.current;
    if (!draft || !input) {
      return;
    }
    fitField(input, lineHeight);
    const viewport = window.visualViewport;
    const reveal = () => onReveal({ x: draft.x, y: draftTop + lineHeight / 2 });
    reveal();
    viewport?.addEventListener("resize", reveal);
    return () => viewport?.removeEventListener("resize", reveal);
  }, [draft, draftTop, field, lineHeight, onReveal]);

  if (!enabled) {
    return <PageText texts={texts} size={size} color={color} ruled={ruled} />;
  }

  return (
    <>
      <PageText
        texts={draft ? texts.filter((block) => block.id !== draft.id) : texts}
        size={size}
        color={color}
        ruled={ruled}
      />
      <button
        type="button"
        className="nb-text-placement"
        aria-label="Place text on page"
        onClick={(event) => {
          const point =
            event.detail === 0 ? { offsetX: 56, offsetY: 84 } : event.nativeEvent;
          open({
            id: crypto.randomUUID(),
            x: bounded(point.offsetX, 0, Math.max(0, size.width - 48)),
            y: bounded(point.offsetY, 0, Math.max(0, size.height - lineHeight)),
            text: "",
            wrap: true,
          });
        }}
      />
      {texts.map(
        (block) =>
          block.id !== draft?.id && (
            <button
              key={block.id}
              type="button"
              className="nb-text-hit"
              aria-label={`Edit text: ${block.text.slice(0, 80)}`}
              style={{
                left: block.x,
                top: pageTextTop(block.y, ruled),
                lineHeight: `${lineHeight}px`,
                maxWidth: textWidth(block, size),
              }}
              onClick={() => open(block)}
            >
              {block.text}
            </button>
          ),
      )}
      {draft && (
        <textarea
          key={draft.id}
          ref={field}
          className="nb-inline-text"
          aria-label="Page text"
          defaultValue={draft.text}
          maxLength={Math.max(4000, draft.text.length)}
          rows={1}
          wrap="soft"
          style={{
            left: draft.x,
            top: draftTop,
            color: color ?? defaultTextColor,
            width: textWidth(draft, size),
            lineHeight: `${lineHeight}px`,
            maxHeight: Math.max(lineHeight, size.height - draftTop),
          }}
          onInput={(event) => fitField(event.currentTarget, lineHeight)}
          onBlur={(event) => {
            if (
              !(
                event.relatedTarget instanceof Element &&
                event.relatedTarget.closest("[data-text-action]")
              )
            ) {
              finish(true);
            }
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }
            if (
              event.key === "Escape" ||
              (event.key === "Enter" && (event.ctrlKey || event.metaKey))
            ) {
              event.preventDefault();
              onExit(event.key !== "Escape");
            }
          }}
        />
      )}
    </>
  );
}
