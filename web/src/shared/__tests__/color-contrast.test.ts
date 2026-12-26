import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Rgb = readonly [red: number, green: number, blue: number];

const css = readFileSync(join(import.meta.dir, "../../index.css"), "utf8");
const lightTheme = css.slice(css.indexOf(":root {"), css.indexOf(".dark {"));

const rgbOfHsl = (hue: number, saturation: number, lightness: number): Rgb => {
  const channel = (offset: number) => {
    const position = (offset + hue / 30) % 12;
    const amplitude = saturation * Math.min(lightness, 1 - lightness);
    return lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1));
  };
  return [channel(0), channel(8), channel(4)];
};

const token = (name: string): Rgb => {
  const found = new RegExp(`--${name}: ([\\d.]+) ([\\d.]+)% ([\\d.]+)%;`).exec(lightTheme);
  if (found === null) {
    throw new Error(`index.css に --${name} が無い`);
  }
  const [hue = 0, saturation = 0, lightness = 0] = found.slice(1).map(Number);
  return rgbOfHsl(hue, saturation / 100, lightness / 100);
};

const over = ([red, green, blue]: Rgb, [r, g, b]: Rgb, alpha: number): Rgb => [
  red * alpha + r * (1 - alpha),
  green * alpha + g * (1 - alpha),
  blue * alpha + b * (1 - alpha),
];

const luminance = (color: Rgb): number => {
  const [red = 0, green = 0, blue = 0] = color.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

const contrastOf = (one: Rgb, other: Rgb): number => {
  const [brighter = 0, darker = 0] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (brighter + 0.05) / (darker + 0.05);
};

const background = token("background");
const destructive = token("destructive");

describe("色の token の比は WCAG の下限を満たす", () => {
  test.each([
    ["誤りの文言", destructive, background],
    ["誤りの通知の文言", destructive, over(destructive, background, 0.1)],
    ["destructive のボタンの文字", token("destructive-foreground"), destructive],
    [
      "pointer を載せた destructive のボタンの文字",
      token("destructive-foreground"),
      over(destructive, background, 0.9),
    ],
    ["補足の文言", token("muted-foreground"), background],
  ])("%sは 4.5:1 以上", (_, text, behind) => {
    expect(contrastOf(text, behind)).toBeGreaterThanOrEqual(4.5);
  });

  test.each([
    ["入力欄と outline のボタンの枠", token("input"), background],
    ["focus の輪", token("ring"), background],
  ])("%sは 3:1 以上", (_, line, behind) => {
    expect(contrastOf(line, behind)).toBeGreaterThanOrEqual(3);
  });
});
