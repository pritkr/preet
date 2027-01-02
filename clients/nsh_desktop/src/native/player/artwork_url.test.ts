import { describe, expect, test } from "bun:test";
import { upgradeArtworkUrl } from "./artwork_url";

describe("upgradeArtworkUrl", () => {
  test("rejects empty, malformed, and non-https URLs", () => {
    expect(upgradeArtworkUrl("")).toEqual({ primary: "", fallback: null });
    expect(upgradeArtworkUrl("   ")).toEqual({ primary: "", fallback: null });
    expect(upgradeArtworkUrl(null)).toEqual({ primary: "", fallback: null });
    expect(upgradeArtworkUrl("not a url")).toEqual({ primary: "", fallback: null });
    expect(upgradeArtworkUrl("javascript:alert(1)")).toEqual({ primary: "", fallback: null });
    expect(upgradeArtworkUrl("http://lh3.googleusercontent.com/abc=w120-h120-l90-rj")).toEqual({
      primary: "",
      fallback: null,
    });
    expect(upgradeArtworkUrl("http://127.0.0.1:8080/a.jpg")).toEqual({ primary: "", fallback: null });
  });

  test("upgrades protocol-relative Google artwork URLs to w1200-h1200-l90-rj", () => {
    const res = upgradeArtworkUrl("//lh3.googleusercontent.com/abc=w120-h120-l90-rj");
    expect(res.primary).toBe("https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj");
    expect(res.fallback).toBe("https://lh3.googleusercontent.com/abc=w120-h120-l90-rj");
  });

  test("upgrades yt3.ggpht.com =sNNN avatar/cover URLs and clamps requested size", () => {
    const res = upgradeArtworkUrl("https://yt3.ggpht.com/xyz=s226-c-k-c0x00ffffff-no-rj", 9999);
    expect(res.primary).toBe("https://yt3.ggpht.com/xyz=s1600-c-k-c0x00ffffff-no-rj");
    expect(res.fallback).toBe("https://yt3.ggpht.com/xyz=s226-c-k-c0x00ffffff-no-rj");
  });

  test("upgrades i.ytimg.com thumbnails to maxresdefault and strips sqp/rs", () => {
    const raw = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg?sqp=abc&rs=def&v=1";
    const res = upgradeArtworkUrl(raw);
    expect(res.primary).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg?v=1");
    expect(res.fallback).toBe(raw);
  });

  test("preserves vi_webp and .webp on i9.ytimg.com", () => {
    const raw = "https://i9.ytimg.com/vi_webp/dQw4w9WgXcQ/mqdefault.webp";
    const res = upgradeArtworkUrl(raw);
    expect(res.primary).toBe("https://i9.ytimg.com/vi_webp/dQw4w9WgXcQ/maxresdefault.webp");
    expect(res.fallback).toBe(raw);
  });

  test("leaves already-maxres or unrelated https hosts unchanged with null fallback", () => {
    const maxres = "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg";
    expect(upgradeArtworkUrl(maxres)).toEqual({ primary: maxres, fallback: null });
    const other = "https://example.com/cover.jpg";
    expect(upgradeArtworkUrl(other)).toEqual({ primary: other, fallback: null });
  });
});
