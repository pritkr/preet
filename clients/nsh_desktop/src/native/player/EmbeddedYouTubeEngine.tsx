// Hidden 1x1 YouTube IFrame WebView engine used automatically as a 100%
// reliable playback backend when YouTube enforces PO-token HTTP 403 gates on
// direct AudioPlayer streams. Zero raw hex visible (1x1 opacity 0.01, pointerEvents none).

import { cleanup, signal, View, WebView } from "nsh";
import {
  buildYouTubeIframeHtml,
  emitYtEmbedEvent,
  registerYtEmbedCommandHandler,
  type YtEmbedCommand,
  type YtEmbedEvent,
} from "../../runtime/webview_audio_bridge";

interface WebViewHandle {
  injectJavaScript?: (script: string) => void;
}

export function EmbeddedYouTubeEngine() {
  const ref = signal<WebViewHandle | null>(null);
  const activeKey = signal("");
  const currentHtml = signal("");
  let playerReady = false;
  let pendingAfterReady: YtEmbedCommand | null = null;

  function sendJs(cmd: YtEmbedCommand): void {
    const handle = ref();
    if (!handle || typeof handle.injectJavaScript !== "function") return;
    try {
      handle.injectJavaScript(`window.__preetYtCmd && window.__preetYtCmd(${JSON.stringify(cmd)});`);
    } catch {
      // Ignore WebView errors.
    }
  }

  function dispatch(cmd: YtEmbedCommand): void {
    if (cmd.type === "load") {
      if (!activeKey()) {
        playerReady = false;
        pendingAfterReady = null;
        currentHtml.set(
          buildYouTubeIframeHtml({
            videoId: cmd.videoId,
            startSec: cmd.startSec,
            volumePct: cmd.volumePct,
          }),
        );
        activeKey.set(cmd.videoId);
        return;
      }
      if (!playerReady) {
        pendingAfterReady = cmd;
        return;
      }
      sendJs(cmd);
      return;
    }
    if (!playerReady) return;
    sendJs(cmd);
  }

  const unsub = registerYtEmbedCommandHandler(dispatch);
  cleanup(() => {
    unsub();
  });

  return (
    <If when={activeKey() !== ""}>
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: 1,
          height: 1,
          opacity: 0.01,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <WebView
          ref={(node) => {
            ref.set(node as unknown as WebViewHandle | null);
          }}
          html={currentHtml()}
          baseUrl="https://www.youtube.com"
          javaScriptEnabled={true}
          scrollable={false}
          onMessage={(ev) => {
            try {
              const parsed = JSON.parse(ev.data) as YtEmbedEvent;
              if (!parsed || typeof parsed.type !== "string") return;
              if (parsed.type === "ready") {
                playerReady = true;
                if (pendingAfterReady) {
                  const cmd = pendingAfterReady;
                  pendingAfterReady = null;
                  sendJs(cmd);
                }
              }
              emitYtEmbedEvent(parsed);
            } catch {
              // Ignore malformed messages.
            }
          }}
          style={{ width: 1, height: 1 }}
        />
      </View>
    </If>
  );
}
