import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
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

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RootBoundary>
      <App />
    </RootBoundary>
  </React.StrictMode>,
);
