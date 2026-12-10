import { expect, spyOn, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { defaultPenColor, type InkStroke } from "@shared/notebook";
import { InkLayer } from "./ink-layer";

const size = { width: 120, height: 40 };

function mark(id: string, x: number): InkStroke {
  return {
    id,
    color: defaultPenColor,
    tool: "pen",
    width: 6,
    points: [{ x, y: 15, pressure: 0.7 }],
  };
}

test("a pen append paints one new stroke and the React acknowledgment paints none", () => {
  const context = createCanvas(size.width, size.height).getContext("2d");
  const layer = new InkLayer(context, size);
  const first = mark("a", 10);
  const second = mark("b", 20);
  const previous = [first];
  const next = [first, second];
  layer.show(previous, "#ff0000");

  const fill = spyOn(context, "fill");
  const clear = spyOn(context, "clearRect");
  layer.append(previous, next, second);
  layer.show(next);
  expect(fill).toHaveBeenCalledTimes(1);
  expect(clear).toHaveBeenCalledTimes(0);
  expect(Array.from(context.getImageData(20, 15, 1, 1).data)).toEqual([255, 0, 0, 255]);
});

test("a replacement revision and a theme change each rebuild the committed layer", () => {
  const context = createCanvas(size.width, size.height).getContext("2d");
  const layer = new InkLayer(context, size);
  const first = mark("a", 10);
  const remote = mark("b", 20);
  const authored = mark("c", 30);
  const merged = [remote, authored];
  layer.show([first], "#ff0000");

  layer.append([remote], merged, authored);
  expect(context.getImageData(10, 15, 1, 1).data[3]).toBe(0);
  expect(context.getImageData(20, 15, 1, 1).data[3]).toBe(255);
  layer.show(merged, "#00ff00");
  expect(Array.from(context.getImageData(30, 15, 1, 1).data)).toEqual([0, 255, 0, 255]);
});
