import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CameraOff,
  Download,
  Eye,
  EyeOff,
  Keyboard,
  Loader2,
  Lock,
  LogOut,
  Maximize2,
  Minimize2,
  Monitor,
  MonitorSmartphone,
  Moon,
  MousePointerClick,
  Play,
  Power,
  PowerOff,
  QrCode,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanLine,
  SlidersHorizontal,
  Snowflake,
  Timer,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  RemoteConnection,
  sendPowerAction,
  type PowerAction,
  type ReadyInfo,
} from "@/lib/connection";
import { usePullToRefresh } from "@/lib/use-pull-to-refresh";
import {
  clearDeviceCredentials,
  deviceId,
  deviceKey,
  discoverComputers,
  isTauri,
  lastSeenLabel,
  loadDevices,
  markDeviceSeen,
  parsePairingLink,
  removeDevice,
  saveDevice,
  syncDeviceAddresses,
  updateDeviceToken,
  updateDeviceWol,
  wakeComputer,
  type DiscoveredComputer,
  type PairInfo,
} from "@/lib/pairing";
import {
  checkMobileUpdate,
  downloadAndInstall,
  type MobileUpdate,
} from "@/lib/updates";

const APP_VERSION = __APP_VERSION__;
const DEMO = !isTauri();

type ThemeMode = "system" | "light" | "dark";
type Screen = "boot" | "pair" | "connecting" | "remote";
type HomeTab = "pair" | "devices";
type UpdateState = "idle" | "downloading" | "installing";

interface Point {
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function phoneName() {
  try {
    const stored = localStorage.getItem("bantrol.mobile.name");
    if (stored) return stored;
    const name = `Telefon ${Math.floor(10 + Math.random() * 90)}`;
    localStorage.setItem("bantrol.mobile.name", name);
    return name;
  } catch {
    return "Telefon";
  }
}

function useMobileTheme() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const stored = localStorage.getItem("bantrol.mobile.theme");
      if (stored === "light" || stored === "dark" || stored === "system") {
        return stored;
      }
    } catch {
      // Fall through to system.
    }
    return "system";
  });
  const [systemDark, setSystemDark] = useState(() =>
    typeof window === "undefined"
      ? true
      : window.matchMedia("(prefers-color-scheme: dark)").matches,
  );

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);

  const dark = theme === "dark" || (theme === "system" && systemDark);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    try {
      localStorage.setItem("bantrol.mobile.theme", theme);
    } catch {
      // Ignore storage failures.
    }
  }, [dark, theme]);

  return { theme, dark, setTheme };
}

function ThemeToggle({
  theme,
  onChange,
  className = "",
}: {
  theme: ThemeMode;
  onChange: (mode: ThemeMode) => void;
  className?: string;
}) {
  return (
    <Select
      value={theme}
      onValueChange={(value) => onChange(value as ThemeMode)}
    >
      <SelectTrigger
        aria-label="Jasność"
        className={`h-10 text-xs ${className}`}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="light">Jasny</SelectItem>
        <SelectItem value="dark">Ciemny</SelectItem>
        <SelectItem value="system">System</SelectItem>
      </SelectContent>
    </Select>
  );
}

function Logo({ className = "size-12" }: { className?: string }) {
  return <img src="/bantrol-logo.svg" alt="Logo Bantrol" className={className} />;
}

function BootScreen() {
  return (
    <motion.div
      key="boot"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="flex h-full flex-col items-center justify-center gap-7 px-8 safe-top safe-bottom"
    >
      <div className="relative flex size-28 items-center justify-center">
        <motion.span
          className="absolute inset-0 rounded-[2.25rem] bg-secondary/25"
          animate={{ scale: [1, 1.09, 1], opacity: [0.7, 0.3, 0.7] }}
          transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.div
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 200, damping: 18 }}
        >
          <Logo className="size-20" />
        </motion.div>
      </div>
      <div className="text-center">
        <p className="text-2xl font-bold tracking-tight">Bantrol</p>
        <p className="mt-2 text-sm text-muted-foreground">
          Sprawdzamy, czy wszystko gotowe…
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        {[0, 1, 2].map((index) => (
          <motion.span
            key={index}
            className="size-2 rounded-full bg-accent"
            animate={{ opacity: [0.25, 1, 0.25], y: [0, -3, 0] }}
            transition={{
              duration: 1.1,
              repeat: Infinity,
              delay: index * 0.16,
              ease: "easeInOut",
            }}
          />
        ))}
      </div>
    </motion.div>
  );
}

function ConnectingScreen({
  computer,
  onCancel,
}: {
  computer: PairInfo;
  onCancel: () => void;
}) {
  return (
    <motion.div
      key="connecting"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="flex h-full flex-col items-center justify-center gap-8 px-8 safe-top safe-bottom"
    >
      <div className="relative flex size-32 items-center justify-center">
        <motion.span
          className="absolute inset-0 rounded-full bg-primary/15"
          animate={{ scale: [0.85, 1.1, 0.85], opacity: [0.9, 0.3, 0.9] }}
          transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.span
          className="absolute inset-4 rounded-full bg-primary/20"
          animate={{ scale: [1, 0.9, 1] }}
          transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
        />
        <Logo className="relative size-16" />
      </div>
      <div className="text-center">
        <p className="text-2xl font-bold tracking-tight">
          Łączymy z komputerem
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {computer.name}. To potrwa tylko chwilę.
        </p>
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="rounded-2xl bg-card px-5 py-3 text-sm font-semibold"
      >
        Anuluj
      </button>
    </motion.div>
  );
}

/**
 * Camera preview with a clear reticle. The native scanner is only a fallback,
 * because it cannot draw framing corners inside its own preview.
 */
function ScannerOverlay({
  onResult,
  onClose,
  onFallback,
}: {
  onResult: (raw: string) => void;
  onClose: () => void;
  onFallback: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const resultRef = useRef(onResult);
  resultRef.current = onResult;
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let frame = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        if (stopped) return;
        setReady(true);

        const { default: jsQR } = await import("jsqr");
        const tick = () => {
          if (stopped) return;
          if (video.readyState >= video.HAVE_ENOUGH_DATA && video.videoWidth) {
            const scale = Math.min(1, 640 / video.videoWidth);
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            context?.drawImage(video, 0, 0, canvas.width, canvas.height);
            const image = context?.getImageData(
              0,
              0,
              canvas.width,
              canvas.height,
            );
            if (image) {
              const code = jsQR(image.data, image.width, image.height, {
                inversionAttempts: "dontInvert",
              });
              if (code?.data) {
                stopped = true;
                resultRef.current(code.data);
                return;
              }
            }
          }
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      } catch {
        if (!stopped) {
          setReady(false);
          setFailed(true);
        }
      }
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 bg-black"
    >
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className="h-full w-full object-cover"
      />

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-8 px-8 safe-top safe-bottom">
        <div className="relative aspect-square w-[74vw] max-w-[320px]">
          <div className="absolute inset-0 rounded-[2rem] shadow-[0_0_0_9999px_rgba(10,13,18,0.62)]" />
          <span className="absolute left-0 top-0 size-11 rounded-tl-[2rem] border-l-4 border-t-4 border-[#ee6c4d]" />
          <span className="absolute right-0 top-0 size-11 rounded-tr-[2rem] border-r-4 border-t-4 border-[#ee6c4d]" />
          <span className="absolute bottom-0 left-0 size-11 rounded-bl-[2rem] border-b-4 border-l-4 border-[#ee6c4d]" />
          <span className="absolute bottom-0 right-0 size-11 rounded-br-[2rem] border-b-4 border-r-4 border-[#ee6c4d]" />
          {ready && (
            <motion.span
              className="absolute inset-x-3 h-0.5 rounded-full bg-[#e0fbfc]/80"
              initial={{ top: "12%", opacity: 0.2 }}
              animate={{ top: ["12%", "88%", "12%"], opacity: [0.2, 0.9, 0.2] }}
              transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
            />
          )}
        </div>
        <p className="rounded-full bg-black/45 px-4 py-2 text-center text-sm font-semibold text-[#e0fbfc]">
          Skieruj kamerę na kod QR na komputerze
        </p>
      </div>

      <button
        type="button"
        onClick={onClose}
        aria-label="Zamknij skaner"
        style={{ top: "calc(1rem + var(--safe-top))" }}
        className="absolute right-4 flex size-11 items-center justify-center rounded-2xl bg-black/50 text-[#e0fbfc]"
      >
        <X className="size-5" />
      </button>

      {!ready && !failed && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="size-8 animate-spin text-[#98c1d9]" />
        </div>
      )}

      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-10 text-center">
          <CameraOff className="size-10 text-[#98c1d9]" />
          <p className="text-sm font-semibold text-[#e0fbfc]">
            Nie udało się włączyć aparatu. Sprawdź uprawnienia.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onFallback}
              className="rounded-2xl bg-[#ee6c4d] px-4 py-2.5 text-sm font-bold text-[#e0fbfc]"
            >
              Skaner systemowy
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-2xl bg-[#212833] px-4 py-2.5 text-sm font-bold text-[#e0fbfc]"
            >
              Zamknij
            </button>
          </div>
        </div>
      )}
    </motion.div>
  );
}

