import type { EditorialPaletteId, ResolvedPolarity } from "../../clients/nsh_desktop/src/themes";
import { buildArtworkGradient } from "../lib/web_bridge";

interface ArtworkTileProps {
  paletteId: EditorialPaletteId;
  polarity: ResolvedPolarity;
  glyph: string;
  thumbnailUrl?: string;
  alt: string;
  size?: "xs" | "sm" | "md" | "lg" | "stage";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ArtworkTileProps["size"]>, string> = {
  xs: "w-10 h-10 rounded-lg text-xs",
  sm: "w-12 h-12 rounded-xl text-sm",
  md: "w-16 h-16 rounded-xl text-lg",
  lg: "w-full aspect-square rounded-xl text-3xl",
  stage: "w-64 h-64 sm:w-80 sm:h-80 rounded-2xl text-6xl",
};

export function ArtworkTile({
  paletteId,
  polarity,
  glyph,
  thumbnailUrl,
  alt,
  size = "sm",
  className = "",
}: ArtworkTileProps) {
  const swatch = buildArtworkGradient(paletteId, polarity);

  if (thumbnailUrl) {
    return (
      <img
        src={thumbnailUrl}
        alt={alt}
        className={`${SIZE_CLASSES[size]} object-cover shrink-0 border border-[var(--preet-border)] ${className}`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${SIZE_CLASSES[size]} shrink-0 flex items-center justify-center font-semibold tracking-tight select-none border border-[var(--preet-border)] relative overflow-hidden ${className}`}
      style={{ background: swatch.background, color: swatch.textColor }}
    >
      <span
        className="absolute inset-0 opacity-20 pointer-events-none"
        style={{
          background: `radial-gradient(circle at 22% 20%, ${swatch.accentColor} 0%, transparent 62%)`,
        }}
      />
      <span className="relative z-10">{glyph}</span>
    </div>
  );
}
