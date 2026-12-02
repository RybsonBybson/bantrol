import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { PhoneControlView } from "@/views/phone-control";
import { isTauri } from "@/lib/tauri";
import "./index.css";

// Bantrol is a plain app window, never a browser: no inspection menu and no
// developer tools shortcuts.
document.addEventListener("contextmenu", (event) => event.preventDefault());
document.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  const devtools =
    key === "f12" ||
    (event.ctrlKey &&
      event.shiftKey &&
      (key === "i" || key === "j" || key === "c")) ||
    (event.ctrlKey && key === "u");
  if (devtools) {
    event.preventDefault();
    event.stopPropagation();
  }
});

class RootBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="flex h-full items-center justify-center bg-background p-6 text-center text-sm font-semibold text-muted-foreground">
          Nie udało się otworzyć tego okna. Zamknij je i spróbuj ponownie.
        </div>
      );
    }
    return this.props.children;
  }
}

type PhoneWindow = Window & { __BANTROL_PHONE__?: string | null };

/**
 * Applies the saved theme before the first paint. Control windows use the same
 * stylesheet and would otherwise flash the light palette in dark mode.
 */
function applyStoredTheme() {
  try {
    const stored = localStorage.getItem("bantrol.theme") ?? "system";
    const dark =
      stored === "dark" ||
      (stored === "system" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  } catch {
    // Storage unavailable: the default palette is fine.
  }
}
applyStoredTheme();

/**
 * Every window loads the same bundle. The label decides whether we render the
 * dashboard or a phone-control window, so a control window survives reloads.
 * The device id is also injected by Rust, which covers builds where the label
 * is not ready yet when React mounts.
 */
function Root() {
  let label: string | undefined;
  if (isTauri()) {
    try {
      label = getCurrentWindow().label;
    } catch {
      label = undefined;
    }
  }
  const injected = (window as PhoneWindow).__BANTROL_PHONE__ ?? null;
  const fromQuery = new URLSearchParams(window.location.search).get("phone");
  const deviceId = injected ?? fromQuery;
  if (deviceId || (label && label.startsWith("phone-"))) {
    return (
      <PhoneControlView label={label ?? "phone"} demoDeviceId={deviceId} />
    );
  }
  return <App />;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RootBoundary>
      <Root />
    </RootBoundary>
  </React.StrictMode>,
);
