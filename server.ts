import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  fetchExploreYouTubeMusic,
  fetchSyncedLyrics,
  searchYouTubeMusic,
} from "./clients/nsh_desktop/src/ytmusic_live";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "256kb" }));

  // Lightweight health endpoint
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      app: "preet-web",
      mode: isProduction ? "production" : "development",
    });
  });

  // Live YouTube Music Explore proxy (fails gracefully to empty shelves if offline)
  app.get("/api/ytmusic/explore", async (_req, res) => {
    try {
      const result = await fetchExploreYouTubeMusic(AbortSignal.timeout(5000));
      res.json({ ok: true, sections: result.sections });
    } catch {
      res.json({ ok: false, sections: [] });
    }
  });

  // Live YouTube Music Search proxy
  app.get("/api/ytmusic/search", async (req, res) => {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!query || query.length > 160) {
      res.status(400).json({ ok: false, tracks: [], error: "Invalid query" });
      return;
    }
    try {
      const tracks = await searchYouTubeMusic(query, AbortSignal.timeout(5000));
      res.json({ ok: true, tracks });
    } catch {
      res.json({ ok: false, tracks: [] });
    }
  });

  // Live LRCLIB / YouTube Music synced lyrics proxy
  app.get("/api/ytmusic/lyrics", async (req, res) => {
    const title = typeof req.query.title === "string" ? req.query.title.trim() : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim() : "";
    const videoId = typeof req.query.videoId === "string" ? req.query.videoId.trim() : "";
    const durationMs = Number(req.query.durationMs || 0);
    if (!title && !videoId) {
      res.status(400).json({ ok: false, error: "Missing title or videoId" });
      return;
    }
    try {
      const lyrics = await fetchSyncedLyrics({
        videoId: videoId || "00000000000",
        title,
        artist,
        durationMs: Number.isFinite(durationMs) ? durationMs : 0,
        timeoutMs: 5000,
      });
      res.json({ ok: true, lyrics });
    } catch {
      res.json({
        ok: false,
        lyrics: { source: "none", synced: false, lines: [], plainText: "" },
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Preet web server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
