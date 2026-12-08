// Party Board look: Persona-3-Reload-style blues and the slanted shapes (drawn as paths, since
// elements can't be rotated or skewed).
import { div, PathBuilder } from "gpui-kit";

export const C = {
  deep: "#06142f", sea: "#0b2a6f", bright: "#0a3fae", glass: "#030a1c", glassEdge: "#2c6fb8",
  aqua: "#7fe9ff", accent: "#1f6fff", white: "#ffffff", ink: "#071430", muted: "#9fc3e8", dim: "#5f86b5",
  s: "#ff5d8a", a: "#1f6fff", warn: "#7fe9ff", done: "#6bd88a",
};
export const HEAD = "DIN Condensed";

/** A filled parallelogram behind a box of `w`×`h` (slant px), absolutely placed. */
export function slantBg(w, h, color, slant = 12) {
  if (!(w > 0 && h > 0)) return div();
  const p = PathBuilder.fill().move_to(slant, 0).line_to(w, 0).line_to(w - slant, h).line_to(0, h).close().build();
  return window.paint_path(p, color).absolute().top(0).left(0).size_full();
}

/** Thin outline of the same parallelogram. */
export function slantEdge(w, h, color, slant = 12) {
  if (!(w > 0 && h > 0)) return div();
  const p = PathBuilder.stroke(1.5).move_to(slant, 0.75).line_to(w - 0.75, 0.75).line_to(w - slant, h - 0.75).line_to(0.75, h - 0.75).close().build();
  return window.paint_path(p, color).absolute().top(0).left(0).size_full();
}

/** A five-point star of `size` px, for card ranks. */
export function star(size, color) {
  const r = size / 2, ri = r * 0.45, pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? ri : r;
    pts.push([r + rr * Math.cos(a), r + rr * Math.sin(a)]);
  }
  const p = PathBuilder.fill();
  pts.forEach(([x, y], i) => (i ? p.line_to(x, y) : p.move_to(x, y)));
  return window.paint_path(p.close().build(), color).absolute().top(0).left(0).size_full();
}

/** "PARTY & QUESTS" as collage letters: alternating white / navy / blue boxes. */
export function collage(text, size = 20) {
  const looks = [[C.white, C.ink], [C.ink, C.white], [C.accent, C.white], [C.white, C.accent]];
  return text.split("").map((ch, i) => ch === " "
    ? div().w(size / 2)
    : div().px(3).h(size + 6).flex().items_center().justify_center().mt(i % 2 ? 3 : 0)
      .bg(looks[i % looks.length][0]).text_color(looks[i % looks.length][1])
      .font_family(HEAD).text_size(size).child(ch));
}