/** Fluid, icon-only tabs that switch between pairing and saved devices. */
function BottomTabs({
  tab,
  onChange,
}: {
  tab: HomeTab;
  onChange: (tab: HomeTab) => void;
}) {
  const items: Array<{ id: HomeTab; icon: typeof QrCode; label: string }> = [
    { id: "pair", icon: QrCode, label: "Parowanie" },
    { id: "devices", icon: MonitorSmartphone, label: "Urządzenia" },
  ];

  return (
    <div className="mx-auto flex w-full max-w-xs items-center gap-1 rounded-3xl bg-card p-1.5">
      {items.map((item) => {
        const Icon = item.icon;
        const active = tab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            aria-label={item.label}
            aria-current={active ? "page" : undefined}
            className="relative flex h-12 flex-1 items-center justify-center rounded-2xl"
          >
            {active && (
              <motion.span
                layoutId="bottom-tab"
                className="absolute inset-0 rounded-2xl bg-primary"
                transition={{ type: "spring", stiffness: 380, damping: 32 }}
              />
            )}
            <Icon
              className={`relative size-5 ${
                active ? "text-primary-foreground" : "text-muted-foreground"
              }`}
            />
          </button>
        );
      })}
    </div>
  );
}

function PairPanel({
  scanning,
  finding,
  manualCode,
  onScan,
  onManualCodeChange,
}: {
  scanning: boolean;
  finding: boolean;
  manualCode: string;
  onScan: () => void;
  onManualCodeChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <motion.button
        type="button"
        onClick={onScan}
        disabled={scanning}
        whileTap={{ scale: 0.98 }}
        className="flex items-center justify-center gap-3 rounded-3xl bg-accent px-5 py-5 text-base font-bold text-accent-foreground disabled:opacity-70"
      >
        {scanning ? (
          <Loader2 className="size-5 animate-spin" />
        ) : (
          <QrCode className="size-5" />
        )}
        {scanning ? "Otwieramy aparat…" : "Zeskanuj kod QR"}
      </motion.button>

      <div className="rounded-3xl bg-card p-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          <Keyboard className="size-3.5" />
          Wpisz kod z komputera
        </div>
        <input
          value={manualCode}
          onChange={(event) =>
            onManualCodeChange(
              event.target.value.replace(/\D/g, "").slice(0, 6),
            )
          }
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="000000"
          aria-label="Kod parowania"
          disabled={finding}
          className="mt-3 h-14 w-full rounded-2xl bg-secondary/20 px-4 text-center text-xl font-bold tracking-[0.5em] tabular-nums outline-none placeholder:tracking-[0.5em] placeholder:text-muted-foreground/50 disabled:opacity-60"
        />
        <div className="mt-3 flex min-h-5 items-center justify-center gap-2 text-[11px] font-semibold text-muted-foreground">
          {finding ? (
            <>
              <Loader2 className="size-3.5 animate-spin" />
              Szukamy komputera…
            </>
          ) : manualCode.length === 6 ? (
            "Łączymy…"
          ) : (
            "Połączymy automatycznie po wpisaniu 6 cyfr."
          )}
        </div>
      </div>
    </div>
  );
}

