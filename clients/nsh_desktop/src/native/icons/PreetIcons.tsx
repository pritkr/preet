import { Canvas, Path2D } from "nsh";

export type PreetIconName =
  | "play"
  | "pause"
  | "prev"
  | "next"
  | "shuffle"
  | "repeat"
  | "repeat_one"
  | "lyrics"
  | "queue"
  | "volume"
  | "volume_muted"
  | "minus"
  | "plus"
  | "search"
  | "command"
  | "close"
  | "chevron_up"
  | "chevron_down"
  | "explore"
  | "library"
  | "now_playing"
  | "themes"
  | "settings"
  | "video"
  | "user"
  | "check";

export interface PreetIconProps {
  readonly name: PreetIconName;
  readonly size?: number;
  readonly color: string;
  readonly filled?: boolean;
  readonly strokeWidth?: number;
  readonly style?: Record<string, unknown>;
}

const GEAR_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315] as const;

function buildPlayPath(): Path2D {
  // Shifted +1.5 pt right on x for optical centering inside circular buttons.
  return new Path2D(
    "M 8.7 6.2 Q 8.7 4.7 10.0 5.5 L 19.6 11.2 Q 20.9 12 19.6 12.8 L 10.0 18.5 Q 8.7 19.3 8.7 17.8 Z",
  );
}

