import { expect, it, vi } from "vitest";
import { fillCellLabel, fillStyle } from "./fillAppearance";
vi.mock("./fillAnalytics.module.css", () => ({ default: {} }));

it("distinguishes closed, empty, nearly full and fully booked cells without rounding to 100", () => {
  expect(fillCellLabel({ seats: 0, taken: 0 })).toBe("—");
  expect(fillCellLabel({ seats: 10, taken: 0 })).toBe("0");
  expect(fillCellLabel({ seats: 3, taken: 1 })).toBe("33");
  expect(fillCellLabel({ seats: 1000, taken: 999 })).toBe("99");
  expect(fillCellLabel({ seats: 10, taken: 10 })).toBe("✓");
});

it("makes low occupancy visible without colouring empty slots or changing actual percentages", () => {
  for (const [taken, heat] of [[0, 0], [20, 52], [25, 55], [50, 70], [75, 85], [100, 100]]) {
    expect(fillStyle({ seats: 100, taken })).toMatchObject({
      "--fill-percent": `${taken}%`, "--heat-percent": `${heat}%`,
    });
  }
  expect(fillStyle({ seats: 0, taken: 0 })).toMatchObject({ "--heat-percent": "0%" });
});
