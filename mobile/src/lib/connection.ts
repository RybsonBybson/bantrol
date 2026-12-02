import { deviceId, type PairInfo, type WolInfo } from "@/lib/pairing";

export interface ReadyInfo {
  deviceName: string;
  inputEnabled: boolean;
  clients: number;
  token?: string;
  wol?: WolInfo;
}

export type PowerAction =
  | "sleep"
  | "shutdown"
  | "restart"
  | "hibernate"
  | "lock";

export interface ConnectionHandlers {
  onReady: (info: ReadyInfo) => void;
  onFrame: (url: string) => void;
  onError: (message: string) => void;
  onClose: () => void;
  /** Reports the adaptive stream level: 0 = full, 1 = reduced, 2 = low. */
  onQuality?: (level: number) => void;
  /** A command from the desktop control window. */
  onControl?: (message: Record<string, unknown>) => void;
}

/**
 * Sends a single power command on a short-lived connection. Used from the
 * saved-devices list, where the phone is not in remote-control mode.
 */
export function sendPowerAction(
  info: PairInfo,
  deviceName: string,
  action: PowerAction,
  timeoutMs = 5000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const socket = new WebSocket(`ws://${info.host}:${info.port}/ws`);
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Already closed.
      }
      if (error) reject(error);
      else resolve();
    };
    const timer = window.setTimeout(
      () => finish(new Error("Komputer nie odpowiedział.")),
      timeoutMs,
    );

    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          type: "hello",
          code: info.code,
          name: deviceName,
          deviceId: info.deviceId ?? deviceId(),
          token: info.token,
        }),
      );

    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      try {
        const message = JSON.parse(event.data) as { type?: string; message?: string };
        if (message.type === "ready") {
          socket.send(JSON.stringify({ type: "power", action }));
          // Give the frame a moment to flush before the socket closes.
          window.setTimeout(() => finish(), 150);
        } else if (message.type === "error") {
          finish(new Error(message.message ?? "Nie udało się połączyć."));
        }
      } catch {
        // Ignore malformed messages.
      }
    };

    socket.onerror = () => finish(new Error("Nie udało się połączyć z komputerem."));
    socket.onclose = () => finish(new Error("Komputer nie odpowiedział."));
  });
}

export class RemoteConnection {
  private socket: WebSocket | null = null;
  private currentFrame: string | null = null;
  private closedByUser = false;
  private failed = false;
  private lastMessageAt = 0;
  private heartbeat: number | null = null;
  private moveFrame: number | null = null;
  private moveFrameIsRaf = false;
  private pendingMove: { x: number; y: number } | null = null;
  /** Rolling frame interval and ping latency, in milliseconds. */
  private frameEma = 0;
  private latencyEma = 0;
  private lastFrameAt = 0;
  private lastPingAt = 0;
  private qualityLevel = 0;
  private connectedAt = 0;
  private baselineFrame = 0;
  private lastTuneAt = 0;
  private goodTicks = 0;