function DevicesPanel({
  devices,
  onlineKeys,
  onConnect,
  onPower,
  onForget,
  onGoToPair,
}: {
  devices: PairInfo[];
  onlineKeys: Set<string>;
  onConnect: (device: PairInfo) => void;
  onPower: (device: PairInfo, online: boolean) => void;
  onForget: (device: PairInfo) => void;
  onGoToPair: () => void;
}) {
  if (!devices.length) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-3xl bg-card px-6 py-10 text-center">
        <MonitorSmartphone className="size-9 text-muted-foreground" />
        <p className="text-sm font-semibold">Brak zapisanych komputerów</p>
        <button
          type="button"
          onClick={onGoToPair}
          className="flex items-center gap-2 rounded-2xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground"
        >
          <QrCode className="size-4" />
          Dodaj komputer
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <AnimatePresence initial={false}>
        {devices.map((device) => {
          const online = onlineKeys.has(deviceKey(device));
          const canWake = Boolean(device.mac && device.wolEnabled);
          const seen = online ? null : lastSeenLabel(device.lastSeen);
          return (
            <motion.div
              key={deviceKey(device)}
              layout
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: -12 }}
              className="flex items-center gap-2.5 rounded-3xl bg-card px-3 py-2.5"
            >
              <span className="relative flex size-10 shrink-0 items-center justify-center rounded-2xl bg-secondary/25">
                <Monitor className="size-5" />
                <span
                  className={`absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-card transition-colors ${
                    online ? "bg-emerald-400" : "bg-muted-foreground/40"
                  }`}
                />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{device.name}</p>
                <p className="truncate text-[10px] text-muted-foreground">
                  {online
                    ? "Online"
                    : seen
                      ? `Ostatnio widziano ${seen}`
                      : canWake
                        ? "Wybudź z telefonu"
                        : "Offline"}
                </p>
              </div>
              <button
                type="button"
                aria-label={`Zasilanie ${device.name}`}
                title="Zasilanie"
                onClick={() => onPower(device, online)}
                className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${
                  canWake
                    ? "bg-accent/15 text-accent"
                    : "bg-secondary/20 text-muted-foreground"
                }`}
              >
                <Power className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => onConnect(device)}
                className="flex shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
              >
                <Play className="size-3.5" />
                Steruj
              </button>
              <button
                type="button"
                aria-label={`Usuń ${device.name}`}
                title="Usuń"
                onClick={() => onForget(device)}
                className="flex size-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground"
              >
                <Trash2 className="size-4" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

const POWER_ACTIONS: Array<{
  action: PowerAction;
  label: string;
  icon: typeof Power;
  confirm: boolean;
  danger?: boolean;
}> = [
  { action: "sleep", label: "Uśpij", icon: Moon, confirm: false },
  { action: "hibernate", label: "Hibernacja", icon: Snowflake, confirm: true },
  { action: "restart", label: "Restart", icon: RotateCw, confirm: true, danger: true },
  { action: "shutdown", label: "Wyłącz", icon: PowerOff, confirm: true, danger: true },
  { action: "lock", label: "Zablokuj", icon: Lock, confirm: false },
];

const POWER_QUESTION: Record<PowerAction, string> = {
  sleep: "Uśpić komputer?",
  shutdown: "Wyłączyć komputer?",
  restart: "Zrestartować komputer?",
  hibernate: "Włączyć hibernację?",
  lock: "Zablokować ekran?",
};

function PowerSheet({
  device,
  online,
  onClose,
  onWake,
  onPower,
  onForget,
}: {
  device: PairInfo;
  online: boolean;
  onClose: () => void;
  onWake: () => Promise<void>;
  onPower: (action: PowerAction) => Promise<void>;
  onForget: () => void;
}) {
  const reduce = useReducedMotion();
  const [confirming, setConfirming] = useState<PowerAction | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [waking, setWaking] = useState(false);
  const canWake = Boolean(device.mac && device.wolEnabled);
  const seen = online ? null : lastSeenLabel(device.lastSeen);

  // A dangerous action needs a second tap, but the confirmation quietly
  // expires so the sheet never gets stuck in a half-armed state.
  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  // The computer takes a while to boot and announce itself. Keep a clear
  // "waking" state until discovery sees it, then settle on Online.
  useEffect(() => {
    if (!waking) return;
    if (online) {
      setWaking(false);
      setFailed(null);
      setNotice("Komputer jest online.");
      return;
    }
    const timer = window.setTimeout(() => {
      setWaking(false);
      setFailed(
        "Komputer jeszcze nie odpowiedział. Sprawdź, czy wybudzanie jest włączone.",
      );
    }, 45000);
    return () => window.clearTimeout(timer);
  }, [waking, online]);

  async function wake() {
    setPending(true);
    setFailed(null);
    setNotice(null);
    setWaking(false);
    try {
      await onWake();
      setWaking(true);
    } catch {
      setFailed("Nie udało się wybudzić komputera.");
    } finally {
      setPending(false);
    }
  }

  async function run(action: PowerAction) {
    setPending(true);
    setFailed(null);
    try {
      await onPower(action);
      setConfirming(null);
      setNotice("Wysłano do komputera.");
      window.setTimeout(onClose, 800);
    } catch {
      setFailed("Nie udało się wykonać akcji.");
    } finally {
      setPending(false);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 px-3 pb-3 safe-bottom"
    >
      <motion.div
        initial={reduce ? undefined : { y: 60, opacity: 0.4 }}
        animate={reduce ? undefined : { y: 0, opacity: 1 }}
        exit={reduce ? undefined : { y: 60, opacity: 0 }}
        transition={{ type: "spring", stiffness: 320, damping: 32 }}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-[2rem] bg-card p-5"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{device.name}</p>
            <p className="text-[11px] text-muted-foreground">
              {waking && !online ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="size-3 animate-spin" />
                  Wybudzanie… oczekujemy na połączenie
                </span>
              ) : online ? (
                "Online"
              ) : seen ? (
                `Ostatnio widziano ${seen}`
              ) : canWake ? (
                "Możesz go wybudzić"
              ) : (
                "Offline"
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij"
            className="flex size-9 items-center justify-center rounded-xl bg-secondary/20 text-muted-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        {confirming && (
          <p className="mt-4 flex items-center justify-center gap-2 rounded-2xl bg-accent/12 px-4 py-2.5 text-xs font-semibold text-accent">
            <AlertTriangle className="size-4 shrink-0" />
            {POWER_QUESTION[confirming]}
          </p>
        )}

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => void wake()}
            disabled={!canWake || pending || waking}
            className={`flex items-center gap-2 rounded-2xl px-4 py-3.5 text-xs font-bold disabled:opacity-35 ${
              canWake
                ? "bg-accent text-accent-foreground"
                : "bg-secondary/15 text-muted-foreground"
            }`}
          >
            {waking ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Power className="size-4" />
            )}
            {waking ? "Wybudzanie…" : "Wybudź"}
          </button>
          {POWER_ACTIONS.map((item) => {
            const Icon = item.icon;
            const armed = confirming === item.action;
            const disabled = pending || !online;
            return (
              <button
                key={item.action}
                type="button"
                onClick={() => {
                  if (disabled) return;
                  if (item.confirm && !armed) {
                    setConfirming(item.action);
                    return;
                  }
                  void run(item.action);
                }}
                disabled={disabled}
                className={`flex items-center gap-2 rounded-2xl px-4 py-3.5 text-xs font-bold disabled:opacity-35 ${
                  armed
                    ? "bg-accent text-accent-foreground"
                    : item.danger
                      ? "bg-accent/12 text-accent"
                      : "bg-secondary/15 text-foreground"
                }`}
              >
                <Icon className="size-4" />
                {armed ? "Potwierdź" : item.label}
              </button>
            );
          })}
        </div>

        {!canWake && (
          <p className="mt-3 text-center text-[11px] text-muted-foreground">
            Włącz Wake-on-LAN w systemie, aby budzić komputer.
          </p>
        )}
        {!online && (
          <p className="mt-3 text-center text-[11px] text-muted-foreground">
            Uśpienie i wyłączenie działają, gdy komputer jest online.
          </p>
        )}

        {notice && (
          <p className="mt-3 text-center text-[11px] font-semibold text-accent">
            {notice}
          </p>
        )}
        {failed && (
          <p className="mt-3 text-center text-[11px] font-semibold text-accent">
            {failed}
          </p>
        )}

        <button
          type="button"
          onClick={onForget}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl py-3 text-xs font-bold text-muted-foreground"
        >
          <Trash2 className="size-3.5" />
          Usuń komputer
        </button>
      </motion.div>
    </motion.div>
  );
}

function HomeScreen({
  tab,
  devices,
  error,
  update,
  updateState,
  updateProgress,
  scanning,
  finding,
  manualCode,
  theme,
  version,
  onThemeChange,
  onTabChange,
  onScan,
  onManualCodeChange,
  onInstallUpdate,
  onConnect,
  onPower,
  onForget,
  onlineKeys,
  onDismissError,
  onDemo,
  onRefresh,
}: {
  tab: HomeTab;
  devices: PairInfo[];
  error: string | null;
  update: MobileUpdate | null;
  updateState: UpdateState;
  updateProgress: number;
  scanning: boolean;
  finding: boolean;
  manualCode: string;
  theme: ThemeMode;
  version: string;
  onThemeChange: (mode: ThemeMode) => void;
  onTabChange: (tab: HomeTab) => void;
  onScan: () => void;
  onManualCodeChange: (value: string) => void;
  onInstallUpdate: () => void;
  onConnect: (device: PairInfo) => void;
  onPower: (device: PairInfo, online: boolean) => void;
  onForget: (device: PairInfo) => void;
  onlineKeys: Set<string>;
  onDismissError: () => void;
  onDemo: () => void;
  onRefresh: () => Promise<void> | void;
}) {
  const reduce = useReducedMotion();
  const { ref, pull, refreshing } = usePullToRefresh(onRefresh);

  return (
    <motion.div
      ref={ref}
      key="home"
      initial={reduce ? undefined : { opacity: 0, y: 12 }}
      animate={reduce ? undefined : { opacity: 1, y: 0 }}
      exit={reduce ? undefined : { opacity: 0, y: -10 }}
      transition={{ duration: 0.28, ease: "easeOut" }}
      className="flex h-full flex-col overflow-y-auto px-5 safe-top safe-bottom"
    >
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col">
        {(pull > 0 || refreshing) && (
          <div
            className="flex shrink-0 items-center justify-center overflow-hidden"
            style={{ height: refreshing ? 36 : Math.max(0, pull * 0.6) }}
          >
            <RefreshCw
              className={`size-4 text-muted-foreground ${
                refreshing ? "animate-spin" : ""
              }`}
              style={{
                opacity: refreshing ? 1 : Math.min(1, pull / 45),
                transform: refreshing ? undefined : `rotate(${pull * 3}deg)`,
              }}
            />
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Logo className="size-9 shrink-0" />
            <span className="min-w-0 truncate text-lg font-bold tracking-tight">
              Bantrol
            </span>
          </div>
          <ThemeToggle
            theme={theme}
            onChange={onThemeChange}
            className="w-[132px] shrink-0"
          />
        </div>

        <div className="flex flex-1 flex-col justify-center gap-4 py-6">
          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="flex items-start gap-3 rounded-2xl bg-accent/15 px-4 py-3 text-sm font-semibold text-accent"
              >
                <span className="min-w-0 flex-1">{error}</span>
                <button
                  type="button"
                  aria-label="Zamknij komunikat"
                  onClick={onDismissError}
                >
                  <X className="size-4" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {update && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center gap-3 rounded-2xl bg-primary/10 p-4"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
                {updateState === "idle" ? (
                  <Download className="size-5" />
                ) : (
                  <Loader2 className="size-5 animate-spin" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">Nowa wersja {update.version}</p>
                <p className="text-xs text-muted-foreground">
                  {updateState === "downloading"
                    ? `Pobieranie… ${updateProgress}%`
                    : updateState === "installing"
                      ? "Uruchamiamy instalator…"
                      : "Pobierz i zainstaluj najnowszą wersję."}
                </p>
              </div>
              <button
                type="button"
                onClick={onInstallUpdate}
                disabled={updateState !== "idle"}
                className="shrink-0 rounded-xl bg-card px-3 py-2 text-xs font-bold disabled:opacity-50"
              >
                Zaktualizuj
              </button>
            </motion.div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={reduce ? undefined : { opacity: 0, y: 8 }}
              animate={reduce ? undefined : { opacity: 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
            >
              {tab === "pair" ? (
                <PairPanel
                  scanning={scanning}
                  finding={finding}
                  manualCode={manualCode}
                  onScan={onScan}
                  onManualCodeChange={onManualCodeChange}
                />
              ) : (
                <DevicesPanel
                  devices={devices}
                  onlineKeys={onlineKeys}
                  onConnect={onConnect}
                  onPower={onPower}
                  onForget={onForget}
                  onGoToPair={() => onTabChange("pair")}
                />
              )}
            </motion.div>
          </AnimatePresence>

          {DEMO && (
            <button
              type="button"
              onClick={onDemo}
              className="mx-auto text-[11px] font-semibold text-muted-foreground underline-offset-4 hover:underline"
            >
              Podgląd interfejsu
            </button>
          )}
        </div>

        <div className="flex flex-col gap-3 pb-2">
          <BottomTabs tab={tab} onChange={onTabChange} />
          <div className="flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ScanLine className="size-3.5" />
              Skaner działa tylko w aplikacji
            </span>
            <span>wersja {version}</span>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

function DemoScreen() {
  return (
    <div className="flex h-full w-full items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-3xl bg-[#212833] p-3">
        <div className="aspect-[16/10] overflow-hidden rounded-2xl bg-[#e0fbfc] p-4">
          <div className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[#ee6c4d]" />
            <span className="size-2 rounded-full bg-[#98c1d9]" />
            <span className="size-2 rounded-full bg-[#3d5a80]/50" />
            <span className="ml-2 h-2 w-24 rounded-full bg-[#98c1d9]/50" />
          </div>
          <div className="mt-4 grid h-[calc(100%-1.75rem)] grid-cols-[0.9fr_1.1fr] gap-3">
            <div className="rounded-xl bg-[#3d5a80] p-3">
              <div className="h-2 w-10 rounded-full bg-[#e0fbfc]/50" />
              <div className="mt-2 h-2 w-14 rounded-full bg-[#e0fbfc]/25" />
              <div className="mt-4 space-y-1.5">
                <div className="h-1.5 w-full rounded-full bg-[#e0fbfc]/20" />
                <div className="h-1.5 w-4/5 rounded-full bg-[#e0fbfc]/20" />
                <div className="h-1.5 w-2/3 rounded-full bg-[#e0fbfc]/20" />
              </div>
              <div className="mt-4 h-6 w-16 rounded-lg bg-[#ee6c4d]" />
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex-1 rounded-xl bg-[#98c1d9]/35 p-3">
                <div className="h-2 w-16 rounded-full bg-[#3d5a80]/40" />
                <div className="mt-3 grid grid-cols-3 gap-1.5">
                  <div className="h-8 rounded-lg bg-[#f3fdfe]" />
                  <div className="h-8 rounded-lg bg-[#f3fdfe]" />
                  <div className="h-8 rounded-lg bg-[#f3fdfe]" />
                </div>
              </div>
              <div className="h-10 rounded-xl bg-[#98c1d9]/20" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function RemoteScreen({
  ready,
  computer,
  frameUrl,
  demo,
  inputEnabled,
  showKeyboard,
  draft,
  fullscreenOn,
  privacy,
  streamLevel,
  onDraftChange,
  onSendEnter,
  onToggleKeyboard,
  onDisconnect,
  onFullscreen,
  onPower,
  onLock,
  onExitModes,
  onTogglePrivacy,
  onMove,
  onClick,
  onRightClick,
  onScroll,
  onKey,
  onText,
  onOpenUrl,
  onMonitor,
  sleepLeft,
  onSleepTimer,
  frameSize,
  onFrameSize,
}: {
  ready: ReadyInfo | null;
  computer: PairInfo | null;
  frameUrl: string | null;
  demo: boolean;
  inputEnabled: boolean;
  showKeyboard: boolean;
  draft: string;
  fullscreenOn: boolean;
  privacy: boolean;
  streamLevel: number;
  onDraftChange: (value: string) => void;
  onSendEnter: () => void;
  onToggleKeyboard: () => void;
  onDisconnect: () => void;
  onFullscreen: () => void;
  onPower: () => void;
  onLock: () => void;
  onExitModes: () => void;
  onTogglePrivacy: () => void;
  onMove: (x: number, y: number) => void;
  onClick: (x: number, y: number) => void;
  onRightClick: (x: number, y: number) => void;
  onScroll: (dx: number, dy: number) => void;
  onKey: (key: string, action?: "click" | "down" | "up") => void;
  onText: (value: string) => void;
  onOpenUrl: (url: string) => void;
  onMonitor: () => void;
  sleepLeft: number | null;
  onSleepTimer: (minutes: number | null) => void;
  frameSize: { width: number; height: number } | null;
  onFrameSize: (size: { width: number; height: number }) => void;
}) {
  const padRef = useRef<HTMLDivElement>(null);
  const [padSize, setPadSize] = useState({ width: 0, height: 0 });
  const [cursor, setCursor] = useState<Point>({ x: 0.5, y: 0.5 });
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const panRef = useRef(pan);
  panRef.current = pan;
  const [sensitivity, setSensitivity] = useState(() => {
    try {
      const stored = Number(localStorage.getItem("bantrol.mobile.sensitivity"));
      return Number.isFinite(stored) && stored >= 0.3 && stored <= 1.4
        ? stored
        : 0.8;
    } catch {
      return 0.8;
    }
  });
  const sensitivityRef = useRef(sensitivity);
  sensitivityRef.current = sensitivity;
  const [sensitivityOpen, setSensitivityOpen] = useState(false);
  const [timerOpen, setTimerOpen] = useState(false);
  const [pulse, setPulse] = useState<{
    left: number;
    top: number;
    id: number;
  } | null>(null);

  // A short vibration and a ring at the cursor make a tap feel deliberate
  // without covering the preview.
  function tapFeedback(x: number, y: number) {
    try {
      navigator.vibrate?.(8);
    } catch {
      // Vibration is optional.
    }
    const size = displayRef.current;
    const currentZoom = zoomRef.current;
    const currentPan = panRef.current;
    setPulse({
      left:
        size.width / 2 +
        (x * size.width - size.width / 2) * currentZoom +
        currentPan.x,
      top:
        size.height / 2 +
        (y * size.height - size.height / 2) * currentZoom +
        currentPan.y,
      id: Date.now(),
    });
  }

  useEffect(() => {
    if (!pulse) return;
    const timer = window.setTimeout(() => setPulse(null), 420);
    return () => window.clearTimeout(timer);
  }, [pulse]);

  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef({
    mode: "none" as "none" | "cursor",
    startCount: 0,
    startX: 0,
    startY: 0,
    startTime: 0,
    moved: false,
    startDist: 0,
    startZoom: 1,
    lastMidX: 0,
    lastMidY: 0,
  });
  const scrollAcc = useRef<Point>({ x: 0, y: 0 });

  const natural = frameSize ?? { width: 16, height: 10 };
  const display = useMemo(() => {
    if (!padSize.width || !padSize.height) return { width: 0, height: 0 };
    const scale = Math.min(
      padSize.width / natural.width,
      padSize.height / natural.height,
    );
    return {
      width: Math.max(natural.width * scale, 1),
      height: Math.max(natural.height * scale, 1),
    };
  }, [natural.width, natural.height, padSize.width, padSize.height]);
  const displayRef = useRef(display);
  displayRef.current = display;

  useEffect(() => {
    const element = padRef.current;
    if (!element) return;
    const update = () =>
      setPadSize({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function pushCursor(next: Point) {
    cursorRef.current = next;
    setCursor(next);
    onMove(next.x, next.y);
  }

  function resetZoom() {
    setZoom(1);
    zoomRef.current = 1;
    setPan({ x: 0, y: 0 });
    panRef.current = { x: 0, y: 0 };
  }

  function panBy(dx: number, dy: number) {
    const size = displayRef.current;
    const maxX = (size.width * (zoomRef.current - 1)) / 2;
    const maxY = (size.height * (zoomRef.current - 1)) / 2;
    const next = {
      x: clamp(panRef.current.x + dx, -maxX, maxX),
      y: clamp(panRef.current.y + dy, -maxY, maxY),
    };
    panRef.current = next;
    setPan(next);
  }

  // Modifiers are held down around the key so shortcuts such as Alt+Tab and
  // Ctrl+V behave exactly like on a physical keyboard.
  function chord(modifiers: string[], key: string) {
    for (const modifier of modifiers) onKey(modifier, "down");
    onKey(key, "down");
    onKey(key, "up");
    for (const modifier of [...modifiers].reverse()) onKey(modifier, "up");
  }

  function pointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!inputEnabled || privacy) return;
    event.preventDefault();
    setSensitivityOpen(false);
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    const state = gesture.current;
    const now = performance.now();

    if (pointers.current.size === 1) {
      // One finger always drives the remote cursor, zoomed in or not.
      state.startCount = 1;
      state.mode = "cursor";
      state.startX = event.clientX;
      state.startY = event.clientY;
      state.startTime = now;
      state.moved = false;
    } else if (pointers.current.size === 2) {
      const [first, second] = Array.from(pointers.current.values());
      state.startCount = 2;
      state.mode = "none";
      state.startX = (first.x + second.x) / 2;
      state.startY = (first.y + second.y) / 2;
      state.startDist = Math.hypot(first.x - second.x, first.y - second.y);
      state.startZoom = zoomRef.current;
      state.lastMidX = (first.x + second.x) / 2;
      state.lastMidY = (first.y + second.y) / 2;
      state.startTime = now;
      state.moved = false;
    } else if (pointers.current.size === 3) {
      const points = Array.from(pointers.current.values());
      const midX = points.reduce((sum, item) => sum + item.x, 0) / 3;
      const midY = points.reduce((sum, item) => sum + item.y, 0) / 3;
      state.startCount = 3;
      state.mode = "none";
      state.startX = midX;
      state.startY = midY;
      state.startDist = 0;
      state.lastMidX = midX;
      state.lastMidY = midY;
      state.startTime = now;
      state.moved = false;
    }
  }

  function pointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const point = pointers.current.get(event.pointerId);
    if (!point) return;

    const previous = { x: point.x, y: point.y };
    point.x = event.clientX;
    point.y = event.clientY;
    const state = gesture.current;

    if (pointers.current.size >= 3) {
      const points = Array.from(pointers.current.values());
      const midX = points.reduce((sum, item) => sum + item.x, 0) / points.length;
      const midY = points.reduce((sum, item) => sum + item.y, 0) / points.length;
      const dx = midX - state.lastMidX;
      const dy = midY - state.lastMidY;
      state.lastMidX = midX;
      state.lastMidY = midY;

      // Three fingers pan the zoomed image, keeping two fingers free for
      // smooth scrolling in every zoom level.
      if (zoomRef.current > 1.02) {
        panBy(dx, dy);
        state.moved = true;
      } else if (Math.hypot(midX - state.startX, midY - state.startY) > 10) {
        state.moved = true;
      }
      return;
    }

    if (pointers.current.size >= 2) {
      const [first, second] = Array.from(pointers.current.values());
      const midX = (first.x + second.x) / 2;
      const midY = (first.y + second.y) / 2;
      const distance = Math.hypot(first.x - second.x, first.y - second.y);

      // Pinch is the dedicated zoom gesture.
      if (
        state.startDist > 0 &&
        Math.abs(distance / state.startDist - 1) > 0.08
      ) {
        const next = clamp(
          state.startZoom * (distance / state.startDist),
          1,
          3,
        );
        zoomRef.current = next;
        setZoom(next);
        if (next <= 1.02) {
          panRef.current = { x: 0, y: 0 };
          setPan({ x: 0, y: 0 });
        }
        state.moved = true;
        state.lastMidX = midX;
        state.lastMidY = midY;
        return;
      }

      const dx = midX - state.lastMidX;
      const dy = midY - state.lastMidY;

      scrollAcc.current.x += dx;
      scrollAcc.current.y += dy;
      if (
        Math.abs(scrollAcc.current.x) >= 8 ||
        Math.abs(scrollAcc.current.y) >= 8
      ) {
        onScroll(-scrollAcc.current.x * 4, -scrollAcc.current.y * 4);
        scrollAcc.current = { x: 0, y: 0 };
      }
      if (Math.hypot(midX - state.startX, midY - state.startY) > 10) {
        state.moved = true;
      }

      state.lastMidX = midX;
      state.lastMidY = midY;
      return;
    }

    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    if (Math.abs(dx) + Math.abs(dy) < 0.01) return;
    if (
      Math.hypot(event.clientX - state.startX, event.clientY - state.startY) > 6
    ) {
      state.moved = true;
    }

    if (state.mode === "cursor") {
      const size = displayRef.current;
      // Zooming magnifies the image, so the same finger travel must cover a
      // smaller part of the remote screen. This keeps the cursor under the
      // finger and makes fine positioning much easier.
      const scale = zoomRef.current > 1.02 ? zoomRef.current : 1;
      const speed = sensitivityRef.current;
      const next = {
        x: clamp(
          cursorRef.current.x +
            (dx * speed) / Math.max(size.width * scale, 1),
          0,
          1,
        ),
        y: clamp(
          cursorRef.current.y +
            (dy * speed) / Math.max(size.height * scale, 1),
          0,
          1,
        ),
      };
      pushCursor(next);
    }
  }

  function pointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.delete(event.pointerId);
    const state = gesture.current;
    const duration = performance.now() - state.startTime;

    if (pointers.current.size === 0) {
      if (!state.moved && duration < 320) {
        const at = cursorRef.current;
        if (state.startCount >= 3) {
          // Three-finger tap is a comfortable way out of the keyboard and
          // fullscreen modes without aiming at a tiny edge button.
          try {
            navigator.vibrate?.(14);
          } catch {
            // Vibration is optional.
          }
          onExitModes();
        } else if (state.startCount === 2) {
          tapFeedback(at.x, at.y);
          onRightClick(at.x, at.y);
        } else {
          tapFeedback(at.x, at.y);
          onClick(at.x, at.y);
        }
      }
      state.mode = "none";
      state.startCount = 0;
      state.startDist = 0;
      scrollAcc.current = { x: 0, y: 0 };
    } else if (pointers.current.size === 1) {
      state.mode = "none";
      state.startDist = 0;
    } else {
      // Lifting one finger of a multi-finger gesture must not make the
      // remaining fingers look like they jumped across the screen.
      const points = Array.from(pointers.current.values());
      state.lastMidX =
        points.reduce((sum, item) => sum + item.x, 0) / points.length;
      state.lastMidY =
        points.reduce((sum, item) => sum + item.y, 0) / points.length;
      scrollAcc.current = { x: 0, y: 0 };
    }
  }

  function pointerCancel(event: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) {
      gesture.current.mode = "none";
      gesture.current.startCount = 0;
      gesture.current.startDist = 0;
    }
  }

  const dot = ready ? "bg-emerald-400" : "bg-accent";
  const cursorLeft =
    display.width / 2 +
    (cursor.x * display.width - display.width / 2) * zoom +
    pan.x;
  const cursorTop =
    display.height / 2 +
    (cursor.y * display.height - display.height / 2) * zoom +
    pan.y;
  const quickActions = [
    { label: "Esc", run: () => onKey("escape"), needsInput: true },
    { label: "Alt+Tab", run: () => chord(["alt"], "tab"), needsInput: true },
    { label: "Win+D", run: () => chord(["meta"], "d"), needsInput: true },
    { label: "Kopiuj", run: () => chord(["control"], "c"), needsInput: true },
    {
      label: "Wklej",
      // Shared clipboard: send the phone's text instead of the computer's
      // clipboard, which the phone cannot see.
      run: () => {
        void navigator.clipboard
          ?.readText()
          .then((value) => {
            if (value) onText(value);
            else chord(["control"], "v");
          })
          .catch(() => chord(["control"], "v"));
      },
      needsInput: true,
    },
    {
      label: "URL",
      run: () => {
        const url = window.prompt("Otwórz na komputerze:", "https://");
        if (url) onOpenUrl(url);
      },
      needsInput: false,
    },
    { label: "Play", run: () => onKey("mediaplaypause"), needsInput: true },
    { label: "Głośniej", run: () => onKey("volumeup"), needsInput: true },
    { label: "Ciszej", run: () => onKey("volumedown"), needsInput: true },
    { label: "Wycisz", run: () => onKey("volumemute"), needsInput: true },
    { label: "Monitor", run: onMonitor, needsInput: false },
    { label: "Zablokuj", run: onLock, needsInput: false },
  ];

  // The same shortcut strip is reused inside the typing panel, so media and
  // clipboard keys stay one tap away while the keyboard is open.
  const quickActionStrip = (
    <div className="flex items-center gap-1.5 overflow-x-auto">
      {quickActions.map((item) => (
        <button
          key={item.label}
          type="button"
          onClick={item.run}
          disabled={item.needsInput && (!inputEnabled || privacy)}
          className="shrink-0 rounded-xl bg-[#212833] px-3 py-2 text-[11px] font-bold text-[#e0fbfc] transition-colors disabled:opacity-35"
        >
          {item.label}
        </button>
      ))}
    </div>
  );

  return (
    <motion.div
      key="remote"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="relative flex h-full flex-col bg-[#10141b] text-[#e0fbfc]"
    >
      <div className="z-20 flex items-center justify-between gap-3 bg-[#10141b] px-3 py-2.5 safe-top">
        <div className="flex min-w-0 items-center gap-2 rounded-2xl bg-[#181d26]/90 px-3 py-2">
          <span className={`size-2 shrink-0 rounded-full ${dot}`} />
          <div className="min-w-0">
            <p className="max-w-[46vw] truncate text-xs font-bold">
              {ready?.deviceName ?? computer?.name ?? "Komputer"}
            </p>
            <p className="text-[10px] text-[#98c1d9]">
              {ready
                ? streamLevel > 0
                  ? "Oszczędny podgląd"
                  : "Połączono"
                : "Łączymy…"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {zoom > 1.02 && (
            <button
              type="button"
              onClick={resetZoom}
              aria-label="Przywróć widok"
              className="flex size-9 items-center justify-center rounded-xl bg-[#181d26]/90 text-[#e0fbfc]"
            >
              <RotateCcw className="size-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setSensitivityOpen((value) => !value)}
            aria-label="Czułość kursora"
            aria-pressed={sensitivityOpen}
            className={`flex size-9 items-center justify-center rounded-xl ${
              sensitivityOpen
                ? "bg-[#ee6c4d] text-[#e0fbfc]"
                : "bg-[#181d26]/90 text-[#e0fbfc]"
            }`}
          >
            <SlidersHorizontal className="size-4" />
          </button>
          <button
            type="button"
            onClick={onTogglePrivacy}
            aria-label={privacy ? "Pokaż podgląd" : "Tryb prywatny"}
            aria-pressed={privacy}
            className={`flex size-9 items-center justify-center rounded-xl ${
              privacy
                ? "bg-[#ee6c4d] text-[#e0fbfc]"
                : "bg-[#181d26]/90 text-[#e0fbfc]"
            }`}
          >
            {privacy ? (
              <Eye className="size-4" />
            ) : (
              <EyeOff className="size-4" />
            )}
          </button>
          <button
            type="button"
            onClick={onDisconnect}
            aria-label="Rozłącz"
            className="flex size-9 items-center justify-center rounded-xl bg-[#ee6c4d] text-[#e0fbfc]"
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </div>

      {sensitivityOpen && (
        <div
          className="absolute inset-x-3 z-30 rounded-2xl bg-[#181d26]/95 px-4 py-3"
          style={{ top: "calc(4.5rem + env(safe-area-inset-top))" }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-[#98c1d9]">
            <span>Czułość kursora</span>
            <span className="text-[#e0fbfc]">{sensitivity.toFixed(1)}×</span>
          </div>
          <input
            type="range"
            min={0.3}
            max={1.4}
            step={0.1}
            value={sensitivity}
            onChange={(event) => {
              const next = Number(event.target.value);
              setSensitivity(next);
              try {
                localStorage.setItem(
                  "bantrol.mobile.sensitivity",
                  String(next),
                );
              } catch {
                // Private mode: the value stays for this session only.
              }
            }}
            aria-label="Czułość kursora"
            className="w-full cursor-pointer accent-[#ee6c4d]"
          />
          <div className="mt-1 flex justify-between text-[10px] text-[#98c1d9]">
            <span>Precyzyjnie</span>
            <span>Szybko</span>
          </div>
        </div>
      )}

      <div
        ref={padRef}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={pointerCancel}
        className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden"
      >
        <div
          className="relative"
          style={{
            width: display.width || "100%",
            height: display.height || "100%",
          }}
        >
          <div
            className={`h-full w-full transition-[filter,opacity] ${
              privacy ? "opacity-20 blur-2xl" : ""
            }`}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "center",
            }}
          >
            {demo ? (
              <DemoScreen />
            ) : frameUrl ? (
              <img
                src={frameUrl}
                alt="Podgląd ekranu komputera"
                draggable={false}
                onLoad={(event) => {
                  const { naturalWidth, naturalHeight } = event.currentTarget;
                  if (naturalWidth && naturalHeight) {
                    onFrameSize({
                      width: naturalWidth,
                      height: naturalHeight,
                    });
                  }
                }}
                className="h-full w-full select-none object-contain"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-[#98c1d9]">
                <Loader2 className="size-8 animate-spin" />
                <p className="text-sm font-semibold">Łączymy obraz…</p>
              </div>
            )}
          </div>

          {!demo && frameUrl && inputEnabled && !privacy && (
            <span
              aria-hidden
              className="pointer-events-none absolute z-10 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#ee6c4d] bg-[#e0fbfc]/25 shadow-[0_1px_6px_rgba(0,0,0,0.55)]"
              style={{ left: cursorLeft, top: cursorTop }}
            >
              <span className="absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ee6c4d]" />
            </span>
          )}

          <AnimatePresence>
            {pulse && !privacy && (
              <motion.span
                key={pulse.id}
                aria-hidden
                initial={{ opacity: 0.85, scale: 0.5 }}
                animate={{ opacity: 0, scale: 2.2 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4, ease: "easeOut" }}
                className="pointer-events-none absolute z-10 size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#ee6c4d]"
                style={{ left: pulse.left, top: pulse.top }}
              />
            )}
          </AnimatePresence>
        </div>

        {privacy && (
          <div
            onPointerDown={(event) => event.stopPropagation()}
            onPointerMove={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#10141b]/80 px-6 text-center backdrop-blur-sm"
          >
            <span className="flex size-12 items-center justify-center rounded-2xl bg-[#ee6c4d] text-[#e0fbfc]">
              <EyeOff className="size-5" />
            </span>
            <p className="text-sm font-bold">Tryb prywatny</p>
            <p className="text-[11px] text-[#98c1d9]">
              Podgląd i sterowanie są wstrzymane.
            </p>
            <button
              type="button"
              onClick={onTogglePrivacy}
              className="mt-2 rounded-2xl bg-[#181d26] px-5 py-2.5 text-xs font-bold text-[#e0fbfc]"
            >
              Pokaż podgląd
            </button>
          </div>
        )}

        {zoom > 1.02 && (
          <span className="pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-full bg-[#181d26]/85 px-3 py-1 text-[10px] font-bold text-[#98c1d9]">
            {zoom.toFixed(1)}×
          </span>
        )}
      </div>

      <AnimatePresence>
        {showKeyboard && (
          <motion.div
            initial={{ y: 160, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 160, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="absolute inset-x-0 bottom-0 z-30 rounded-t-3xl bg-[#181d26] p-4 safe-bottom"
          >
            <button
              type="button"
              onClick={onToggleKeyboard}
              aria-label="Ukryj klawiaturę"
              className="mx-auto mb-3 flex h-8 w-28 items-center justify-center rounded-full bg-[#212833]"
            >
              <span className="h-1 w-10 rounded-full bg-[#98c1d9]" />
            </button>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                onSendEnter();
              }}
              className="flex items-center gap-2"
            >
              <input
                value={draft}
                onChange={(event) => onDraftChange(event.target.value)}
                placeholder="Pisz na komputerze…"
                autoFocus
                enterKeyHint="enter"
                className="h-11 min-w-0 flex-1 rounded-2xl bg-[#212833] px-4 text-sm text-[#e0fbfc] outline-none placeholder:text-[#98c1d9]/60"
              />
              <button
                type="submit"
                className="flex h-11 items-center gap-2 rounded-2xl bg-[#ee6c4d] px-4 text-sm font-bold text-[#e0fbfc]"
              >
                Enter
              </button>
              <button
                type="button"
                onClick={onToggleKeyboard}
                aria-label="Ukryj klawiaturę"
                className="flex size-11 items-center justify-center rounded-2xl bg-[#212833] text-[#98c1d9]"
              >
                <X className="size-4" />
              </button>
            </form>
            <div className="mt-2">{quickActionStrip}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[
                { label: "Backspace", key: "backspace" },
                { label: "Tab", key: "tab" },
                { label: "Esc", key: "escape" },
                { label: "↑", key: "up" },
                { label: "↓", key: "down" },
                { label: "←", key: "left" },
                { label: "→", key: "right" },
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onKey(item.key)}
                  className="rounded-xl bg-[#212833] px-3 py-2 text-xs font-semibold text-[#e0fbfc]"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {fullscreenOn && (
        <div className="z-20 flex justify-center bg-[#10141b] px-3 pt-2">
          <button
            type="button"
            onClick={onFullscreen}
            className="flex items-center gap-2 rounded-full bg-[#181d26] px-5 py-2 text-[11px] font-bold text-[#e0fbfc]"
          >
            <Minimize2 className="size-4" />
            Wyjdź z pełnego ekranu
          </button>
        </div>
      )}

      {!showKeyboard && (
        <div className="z-20 bg-[#10141b] px-3 pt-2">{quickActionStrip}</div>
      )}

      <AnimatePresence>
        {timerOpen && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="z-20 mx-3 mb-1 rounded-2xl bg-[#181d26] p-3"
          >
            <div className="flex items-center justify-between gap-3 text-[11px] font-bold text-[#98c1d9]">
              <span>Wyłącz komputer po…</span>
              <span className="text-[#e0fbfc]">
                {sleepLeft !== null
                  ? `${Math.floor(sleepLeft / 60)}:${String(
                      sleepLeft % 60,
                    ).padStart(2, "0")}`
                  : "Wyłączone"}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              {[15, 30, 60].map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  onClick={() => {
                    onSleepTimer(minutes);
                    setTimerOpen(false);
                  }}
                  className="flex-1 rounded-xl bg-[#212833] px-2 py-2 text-xs font-bold text-[#e0fbfc]"
                >
                  {minutes} min
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  onSleepTimer(null);
                  setTimerOpen(false);
                }}
                className="rounded-xl bg-[#ee6c4d] px-3 py-2 text-xs font-bold text-[#e0fbfc]"
              >
                Stop
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="z-20 flex items-center justify-center gap-1.5 overflow-x-auto bg-[#10141b] px-3 pb-3 pt-2 safe-bottom">
        <ControlButton
          label="Klawiatura"
          active={showKeyboard}
          onClick={onToggleKeyboard}
          disabled={!inputEnabled || privacy}
        >
          <Keyboard className="size-5" />
        </ControlButton>
        <ControlButton
          label="Prawy przycisk"
          onClick={() => onRightClick(cursorRef.current.x, cursorRef.current.y)}
          disabled={!inputEnabled || privacy}
        >
          <MousePointerClick className="size-5" />
        </ControlButton>
        <ControlButton
          label="Przewiń w górę"
          onClick={() => onScroll(0, -160)}
          disabled={!inputEnabled || privacy}
        >
          <ArrowUp className="size-5" />
        </ControlButton>
        <ControlButton
          label="Przewiń w dół"
          onClick={() => onScroll(0, 160)}
          disabled={!inputEnabled || privacy}
        >
          <ArrowDown className="size-5" />
        </ControlButton>
        <div className="mx-1 h-7 w-px shrink-0 bg-[#2a323f]" />
        <ControlButton
          label="Sleep Timer"
          active={sleepLeft !== null || timerOpen}
          onClick={() => setTimerOpen((value) => !value)}
        >
          <Timer className="size-5" />
        </ControlButton>
        <ControlButton label="Zasilanie" onClick={onPower}>
          <Power className="size-5" />
        </ControlButton>
        <ControlButton
          label={fullscreenOn ? "Wyjdź z pełnego ekranu" : "Pełny ekran"}
          onClick={onFullscreen}
        >
          {fullscreenOn ? (
            <Minimize2 className="size-5" />
          ) : (
            <Maximize2 className="size-5" />
          )}
        </ControlButton>
      </div>

      {!inputEnabled && (
        <div className="absolute inset-x-0 bottom-20 z-20 mx-auto w-fit rounded-full bg-[#181d26] px-4 py-2 text-xs font-semibold text-[#98c1d9]">
          <span className="inline-flex items-center gap-1.5">
            <WifiOff className="size-3.5" />
            Sterowanie jest wyłączone na komputerze
          </span>
        </div>
      )}
    </motion.div>
  );
}

function ControlButton({
  label,
  onClick,
  children,
  active = false,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`flex size-11 shrink-0 items-center justify-center rounded-2xl transition-colors disabled:opacity-35 ${
        active ? "bg-[#ee6c4d] text-[#e0fbfc]" : "bg-[#212833] text-[#e0fbfc]"
      }`}
    >
      {children}
    </button>
  );
}

export default function App() {
  const { theme, setTheme } = useMobileTheme();
  const [screen, setScreen] = useState<Screen>("boot");
  const [tab, setTab] = useState<HomeTab>("pair");
  const [devices, setDevices] = useState<PairInfo[]>(() => loadDevices());
  const [computer, setComputer] = useState<PairInfo | null>(null);
  const [update, setUpdate] = useState<MobileUpdate | null>(null);
  const [updateState, setUpdateState] = useState<UpdateState>("idle");
  const [updateProgress, setUpdateProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [ready, setReady] = useState<ReadyInfo | null>(null);
  const [inputEnabled, setInputEnabled] = useState(true);
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [draft, setDraft] = useState("");
  const [fullscreenOn, setFullscreenOn] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [streamLevel, setStreamLevel] = useState(0);
  const [sleepAt, setSleepAt] = useState<number | null>(null);
  const [sleepLeft, setSleepLeft] = useState<number | null>(null);
  const [frameSize, setFrameSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [demo, setDemo] = useState(false);
  const [appVersion, setAppVersion] = useState(APP_VERSION);
  const [onlineKeys, setOnlineKeys] = useState<Set<string>>(new Set());
  const [powerSheet, setPowerSheet] = useState<{
    device: PairInfo;
    online: boolean;
  } | null>(null);
  const connection = useRef(new RemoteConnection());
  const draftRef = useRef("");
  const autoTried = useRef("");
  const name = useMemo(phoneName, []);

  // Latest values for callbacks registered once (control + back button).
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const computerRef = useRef(computer);
  computerRef.current = computer;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const keyboardRef = useRef(showKeyboard);
  keyboardRef.current = showKeyboard;
  const privacyRef = useRef(privacy);
  privacyRef.current = privacy;
  const devicesRef = useRef(devices);
  devicesRef.current = devices;
  const onlineKeysRef = useRef(onlineKeys);
  onlineKeysRef.current = onlineKeys;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const inputEnabledRef = useRef(inputEnabled);
  inputEnabledRef.current = inputEnabled;
  const backRef = useRef<() => void>(() => {});

  /**
   * Publishes this phone's current screen so the desktop control window can
   * mirror it. Sent on every change and periodically so the window can show a
   * reliable online/offline state.
   */
  function reportPhoneState() {
    if (!connection.current.connected) return;
    connection.current.reportState({
      screen: screenRef.current,
      tab: tabRef.current,
      keyboard: keyboardRef.current,
      inputEnabled: inputEnabledRef.current,
      name,
      online: true,
      devices: devicesRef.current.map((item) => ({
        name: item.name,
        online: onlineKeysRef.current.has(deviceKey(item)),
      })),
    });
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let current = APP_VERSION;
      if (isTauri()) {
        try {
          const { getVersion } = await import("@tauri-apps/api/app");
          current = await getVersion();
        } catch {
          // Keep the built-in fallback.
        }
      }
      const timeout = new Promise<null>((resolve) =>
        window.setTimeout(() => resolve(null), 2000),
      );
      if (cancelled) return;
      setAppVersion(current);
      const result = await Promise.race([checkMobileUpdate(current), timeout]);
      if (cancelled) return;
      if (result) setUpdate(result);
      setScreen("pair");
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const current = connection.current;
    return () => current.close();
  }, []);

  useEffect(() => {
    const listener = () => setFullscreenOn(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", listener);
    return () => document.removeEventListener("fullscreenchange", listener);
  }, []);

  // Android hardware/gesture back: close the keyboard, then leave the remote
  // view, then step back through tabs, and only then exit the app.
  useEffect(() => {
    if (!isTauri()) return;
    let unregister: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      try {
        const { onBackButtonPress } = await import("@tauri-apps/api/app");
        const listener = await onBackButtonPress(() => backRef.current());
        if (cancelled) void listener.unregister();
        else unregister = () => void listener.unregister();
      } catch {
        // Older Android builds simply keep the default behaviour.
      }
    })();
    return () => {
      cancelled = true;
      unregister?.();
    };
  }, []);

  function applyDiscovered(found: DiscoveredComputer[]) {
    // The router may give the computer a new address after a restart. Keep the
    // saved entries current so tapping one connects to the live address.
    const next = syncDeviceAddresses(found);
    setDevices(next);
    setOnlineKeys(new Set(found.map((item) => `${item.host}:${item.port}`)));

    const current = computerRef.current;
    if (!current) return;
    const updated = next.find(
      (item) => item.name === current.name && item.deviceId === current.deviceId,
    );
    if (
      updated &&
      (updated.host !== current.host || updated.port !== current.port)
    ) {
      setComputer(updated);
      computerRef.current = updated;
    }
  }

  // Ask the local network which saved computers are switched on. This is also
  // the refresh action behind pull-to-refresh and app resume.
  async function refreshOnline() {
    applyDiscovered(await discoverComputers());
  }

  useEffect(() => {
    // Keep polling while a power sheet is open so a computer that wakes up is
    // noticed even when the sheet was opened from the desktop tab.
    if (screen !== "pair" || (tab !== "devices" && !powerSheet) || demo) {
      return;
    }
    let alive = true;
    const check = async () => {
      const found = await discoverComputers();
      if (alive) applyDiscovered(found);
    };
    void check();
    const timer = window.setInterval(() => void check(), 8000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [screen, tab, demo, powerSheet]);

  // A phone that was in the background may have missed a disconnect. Refresh
  // the online list and reconnect the remote session as soon as it is visible
  // again or the network comes back.
  useEffect(() => {
    const resume = async () => {
      if (document.visibilityState === "hidden") return;
      if (screenRef.current === "pair") {
        await refreshOnline();
      } else if (
        screenRef.current === "remote" &&
        computerRef.current &&
        !connection.current.connected
      ) {
        // The computer may have rebooted and received a new address while the
        // phone was asleep. Sync the saved entry before reconnecting.
        applyDiscovered(await discoverComputers());
        if (computerRef.current) connect(computerRef.current);
      }
    };
    const wake = () => void resume();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
    };
  }, []);

  // Sleep Timer: a local countdown that puts the computer to sleep when it
  // ends, using the live session when available and a short connection
  // otherwise.
  useEffect(() => {
    if (!sleepAt) {
      setSleepLeft(null);
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((sleepAt - Date.now()) / 1000));
      setSleepLeft(left);
      if (left > 0) return;
      setSleepAt(null);
      const target = computerRef.current;
      if (screenRef.current === "remote" && connection.current.connected) {
        connection.current.power("sleep");
      } else if (target) {
        void sendPowerAction(target, name, "sleep").catch(() => {
          // The computer may already be offline; the countdown is done.
        });
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [sleepAt, name]);

  // Keep the desktop's phone-preview window in sync: immediately on every UI
  // change and every few seconds while connected, so it can tell when the
  // phone goes away.
  useEffect(() => {
    reportPhoneState();
    // Report even while idle on the pairing or devices tab, otherwise the
    // desktop window would mark a connected phone as offline after a while.
    const timer = window.setInterval(reportPhoneState, 4000);
    return () => window.clearInterval(timer);
    // The state refs above make reportPhoneState read the latest values.
  }, [screen, tab, showKeyboard, devices, onlineKeys, inputEnabled, ready]);

  // The six-digit code connects on its own as soon as the last digit arrives.
  useEffect(() => {
    if (screen !== "pair" || tab !== "pair") return;
    if (manualCode.length !== 6) {
      autoTried.current = "";
      return;
    }
    if (finding || autoTried.current === manualCode) return;
    autoTried.current = manualCode;
    (document.activeElement as HTMLElement | null)?.blur();
    void addFromCode();
  }, [manualCode, screen, tab, finding]);

  async function powerAction(device: PairInfo, action: PowerAction) {
    const connected =
      screenRef.current === "remote" && computer
        ? deviceKey(computer) === deviceKey(device)
        : false;
    if (connected) {
      connection.current.power(action);
      return;
    }
    try {
      await sendPowerAction(device, name, action);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/kod parowania/i.test(message)) {
        // The computer no longer trusts the saved token, for example after its
        // settings were reset. Ask for the current code instead of failing.
        setDevices(clearDeviceCredentials(deviceKey(device)));
        setPowerSheet(null);
        setTab("pair");
        setScreen("pair");
        setError("Komputer wymaga ponownego parowania. Wpisz nowy kod.");
      }
      throw error;
    }
  }

  function connect(info: PairInfo) {
    if (!info.token && !info.code) {
      // Credentials were dropped after a rejected token; send the user to the
      // code field instead of retrying a connection that cannot succeed.
      setComputer(info);
      setTab("pair");
      setScreen("pair");
      setError("Wpisz 6-cyfrowy kod z komputera, aby połączyć się ponownie.");
      return;
    }
    setError(null);
    setFrameUrl(null);
    setFrameSize(null);
    setReady(null);
    setDemo(false);
    setPrivacy(false);
    setStreamLevel(0);
    setScreen("connecting");
    draftRef.current = "";
    setDraft("");

    const merged: PairInfo = { ...info, deviceId: info.deviceId ?? deviceId() };
    const key = deviceKey(merged);
    setDevices(saveDevice(merged));
    setComputer(merged);
    setOnlineKeys((current) => new Set(current).add(key));

    connection.current.connect(merged, name, {
      onReady: (infoReady) => {
        // Keep the saved copy and the live `computer` in sync. The desktop can
        // return a refreshed token, and an old token would break the automatic
        // reconnect after the computer restarts.
        let next = infoReady.token
          ? updateDeviceToken(key, infoReady.token)
          : loadDevices();
        if (infoReady.wol) next = updateDeviceWol(key, infoReady.wol);
        setDevices(next);
        const updated = next.find((item) => deviceKey(item) === key);
        if (updated) {
          setComputer(updated);
          computerRef.current = updated;
        }
        setDevices(markDeviceSeen(key));
        setReady(infoReady);
        setInputEnabled(infoReady.inputEnabled);
        setOnlineKeys((current) => new Set(current).add(key));
        setScreen("remote");
      },
      onFrame: (url) => setFrameUrl(url),
      onQuality: (level) => setStreamLevel(level),
      onControl: (message) => {
        const action = String(message.action ?? "");
        if (action === "tab") {
          const value = message.value === "devices" ? "devices" : "pair";
          if (screenRef.current !== "pair") disconnect();
          setTab(value);
          return;
        }
        if (action === "keyboard") {
          if (screenRef.current === "remote") {
            setShowKeyboard((value) => !value);
          }
          return;
        }
        if (action === "back") {
          backRef.current();
          return;
        }
        if (action === "text") {
          const value = String(message.text ?? "");
          if (value && screenRef.current === "remote") {
            connection.current.text(value);
          }
          return;
        }
        if (action === "tap" && screenRef.current === "remote") {
          const x = Number(message.x);
          const y = Number(message.y);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            connection.current.pointer(
              "click",
              Math.min(1, Math.max(0, x)),
              Math.min(1, Math.max(0, y)),
            );
          }
        }
      },
      onError: (message) => {
        if (/kod parowania/i.test(message)) {
          // The computer no longer recognises this phone (for example after
          // its saved devices were cleared). Drop the stale credentials and
          // send the user to the code field instead of retrying forever.
          const next = clearDeviceCredentials(key);
          setDevices(next);
          const updated = next.find((item) => deviceKey(item) === key);
          if (updated) {
            setComputer(updated);
            computerRef.current = updated;
          }
          setTab("pair");
          setScreen("pair");
          setError("Kod parowania się zmienił. Wpisz nowy kod z komputera.");
          return;
        }
        setError(message);
        setScreen("pair");
      },
      onClose: () => {
        setOnlineKeys((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
        setScreen("pair");
        setError("Połączenie zakończone. Wybierz urządzenie i połącz ponownie.");
      },
    });
  }

  function disconnect() {
    connection.current.close();
    setScreen("pair");
    setReady(null);
    setFrameUrl(null);
    setShowKeyboard(false);
    setPrivacy(false);
    setStreamLevel(0);
    setPowerSheet(null);
    setDraft("");
    draftRef.current = "";
  }

  function exitModes() {
    setShowKeyboard(false);
    setPrivacy(false);
    if (fullscreenOn) void fullscreen();
  }

  function handleBack() {
    if (screenRef.current === "remote") {
      if (privacyRef.current) {
        setPrivacy(false);
        return;
      }
      if (keyboardRef.current) {
        setShowKeyboard(false);
        return;
      }
      disconnect();
      return;
    }
    if (tabRef.current === "devices") {
      setTab("pair");
      return;
    }
    void (async () => {
      if (!isTauri()) return;
      try {
        const { exit } = await import("@tauri-apps/api/app");
        await exit(0);
      } catch {
        // Ignore: the WebView keeps running.
      }
    })();
  }
  backRef.current = handleBack;

  function changeManualCode(value: string) {
    setManualCode(value.replace(/\D/g, "").slice(0, 6));
  }

  function scan() {
    if (!isTauri()) {
      setError("Skanowanie kodu QR działa w aplikacji Bantrol na telefonie.");
      return;
    }
    setError(null);
    setScanning(true);
    void (async () => {
      try {
        const plugin = await import("@tauri-apps/plugin-barcode-scanner");
        const permission = await plugin.checkPermissions();
        if (permission !== "granted") {
          const requested = await plugin.requestPermissions();
          if (requested !== "granted") {
            setError(
              "Brak dostępu do aparatu. Zezwól Bantrolowi na aparat w ustawieniach telefonu.",
            );
            return;
          }
        }
        setScannerOpen(true);
      } catch {
        setScannerOpen(true);
      } finally {
        setScanning(false);
      }
    })();
  }

  function handleScanResult(raw: string) {
    setScannerOpen(false);
    const info = parsePairingLink(raw);
    if (!info) {
      setError("To nie jest kod Bantrola. Zeskanuj kod z ekranu komputera.");
      return;
    }
    setDevices(saveDevice(info));
    setTab("devices");
    setError(null);
  }

  async function nativeScan() {
    setScannerOpen(false);
    setScanning(true);
    setError(null);
    try {
      const plugin = await import("@tauri-apps/plugin-barcode-scanner");

      const permission = await plugin.checkPermissions();
      if (permission !== "granted") {
        const requested = await plugin.requestPermissions();
        if (requested !== "granted") {
          setError(
            "Brak dostępu do aparatu. Zezwól Bantrolowi na aparat w ustawieniach telefonu.",
          );
          return;
        }
      }

      const result = await plugin.scan({
        windowed: true,
        formats: [plugin.Format.QRCode],
      });
      handleScanResult(result.content);
    } catch {
      setError(
        "Nie udało się otworzyć aparatu. Sprawdź uprawnienia i spróbuj ponownie.",
      );
    } finally {
      setScanning(false);
    }
  }

  async function addFromCode() {
    const clean = manualCode.replace(/\D/g, "").slice(0, 6);
    if (clean.length !== 6 || finding) return;

    setError(null);
    setFinding(true);
    let connected = false;
    try {
      // Ask the network first: the saved address may be stale after the
      // computer changed its IP, while discovery always finds the live one.
      const found = await discoverComputers();
      let target: PairInfo | null = null;

      if (found.length) {
        const pick = found[0];
        target = {
          host: pick.host,
          port: pick.port,
          code: clean,
          name: pick.name,
        };
      } else if (devices.length > 0) {
        const last = devices[devices.length - 1];
        target = { ...last, code: clean, token: undefined };
      }

      if (!target) {
        setError(
          "Nie znaleziono komputera w sieci. Sprawdź, czy Bantrol działa na komputerze.",
        );
        return;
      }

      setDevices(saveDevice(target));
      setManualCode("");
      setTab("devices");
      connected = true;
      connect(target);
    } catch {
      setError("Nie udało się połączyć. Spróbuj ponownie.");
    } finally {
      // A failed attempt should not leave "Łączymy…" on screen or keep the
      // auto-submit guard stuck on the same code, so clear it for a retry.
      if (!connected) {
        autoTried.current = "";
        setManualCode("");
      }
      setFinding(false);
    }
  }

  function forget(device: PairInfo) {
    setDevices(removeDevice(deviceKey(device)));
    setPowerSheet((current) =>
      current && deviceKey(current.device) === deviceKey(device) ? null : current,
    );
  }

  async function wake(device: PairInfo) {
    await wakeComputer(device);
    setDevices(loadDevices());
  }

  async function installUpdate() {
    if (!update) return;
    setUpdateState("downloading");
    setUpdateProgress(0);
    setError(null);
    try {
      await downloadAndInstall(update, setUpdateProgress);
      setUpdateState("installing");
    } catch {
      setError(
        "Nie udało się zaktualizować. Sprawdź uprawnienia do instalowania aplikacji.",
      );
    } finally {
      window.setTimeout(() => setUpdateState("idle"), 1500);
    }
  }

  function move(x: number, y: number) {
    if (privacyRef.current) return;
    connection.current.pointer("move", x, y);
  }

  function click(x: number, y: number) {
    if (privacyRef.current) return;
    connection.current.pointer("click", x, y, "left");
  }

  function rightClick(x: number, y: number) {
    if (privacyRef.current) return;
    connection.current.pointer("click", x, y, "right");
  }

  function scroll(dx: number, dy: number) {
    if (privacyRef.current) return;
    connection.current.scroll(dx, dy);
  }

  function key(name: string, action: "click" | "down" | "up" = "click") {
    if (privacyRef.current) return;
    connection.current.key(name, action);
  }

  function lockComputer() {
    connection.current.power("lock");
  }

  // Typing goes to the desktop as it happens, so no send button is needed.
  function updateDraft(value: string) {
    if (privacyRef.current) return;
    const previous = draftRef.current;
    if (value.length > previous.length) {
      connection.current.text(value.slice(previous.length));
    } else if (value.length < previous.length) {
      const removed = previous.length - value.length;
      for (let index = 0; index < removed; index += 1) {
        connection.current.key("backspace");
      }
    }
    draftRef.current = value;
    setDraft(value);
  }

  async function fullscreen() {
    const next = !fullscreenOn;
    setFullscreenOn(next);

    if (isTauri()) {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().setFullscreen(next);
        return;
      } catch {
        // Fall back to the WebView API below.
      }
    }

    try {
      if (next) {
        await document.documentElement.requestFullscreen?.();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      setFullscreenOn(!next);
    }
  }

  async function refreshHome() {
    await Promise.allSettled([
      refreshOnline(),
      (async () => {
        const next = await checkMobileUpdate(appVersion);
        if (next) setUpdate(next);
      })(),
    ]);
  }

  function demoMode() {
    setDemo(true);
    setPrivacy(false);
    setStreamLevel(0);
    setReady({
      deviceName: "BANTROL-STUDIO",
      inputEnabled: true,
      clients: 1,
    });
    setScreen("remote");
  }

  return (
    <div className="h-full overflow-hidden">
      <AnimatePresence mode="wait">
        {screen === "boot" && <BootScreen />}
        {screen === "pair" && (
          <HomeScreen
            tab={tab}
            devices={devices}
            error={error}
            update={update}
            updateState={updateState}
            updateProgress={updateProgress}
            scanning={scanning}
            finding={finding}
            manualCode={manualCode}
            theme={theme}
            version={appVersion}
            onThemeChange={setTheme}
            onTabChange={setTab}
            onScan={scan}
            onManualCodeChange={changeManualCode}
            onInstallUpdate={() => void installUpdate()}
            onConnect={connect}
            onPower={(device, online) => setPowerSheet({ device, online })}
            onForget={forget}
            onlineKeys={onlineKeys}
            onDismissError={() => setError(null)}
            onDemo={demoMode}
            onRefresh={refreshHome}
          />
        )}
        {screen === "connecting" && computer && (
          <ConnectingScreen
            computer={computer}
            onCancel={() => {
              connection.current.close();
              setScreen("pair");
            }}
          />
        )}
        {screen === "remote" && (
          <RemoteScreen
            ready={ready}
            computer={computer}
            frameUrl={frameUrl}
            demo={demo}
            inputEnabled={inputEnabled}
            showKeyboard={showKeyboard}
            draft={draft}
            fullscreenOn={fullscreenOn}
            privacy={privacy}
            streamLevel={streamLevel}
            onDraftChange={updateDraft}
            onSendEnter={() => {
              connection.current.key("enter");
              draftRef.current = "";
              setDraft("");
            }}
            onToggleKeyboard={() => setShowKeyboard((value) => !value)}
            onDisconnect={disconnect}
            onFullscreen={() => void fullscreen()}
            onPower={() =>
              computer && setPowerSheet({ device: computer, online: true })
            }
            onLock={lockComputer}
            onExitModes={exitModes}
            onTogglePrivacy={() => setPrivacy((value) => !value)}
            onMove={move}
            onClick={click}
            onRightClick={rightClick}
            onScroll={scroll}
            onKey={key}
            onText={(value) => connection.current.text(value)}
            onOpenUrl={(url) => connection.current.openUrl(url)}
            onMonitor={() => connection.current.switchMonitor()}
            sleepLeft={sleepLeft}
            onSleepTimer={(minutes) =>
              setSleepAt(minutes ? Date.now() + minutes * 60_000 : null)
            }
            frameSize={frameSize}
            onFrameSize={setFrameSize}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {scannerOpen && (
          <ScannerOverlay
            onResult={handleScanResult}
            onClose={() => setScannerOpen(false)}
            onFallback={() => void nativeScan()}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {powerSheet && (
          <PowerSheet
            device={powerSheet.device}
            online={
              powerSheet.online || onlineKeys.has(deviceKey(powerSheet.device))
            }
            onClose={() => setPowerSheet(null)}
            onWake={() => wake(powerSheet.device)}
            onPower={(action) => powerAction(powerSheet.device, action)}
            onForget={() => forget(powerSheet.device)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
