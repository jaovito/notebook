import type { Mode } from "./surface";

export function installTouchGuard(
  root: HTMLElement,
  stage: HTMLElement,
  button: HTMLButtonElement,
  mode: () => Mode,
  inking: () => boolean,
  toggle: () => void,
  blockedContact: () => void,
  showQuarantine: (waiting: boolean) => void,
) {
  const controller = new AbortController();
  const capture = { capture: true, passive: false, signal: controller.signal };
  const blocked = new Set<number>();

  let press: { id: number; x: number; y: number; valid: boolean } | undefined;
  let suppressTouchClick = false;
  let waiting = false;

  function requestToggle() {
    if (inking() || waiting) {
      return;
    }
    if (mode() === "write" && blocked.size) {
      waiting = true;
      showQuarantine(true);
      return;
    }
    toggle();
  }

  function releaseContact(id: number) {
    blocked.delete(id);
    if (waiting && blocked.size === 0) {
      waiting = false;
      showQuarantine(false);
      if (mode() === "write" && !inking()) {
        toggle();
      }
    }
  }

  function stop(event: Event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function down(event: PointerEvent) {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    suppressTouchClick = false;
    if (button.contains(target)) {
      stop(event);
      if (!press && !inking() && event.button === 0) {
        press = { id: event.pointerId, x: event.clientX, y: event.clientY, valid: true };
        if (event.isTrusted) {
          button.setPointerCapture(event.pointerId);
        }
      }
      return;
    }
    if (event.pointerType === "touch" && mode() === "write" && stage.contains(target)) {
      blockedContact();
      blocked.add(event.pointerId);
      suppressTouchClick = true;
      stop(event);
    }
  }

  function endedOnButton(event: PointerEvent) {
    const bounds = button.getBoundingClientRect();
    return (
      event.clientX >= bounds.left &&
      event.clientX <= bounds.right &&
      event.clientY >= bounds.top &&
      event.clientY <= bounds.bottom
    );
  }

  function progress(event: PointerEvent) {
    if (blocked.has(event.pointerId)) {
      stop(event);
      suppressTouchClick = true;
      if (event.type === "pointerup") {
        releaseContact(event.pointerId);
      }
      return;
    }
    if (press?.id !== event.pointerId) {
      return;
    }

    stop(event);
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 9) {
      press.valid = false;
    }
    if (event.type === "pointerup") {
      if (press.valid && endedOnButton(event) && !inking()) {
        requestToggle();
      }
      press = undefined;
    }
  }

  function reset(event: PointerEvent) {
    if (press?.id === event.pointerId) {
      press = undefined;
    }

    releaseContact(event.pointerId);
  }

  function stageClick(event: MouseEvent) {
    if (event.detail === 0) {
      return;
    }
    const pointerType = "pointerType" in event ? event.pointerType : "";
    // WebKit reports a tap's compatibility click as mouse even after the touch was
    // cancelled. A genuine mouse down clears the flag before its own click.
    const blockedTouchClick = suppressTouchClick && pointerType !== "pen";
    const lockedTouchClick = mode() === "write" && pointerType === "touch";
    if (blockedTouchClick || lockedTouchClick) {
      stop(event);
    }
  }

  root.addEventListener("pointerdown", down, capture);
  root.addEventListener("pointermove", progress, capture);
  root.addEventListener("pointerup", progress, capture);
  root.addEventListener("pointercancel", reset, capture);
  root.addEventListener("lostpointercapture", reset, capture);
  stage.addEventListener("click", stageClick, capture);
  stage.addEventListener("contextmenu", stop, capture);
  button.addEventListener(
    "click",
    (event) => {
      if (event.detail === 0) {
        requestToggle();
      } else {
        stop(event);
      }
    },
    capture,
  );
  button.addEventListener("contextmenu", stop, capture);
  window.addEventListener(
    "blur",
    () => {
      press = undefined;
      blocked.clear();
      waiting = false;
      showQuarantine(false);
    },
    { signal: controller.signal },
  );

  return () => controller.abort();
}