  connect(info: PairInfo, deviceName: string, handlers: ConnectionHandlers) {
    this.close();
    this.closedByUser = false;
    this.failed = false;
    this.frameEma = 0;
    this.latencyEma = 0;
    this.lastFrameAt = 0;
    this.lastPingAt = 0;
    this.qualityLevel = 0;
    this.baselineFrame = 0;
    this.lastTuneAt = 0;
    this.goodTicks = 0;

    const socket = new WebSocket(`ws://${info.host}:${info.port}/ws`);
    socket.binaryType = "blob";
    this.socket = socket;

    socket.onopen = () => {
      this.lastMessageAt = Date.now();
      this.connectedAt = Date.now();
      this.startHeartbeat();
      socket.send(
        JSON.stringify({
          type: "hello",
          code: info.code,
          name: deviceName,
          deviceId: info.deviceId ?? deviceId(),
          token: info.token,
        }),
      );
    };

    socket.onmessage = (event) => {
      // A replaced socket must never feed the new session with old frames.
      if (this.socket !== socket) return;
      // Any traffic proves the link is alive. The desktop also sends a ping
      // every few seconds, so a silent socket is detected even if frames stop.
      this.lastMessageAt = Date.now();
      if (typeof event.data === "string") {
        try {
          const message = JSON.parse(event.data) as {
            type?: string;
            message?: string;
            deviceName?: string;
            inputEnabled?: boolean;
            clients?: number;
            token?: string;
            wol?: {
              supported?: boolean;
              enabled?: boolean;
              mac?: string | null;
              broadcast?: string | null;
            };
          };
          if (message.type === "control") {
            handlers.onControl?.(message as Record<string, unknown>);
            return;
          }
          if (message.type === "ping") {
            this.send({ type: "pong" });
            return;
          }
          if (message.type === "pong") {
            if (this.lastPingAt > 0) {
              const sample = Date.now() - this.lastPingAt;
              this.latencyEma =
                this.latencyEma > 0
                  ? this.latencyEma * 0.7 + sample * 0.3
                  : sample;
            }
            return;
          }
          if (message.type === "ready") {
            // A fresh session starts at full quality; the tuner lowers it again
            // only if this link actually turns out to be slow.
            this.setQuality(0, handlers);
            handlers.onReady({
              deviceName: message.deviceName ?? info.name,
              inputEnabled: message.inputEnabled ?? true,
              clients: message.clients ?? 1,
              token: message.token,
              wol: message.wol
                ? {
                    supported: message.wol.supported ?? false,
                    enabled: message.wol.enabled ?? false,
                    mac: message.wol.mac ?? null,
                    broadcast: message.wol.broadcast ?? null,
                  }
                : undefined,
            });
          } else if (message.type === "error") {
            this.failed = true;
            handlers.onError(
              message.message ?? "Nie udało się połączyć z komputerem.",
            );
          }
        } catch {
          // Ignore malformed messages.
        }
        return;
      }

      const blob =
        event.data instanceof Blob ? event.data : new Blob([event.data]);
      const now = Date.now();
      if (this.lastFrameAt > 0) {
        const interval = now - this.lastFrameAt;
        // Gaps longer than a few seconds are an idle tab or a reconnect, not a
        // congested link, so they must not drag the average down.
        if (interval > 0 && interval < 5000) {
          this.frameEma =
            this.frameEma > 0
              ? this.frameEma * 0.8 + interval * 0.2
              : interval;
        }
      }
      this.lastFrameAt = now;
      this.evaluateQuality(handlers);
      const next = URL.createObjectURL(blob);
      const previous = this.currentFrame;
      this.currentFrame = next;
      handlers.onFrame(next);
      if (previous) {
        window.setTimeout(() => URL.revokeObjectURL(previous), 1500);
      }
    };

    socket.onerror = () => {
      if (this.socket !== socket) return;
      this.failed = true;
      handlers.onError("Nie udało się połączyć. Sprawdź, czy komputer jest gotowy.");
    };

    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.stopHeartbeat();
      this.clearMoveFrame();
      this.pendingMove = null;
      if (!this.closedByUser && !this.failed) handlers.onClose();
    };
  }

  get connected() {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeat = window.setInterval(() => {
      if (this.socket?.readyState !== WebSocket.OPEN) return;
      // No traffic for a while means the phone lost Wi-Fi or the desktop went
      // away. Closing the socket makes the UI react immediately instead of
      // waiting for the operating system's much slower TCP timeout.
      if (Date.now() - this.lastMessageAt > 9000) {
        this.stopHeartbeat();
        try {
          this.socket.close();
        } catch {
          // Already closing.
        }
        return;
      }
      this.lastPingAt = Date.now();
      this.send({ type: "ping" });
    }, 2500);
  }

  /**
   * Streams a lower resolution and frame rate when the phone's Wi-Fi cannot
   * keep up. Input stays on its own channel, so the cursor remains responsive
   * even while the preview is downgraded.
   */
  private evaluateQuality(handlers: ConnectionHandlers) {
    const now = Date.now();
    if (this.frameEma <= 0 || this.connectedAt === 0) return;

    // Establish what a healthy frame interval looks like on this link before
    // asking the desktop to change anything.
    if (this.baselineFrame === 0) {
      if (now - this.connectedAt < 4000) return;
      this.baselineFrame = Math.min(this.frameEma, 1000);
    }

    // Re-evaluate at most every three seconds so a single hiccup cannot make
    // the stream jump between quality levels.
    if (now - this.lastTuneAt < 3000) return;
    this.lastTuneAt = now;

    const target =
      this.qualityLevel === 2
        ? Math.max(this.baselineFrame, 1000 / 6)
        : this.qualityLevel === 1
          ? Math.max(this.baselineFrame, 1000 / 10)
          : this.baselineFrame;
    const ratio = target > 0 ? this.frameEma / target : 1;
    const latency = this.latencyEma;

    let next = this.qualityLevel;
    if (ratio > 2 || latency > 280) {
      next = 2;
      this.goodTicks = 0;
    } else if (ratio > 1.45 || latency > 150) {
      next = Math.max(next, 1);
      this.goodTicks = 0;
    } else if (ratio < 1.2 && latency < 100) {
      // Two calm checks in a row before restoring bandwidth, so the preview
      // does not immediately drop again after a brief lull.
      this.goodTicks += 1;
      if (this.goodTicks >= 2) {
        next = Math.max(0, next - 1);
        this.goodTicks = 0;
      }
    } else {
      this.goodTicks = 0;
    }

    if (next !== this.qualityLevel) this.setQuality(next, handlers);
  }

  private setQuality(level: number, handlers: ConnectionHandlers) {
    this.qualityLevel = level;
    handlers.onQuality?.(level);
    this.send({ type: "tune", level });
  }

  private stopHeartbeat() {
    if (this.heartbeat !== null) {
      window.clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  private clearMoveFrame() {
    if (this.moveFrame === null) return;
    if (this.moveFrameIsRaf) {
      window.cancelAnimationFrame(this.moveFrame);
    } else {
      window.clearTimeout(this.moveFrame);
    }
    this.moveFrame = null;
  }

  /**
   * Coalesces pointer moves to one message per animation frame and always
   * sends the newest position. A slow link can therefore never build a queue
   * of stale positions, and the cursor never freezes at an old coordinate.
   */
  private queueMove(x: number, y: number) {
    this.pendingMove = { x, y };
    if (this.moveFrame !== null) return;

    if (typeof window.requestAnimationFrame === "function") {
      this.moveFrameIsRaf = true;
      this.moveFrame = window.requestAnimationFrame(() => {
        this.moveFrame = null;
        this.flushMove();
      });
    } else {
      this.moveFrameIsRaf = false;
      this.moveFrame = window.setTimeout(() => {
        this.moveFrame = null;
        this.flushMove();
      }, 16);
    }
  }

  private flushMove() {
    this.clearMoveFrame();
    const next = this.pendingMove;
    this.pendingMove = null;
    if (next) {
      this.send({ type: "pointer", action: "move", x: next.x, y: next.y });
    }
  }

  private send(payload: Record<string, unknown>) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(payload));
    }
  }

  pointer(
    action: "move" | "down" | "up" | "click",
    x: number,
    y: number,
    button: "left" | "right" = "left",
  ) {
    if (action === "move") {
      this.queueMove(x, y);
      return;
    }
    // A click must land where the user sees the cursor, so flush any move that
    // is still waiting for the next frame before sending it.
    this.flushMove();
    this.send({ type: "pointer", action, x, y, button });
  }

  scroll(dx: number, dy: number) {
    this.send({ type: "pointer", action: "scroll", dx, dy });
  }

  key(name: string, action: "click" | "down" | "up" = "click") {
    this.send({ type: "key", key: name, action });
  }

  text(value: string) {
    if (!value) return;
    this.send({ type: "text", text: value });
  }

  /** Asks the computer to sleep, shut down, restart, hibernate or lock. */
  power(action: PowerAction) {
    this.send({ type: "power", action });
  }

  /** Tells the desktop control window what this phone currently shows. */
  reportState(state: Record<string, unknown>) {
    this.send({ type: "phone_state", state });
  }

  /** Asks the desktop to stream its next physical display. */
  switchMonitor() {
    this.send({ type: "monitor" });
  }

  /** Opens a web address in the computer's default browser. */
  openUrl(url: string) {
    const trimmed = url.trim();
    if (!trimmed) return;
    this.send({ type: "open", url: trimmed });
  }

  close() {
    this.closedByUser = true;
    this.stopHeartbeat();
    this.clearMoveFrame();
    this.pendingMove = null;
    if (this.currentFrame) {
      URL.revokeObjectURL(this.currentFrame);
      this.currentFrame = null;
    }
    this.socket?.close();
    this.socket = null;
  }
}
