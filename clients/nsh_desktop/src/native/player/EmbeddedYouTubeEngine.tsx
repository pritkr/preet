// Hidden YouTube WebView playback engine used automatically when YouTube enforces
// HTTP 403 PO-token gates on direct AudioPlayer streams. Loads m.youtube.com/watch?v=<id>
// (NOT /embed/, so zero error 150/152 embed restrictions on music labels like T-Series/Sony/VEVO)
// and drives the page's HTML5 <video> element directly via window.nsh.postMessage().

import { cleanup, signal, View, WebView } from "nsh";
import {
  emitYtEmbedEvent,
  registerYtEmbedCommandHandler,
  type YtEmbedCommand,
  type YtEmbedEvent,
} from "../../runtime/webview_audio_bridge";

interface WebViewHandle {
  injectJavaScript?: (script: string) => void;
}

const WATCH_CONTROLLER_JS = `
(function(){
  if (window.__preetWatchBound) return;
  window.__preetWatchBound = true;
  function post(obj){
    try { console.log("[PREET_YT]", JSON.stringify(obj)); } catch(e){}
    try {
      if (window.nsh && typeof window.nsh.postMessage === "function") {
        window.nsh.postMessage(JSON.stringify(obj));
      }
    } catch(e){}
  }
  var boundVideo = null;
  var wantVol = 1;
  var wantPlay = true;
  var pendingSeek = null;

  function forcePlay(v){
    if (!v || !wantPlay || v.ended) return;
    try {
      v.muted = false;
      v.volume = wantVol;
      var p = v.play();
      if (p && typeof p.catch === "function") {
        p.catch(function(){
          // Fallback: if WebKitGTK blocks unmuted autoplay once, retry muted then unmute.
          try {
            v.muted = true;
            var p2 = v.play();
            if (p2 && typeof p2.then === "function") {
              p2.then(function(){
                setTimeout(function(){
                  if (v && wantPlay) { v.muted = false; v.volume = wantVol; }
                }, 150);
              }).catch(function(){});
            }
          } catch(e){}
        });
      }
    } catch(e){}
  }

  function clickSkipOrPlay(){
    try {
      var skip = document.querySelector(".ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button");
      if (skip && typeof skip.click === "function") skip.click();
      var dismiss = document.querySelector("button[aria-label*='Accept all'], button[aria-label*='Reject all']");
      if (dismiss && typeof dismiss.click === "function") dismiss.click();
    } catch(e){}
  }

  function bindVideo(v){
    if (!v || v === boundVideo) return;
    boundVideo = v;
    v.muted = false;
    v.volume = wantVol;
    if (pendingSeek !== null) {
      try { v.currentTime = pendingSeek; } catch(e){}
      pendingSeek = null;
    }
    v.addEventListener("play", function(){ post({ type: "state", state: "playing" }); });
    v.addEventListener("playing", function(){ post({ type: "state", state: "playing" }); });
    v.addEventListener("pause", function(){
      if (v.ended) return;
      if (wantPlay) {
        // Guard against spurious WebKitGTK/YouTube pauses during load or backgrounding.
        setTimeout(function(){ forcePlay(v); }, 120);
        return;
      }
      post({ type: "state", state: "paused" });
    });
    v.addEventListener("waiting", function(){ post({ type: "state", state: "buffering" }); });
    v.addEventListener("ended", function(){ post({ type: "state", state: "ended" }); });
    v.addEventListener("timeupdate", function(){
      var ct = Number(v.currentTime) || 0;
      var dur = Number(v.duration) || 0;
      post({ type: "progress", currentTime: ct, duration: dur });
    });
    forcePlay(v);
    post({ type: "ready" });
  }
  function tick(){
    clickSkipOrPlay();
    var v = document.querySelector("video");
    if (v) {
      if (v !== boundVideo) bindVideo(v);
      if (wantPlay && !v.ended) {
        if (v.muted) v.muted = false;
        if (v.paused && v.readyState >= 2) forcePlay(v);
      }
    }
  }
  setInterval(tick, 350);
  window.__preetYtCmd = function(cmd){
    if (!cmd) return;
    var v = document.querySelector("video");
    if (cmd.type === "play") {
      wantPlay = true;
      if (v) forcePlay(v);
    } else if (cmd.type === "pause") {
      wantPlay = false;
      if (v) v.pause();
    } else if (cmd.type === "seek") {
      var pos = Math.max(0, Number(cmd.positionSec) || 0);
      if (v) v.currentTime = pos;
      else pendingSeek = pos;
    } else if (cmd.type === "volume") {
      wantVol = Math.max(0, Math.min(1, (Number(cmd.volumePct) || 0) / 100));
      if (v) { v.muted = false; v.volume = wantVol; }
    } else if (cmd.type === "stop") {
      wantPlay = false;
      if (v) v.pause();
    }
  };
  tick();
})();
`;

export function EmbeddedYouTubeEngine() {
  const ref = signal<WebViewHandle | null>(null);
  const watchUrl = signal("");
  const activeKey = signal("");

  function sendJs(cmd: YtEmbedCommand): void {
    const handle = ref();
    if (!handle || typeof handle.injectJavaScript !== "function") return;
    try {
      handle.injectJavaScript(`window.__preetYtCmd && window.__preetYtCmd(${JSON.stringify(cmd)});`);
    } catch {
      // Ignore.
    }
  }

  function dispatch(cmd: YtEmbedCommand): void {
    if (cmd.type === "load") {
      const nextUrl = `https://m.youtube.com/watch?v=${encodeURIComponent(cmd.videoId)}&autoplay=1`;
      if (activeKey() === cmd.videoId) {
        sendJs({ type: "play" });
        return;
      }
      watchUrl.set(nextUrl);
      activeKey.set(cmd.videoId);
      return;
    }
    if (cmd.type === "stop") {
      sendJs(cmd);
      return;
    }
    sendJs(cmd);
  }

  const unsub = registerYtEmbedCommandHandler(dispatch);
  cleanup(() => {
    unsub();
  });

  return (
    <If when={watchUrl() !== ""}>
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: 240,
          height: 160,
          opacity: 0.01,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <WebView
          ref={(node) => {
            ref.set(node as unknown as WebViewHandle | null);
          }}
          src={watchUrl()}
          javaScriptEnabled={true}
          injectedJavaScript={WATCH_CONTROLLER_JS}
          scrollable={false}
          onMessage={(ev) => {
            try {
              const parsed = JSON.parse(ev.data) as YtEmbedEvent;
              if (parsed && typeof parsed.type === "string") {
                emitYtEmbedEvent(parsed);
              }
            } catch {
              // Ignore malformed messages.
            }
          }}
          style={{ width: 240, height: 160 }}
        />
      </View>
    </If>
  );
}
