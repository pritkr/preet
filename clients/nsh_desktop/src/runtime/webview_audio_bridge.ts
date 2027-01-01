// Pure in-process command/event bus linking native_audio_media_service to the
// hidden YouTube IFrame <WebView> fallback engine. Zero "nsh" imports.

export type YtEmbedCommand =
  | { type: "load"; videoId: string; startSec: number; volumePct: number }
  | { type: "play" }
  | { type: "pause" }
  | { type: "seek"; positionSec: number }
  | { type: "volume"; volumePct: number }
  | { type: "stop" };

export type YtEmbedEvent =
  | { type: "ready" }
  | { type: "state"; state: "playing" | "paused" | "buffering" | "ended" | "cued" | "idle" }
  | { type: "progress"; currentTime: number; duration: number }
  | { type: "error"; code: number };

type CommandHandler = (cmd: YtEmbedCommand) => void;
type EventHandler = (ev: YtEmbedEvent) => void;

const commandHandlers = new Set<CommandHandler>();
const eventHandlers = new Set<EventHandler>();
let pendingCommand: YtEmbedCommand | null = null;

export function registerYtEmbedCommandHandler(handler: CommandHandler): () => void {
  commandHandlers.add(handler);
  if (pendingCommand) {
    const cmd = pendingCommand;
    pendingCommand = null;
    try {
      handler(cmd);
    } catch {
      // Ignore handler errors.
    }
  }
  return () => {
    commandHandlers.delete(handler);
  };
}

export function sendYtEmbedCommand(cmd: YtEmbedCommand): boolean {
  if (commandHandlers.size === 0) {
    if (cmd.type === "load") pendingCommand = cmd;
    return false;
  }
  for (const handler of Array.from(commandHandlers)) {
    try {
      handler(cmd);
    } catch {
      // Isolate errors.
    }
  }
  return true;
}

export function subscribeYtEmbedEvents(handler: EventHandler): () => void {
  eventHandlers.add(handler);
  return () => {
    eventHandlers.delete(handler);
  };
}

export function emitYtEmbedEvent(ev: YtEmbedEvent): void {
  for (const handler of Array.from(eventHandlers)) {
    try {
      handler(ev);
    } catch {
      // Isolate errors.
    }
  }
}

export function hasYtEmbedHost(): boolean {
  return commandHandlers.size > 0;
}

export function buildYouTubeIframeHtml(
  initialLoad?: { videoId: string; startSec: number; volumePct: number } | null,
): string {
  const initJson = JSON.stringify(initialLoad ?? null);
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>html,body,#p{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden;}</style>
</head>
<body>
<div id="p"></div>
<script>
(function(){
  var player = null;
  var ready = false;
  var pending = ${initJson};
  var timer = null;
  function post(obj){
    try { console.log("[PREET_YT]", JSON.stringify(obj)); } catch(e){}
    try {
      if (window.nsh && typeof window.nsh.postMessage === "function") {
        window.nsh.postMessage(JSON.stringify(obj));
      }
    } catch(e){}
  }
  function startTick(){
    if (timer) return;
    timer = setInterval(function(){
      if (!player || !ready) return;
      try {
        var ct = Number(player.getCurrentTime && player.getCurrentTime()) || 0;
        var dur = Number(player.getDuration && player.getDuration()) || 0;
        post({ type: "progress", currentTime: ct, duration: dur });
      } catch(e){}
    }, 300);
  }
  function stopTick(){
    if (timer) { clearInterval(timer); timer = null; }
  }
  function mapState(s){
    if (s === 1) return "playing";
    if (s === 2) return "paused";
    if (s === 3) return "buffering";
    if (s === 0) return "ended";
    if (s === 5) return "cued";
    return "idle";
  }
  function runCmd(cmd){
    if (!cmd) return;
    if (!ready || !player) {
      if (cmd.type === "load") pending = cmd;
      return;
    }
    try {
      if (cmd.type === "load") {
        if (typeof cmd.volumePct === "number") player.setVolume(Math.max(0, Math.min(100, cmd.volumePct)));
        player.unMute();
        player.loadVideoById({ videoId: String(cmd.videoId || ""), startSeconds: Math.max(0, Number(cmd.startSec) || 0) });
        player.playVideo();
        startTick();
      } else if (cmd.type === "play") {
        player.unMute();
        player.playVideo();
        startTick();
      } else if (cmd.type === "pause") {
        player.pauseVideo();
      } else if (cmd.type === "seek") {
        player.seekTo(Math.max(0, Number(cmd.positionSec) || 0), true);
      } else if (cmd.type === "volume") {
        player.setVolume(Math.max(0, Math.min(100, Number(cmd.volumePct) || 0)));
      } else if (cmd.type === "stop") {
        stopTick();
        player.stopVideo();
      }
    } catch(e){}
  }
  window.__preetYtCmd = runCmd;
  window.onYouTubeIframeAPIReady = function(){
    var initOpts = {
      width: "100%",
      height: "100%",
      playerVars: { autoplay: 1, playsinline: 1, controls: 0, rel: 0, modestbranding: 1, origin: "https://www.youtube.com" },
      events: {
        onReady: function(ev){
          ready = true;
          try { ev.target.unMute(); } catch(e){}
          if (pending && pending.videoId) {
            var c = pending;
            pending = null;
            try {
              if (typeof c.volumePct === "number") ev.target.setVolume(Math.max(0, Math.min(100, c.volumePct)));
              if (c.startSec > 0) ev.target.seekTo(c.startSec, true);
              ev.target.playVideo();
            } catch(e){}
            startTick();
          }
          post({ type: "ready" });
        },
        onStateChange: function(ev){
          var st = mapState(ev && ev.data);
          post({ type: "state", state: st });
          if (st === "playing" || st === "buffering") startTick();
          else if (st === "ended" || st === "idle") stopTick();
        },
        onError: function(ev){
          post({ type: "error", code: Number(ev && ev.data) || -1 });
        }
      }
    };
    if (pending && pending.videoId) {
      initOpts.videoId = String(pending.videoId);
    }
    player = new YT.Player("p", initOpts);
  };
  var s = document.createElement("script");
  s.src = "https://www.youtube.com/iframe_api";
  document.head.appendChild(s);
})();
</script>
</body>
</html>`;
}