function drawPreetIcon(
  cx: Parameters<NonNullable<Parameters<typeof Canvas>[0]["draw"]>>[0],
  name: PreetIconName,
  color: string,
  filled: boolean,
  strokeWidth: number,
): void {
  cx.fillStyle = color;
  cx.strokeStyle = color;
  cx.lineWidth = strokeWidth;
  cx.lineCap = "round";
  cx.lineJoin = "round";

  switch (name) {
    case "play": {
      cx.fill(buildPlayPath());
      return;
    }
    case "pause": {
      // 6x22-proportion bars with 4 gap and 1.5 radius, centered in 24x24 and inset to y=2..22 for optical balance.
      const left = new Path2D();
      left.roundRect(4, 2, 6, 20, 1.5);
      const right = new Path2D();
      right.roundRect(14, 2, 6, 20, 1.5);
      cx.fill(left);
      cx.fill(right);
      return;
    }
    case "prev": {
      const bar = new Path2D();
      bar.roundRect(5, 5.5, 2.3, 13, 1.15);
      const tri = new Path2D(
        "M 18.5 6.8 L 18.5 17.2 Q 18.5 18.5 17.3 17.8 L 9.0 12.7 Q 7.9 12.0 9.0 11.3 L 17.3 6.2 Q 18.5 5.5 18.5 6.8 Z",
      );
      cx.fill(bar);
      cx.fill(tri);
      return;
    }
    case "next": {
      const bar = new Path2D();
      bar.roundRect(16.7, 5.5, 2.3, 13, 1.15);
      const tri = new Path2D(
        "M 5.5 6.8 L 5.5 17.2 Q 5.5 18.5 6.7 17.8 L 15.0 12.7 Q 16.1 12.0 15.0 11.3 L 6.7 6.2 Q 5.5 5.5 5.5 6.8 Z",
      );
      cx.fill(bar);
      cx.fill(tri);
      return;
    }
    case "shuffle": {
      const p = new Path2D(
        "M 18 4 L 21 7 L 18 10 " +
          "M 18 14 L 21 17 L 18 20 " +
          "M 3 7 L 7 7 C 9.5 7 11 9.5 12 12 C 13 14.5 14.5 17 17 17 L 21 17 " +
          "M 3 17 L 7 17 C 8.7 17 10 15.6 10.9 14 " +
          "M 13.1 10 C 14 8.4 15.3 7 17 7 L 21 7",
      );
      cx.stroke(p);
      return;
    }
    case "repeat": {
      const p = new Path2D(
        "M 17 2 L 21 6 L 17 10 " +
          "M 3 11 L 3 10 A 4 4 0 0 1 7 6 L 21 6 " +
          "M 7 22 L 3 18 L 7 14 " +
          "M 21 13 L 21 14 A 4 4 0 0 1 17 18 L 3 18",
      );
      cx.stroke(p);
      return;
    }
    case "repeat_one": {
      const p = new Path2D(
        "M 17 2 L 21 6 L 17 10 " +
          "M 3 11 L 3 10 A 4 4 0 0 1 7 6 L 21 6 " +
          "M 7 22 L 3 18 L 7 14 " +
          "M 21 13 L 21 14 A 4 4 0 0 1 17 18 L 3 18 " +
          "M 10.8 10.4 L 12.2 9.4 L 12.2 14.6",
      );
      cx.stroke(p);
      return;
    }
    case "lyrics": {
      const bubble = new Path2D(
        "M 5 4 L 19 4 A 2 2 0 0 1 21 6 L 21 15 A 2 2 0 0 1 19 17 L 10 17 L 6 20.5 L 6 17 L 5 17 A 2 2 0 0 1 3 15 L 3 6 A 2 2 0 0 1 5 4 Z",
      );
      if (filled) {
        cx.fill(bubble);
      } else {
        cx.stroke(bubble);
        const lines = new Path2D("M 7.5 9 L 16.5 9 M 7.5 12.5 L 13.5 12.5");
        cx.stroke(lines);
      }
      return;
    }
    case "queue": {
      const lines = new Path2D("M 4 6.5 L 20 6.5 M 4 12 L 20 12 M 4 17.5 L 12.5 17.5");
      cx.stroke(lines);
      const tri = new Path2D("M 16.2 15.1 L 20.6 17.5 L 16.2 19.9 Z");
      if (filled) {
        cx.fill(tri);
      } else {
        cx.stroke(tri);
      }
      return;
    }
    case "volume": {
      const speaker = new Path2D("M 11 5 L 6 9 L 2.5 9 L 2.5 15 L 6 15 L 11 19 Z");
      if (filled) {
        cx.fill(speaker);
      } else {
        cx.stroke(speaker);
      }
      const waves = new Path2D(
        "M 15.2 8.8 A 4.8 4.8 0 0 1 15.2 15.2 " +
          "M 18.2 5.9 A 8.8 8.8 0 0 1 18.2 18.1",
      );
      cx.stroke(waves);
      return;
    }
    case "volume_muted": {
      const speaker = new Path2D("M 11 5 L 6 9 L 2.5 9 L 2.5 15 L 6 15 L 11 19 Z");
      if (filled) {
        cx.fill(speaker);
      } else {
        cx.stroke(speaker);
      }
      const cross = new Path2D("M 21.5 9.2 L 16.5 14.8 M 16.5 9.2 L 21.5 14.8");
      cx.stroke(cross);
      return;
    }
    case "minus": {
      cx.stroke(new Path2D("M 5 12 L 19 12"));
      return;
    }
    case "plus": {
      cx.stroke(new Path2D("M 12 5 L 12 19 M 5 12 L 19 12"));
      return;
    }
    case "search": {
      const lens = new Path2D();
      lens.arc(10.8, 10.8, 6.8, 0, Math.PI * 2);
      if (filled) {
        cx.fill(lens);
      } else {
        cx.stroke(lens);
      }
      cx.stroke(new Path2D("M 20.5 20.5 L 15.7 15.7"));
      return;
    }
    case "command": {
      const p = new Path2D(
        "M 18 3 A 3 3 0 0 0 15 6 L 15 18 A 3 3 0 1 0 18 15 L 6 15 A 3 3 0 1 0 9 18 L 9 6 A 3 3 0 1 0 6 9 L 18 9 A 3 3 0 0 0 18 3 Z",
      );
      cx.stroke(p);
      return;
    }
    case "close": {
      cx.stroke(new Path2D("M 6 6 L 18 18 M 18 6 L 6 18"));
      return;
    }
    case "chevron_up": {
      cx.stroke(new Path2D("M 6 15 L 12 9 L 18 15"));
      return;
    }
    case "chevron_down": {
      cx.stroke(new Path2D("M 6 9 L 12 15 L 18 9"));
      return;
    }
    case "explore": {
      const outer = new Path2D();
      outer.arc(12, 12, 9, 0, Math.PI * 2);
      cx.stroke(outer);
      const needle = new Path2D("M 16.2 7.8 L 14.2 14.2 L 7.8 16.2 L 9.8 9.8 Z");
      if (filled) {
        cx.fill(needle);
      } else {
        cx.stroke(needle);
      }
      return;
    }
    case "library": {
      const p = new Path2D(
        "M 4 5 L 4 19 M 8.5 5 L 8.5 19 M 13 5 L 13 19 M 16.6 5.5 L 20.5 18.8",
      );
      cx.stroke(p);
      return;
    }
    case "now_playing": {
      const p = new Path2D(
        "M 5 9.5 L 5 14.5 M 9.7 5 L 9.7 19 M 14.3 7.5 L 14.3 16.5 M 19 10 L 19 14",
      );
      cx.stroke(p);
      return;
    }
    case "themes": {
      const palette = new Path2D(
        "M 12 3 A 9 9 0 1 0 12 21 A 1.7 1.7 0 0 0 13.6 19.3 A 1.7 1.7 0 0 1 15.3 17.6 L 17.2 17.6 A 3.8 3.8 0 0 0 21 13.8 C 21 7.8 17 3 12 3 Z",
      );
      if (filled) {
        cx.fill(palette);
      } else {
        cx.stroke(palette);
        const dot1 = new Path2D();
        dot1.arc(8, 10.5, 1.15, 0, Math.PI * 2);
        const dot2 = new Path2D();
        dot2.arc(11.8, 7.5, 1.15, 0, Math.PI * 2);
        const dot3 = new Path2D();
        dot3.arc(16, 10, 1.15, 0, Math.PI * 2);
        cx.fill(dot1);
        cx.fill(dot2);
        cx.fill(dot3);
      }
      return;
    }
    case "settings": {
      const inner = new Path2D();
      inner.arc(12, 12, 3, 0, Math.PI * 2);
      const outer = new Path2D();
      outer.arc(12, 12, 6.8, 0, Math.PI * 2);
      const teeth = new Path2D();
      for (const deg of GEAR_ANGLES) {
        const rad = (deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        teeth.moveTo(12 + cos * 6.8, 12 + sin * 6.8);
        teeth.lineTo(12 + cos * 9.3, 12 + sin * 9.3);
      }
      cx.stroke(inner);
      cx.stroke(outer);
      cx.stroke(teeth);
      return;
    }
    case "video": {
      const body = new Path2D();
      body.roundRect(2.5, 6.5, 13.5, 11, 2.2);
      const lens = new Path2D("M 16 10.2 L 21.2 7.2 L 21.2 16.8 L 16 13.8 Z");
      if (filled) {
        cx.fill(body);
        cx.fill(lens);
      } else {
        cx.stroke(body);
        cx.stroke(lens);
      }
      return;
    }
    case "user": {
      const head = new Path2D();
      head.arc(12, 8.2, 3.8, 0, Math.PI * 2);
      const shoulders = new Path2D(
        "M 4.8 19.6 C 4.8 16.0 8.0 13.6 12 13.6 C 16.0 13.6 19.2 16.0 19.2 19.6",
      );
      if (filled) {
        cx.fill(head);
        const filledShoulders = new Path2D(
          "M 4.8 19.6 C 4.8 16.0 8.0 13.6 12 13.6 C 16.0 13.6 19.2 16.0 19.2 19.6 Z",
        );
        cx.fill(filledShoulders);
      } else {
        cx.stroke(head);
        cx.stroke(shoulders);
      }
      return;
    }
    case "check": {
      cx.stroke(new Path2D("M 4.5 12.5 L 9.5 17.5 L 19.5 6.8"));
      return;
    }
  }
}

export function PreetIcon(props: PreetIconProps) {
  const s = props.size ?? 18;
  const strokeWidth = props.strokeWidth ?? 1.75;
  const filled = props.filled ?? false;

  return (
    <Canvas
      style={{
        width: s,
        height: s,
        ...props.style,
        pointerEvents: "none",
      }}
      draw={(cx, size) => {
        if (size.width <= 0 || size.height <= 0) return;
        cx.save();
        cx.scale(size.width / 24, size.height / 24);
        drawPreetIcon(cx, props.name, props.color, filled, strokeWidth);
        cx.restore();
      }}
    />
  );
}
