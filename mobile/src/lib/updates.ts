import { isTauri } from "@/lib/pairing";

const REPO = "RybsonBybson/bantrol";
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES = `https://github.com/${REPO}/releases/latest`;
/** Stable asset names published by the release workflow. */
const STABLE_APK = `https://github.com/${REPO}/releases/latest/download/Bantrol-Android.apk`;
const VERSION_FILE = `https://github.com/${REPO}/releases/latest/download/android.json`;

export interface MobileUpdate {
  version: string;
  /** Direct APK download URL. */
  url: string;
  pageUrl: string;
}

export function compareVersions(a: string, b: string) {
  const left = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const right = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface Release {
  tag_name?: string;
  html_url?: string;
  assets?: ReleaseAsset[];
}

async function versionFromFile(): Promise<string | null> {
  try {
    const response = await fetch(VERSION_FILE, { cache: "no-store" });
    if (!response.ok) return null;
    const data = (await response.json()) as { version?: string };
    return data.version?.replace(/^v/i, "") ?? null;
  } catch {
    return null;
  }
}

export async function checkMobileUpdate(
  current: string,
): Promise<MobileUpdate | null> {
  try {
    const response = await fetch(API, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
    });
    if (!response.ok) throw new Error("api");

    const release = (await response.json()) as Release;
    const version = release.tag_name?.replace(/^v/i, "");
    if (!version || compareVersions(version, current) <= 0) return null;

    // Prefer the stable asset name so the download URL never depends on the
    // versioned filename tauri-action happened to produce.
    const apk = release.assets?.find(
      (asset) => asset.name === "Bantrol-Android.apk",
    );
    return {
      version,
      url: apk?.browser_download_url ?? STABLE_APK,
      pageUrl: release.html_url ?? RELEASES,
    };
  } catch {
    // GitHub's API is rate limited; the tiny version file is a fallback that
    // still lets the app discover and install a newer build.
    const version = await versionFromFile();
    if (!version || compareVersions(version, current) <= 0) return null;
    return { version, url: STABLE_APK, pageUrl: RELEASES };
  }
}

export async function openInBrowser(url: string) {
  if (isTauri()) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
      return;
    } catch {
      // Fall back to a normal link below.
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Streams the APK into the app cache and launches the system installer.
 * The installer is allowed to replace the current app only when both builds
 * use the same signing key, which the release workflow guarantees by shipping
 * a stable debug keystore.
 */
export async function downloadAndInstall(
  update: MobileUpdate,
  onProgress: (percent: number) => void,
) {
  if (!isTauri()) {
    await openInBrowser(update.url);
    return;
  }

  try {
    const { download } = await import("@tauri-apps/plugin-upload");
    const { appCacheDir, join } = await import("@tauri-apps/api/path");
    const { exists, remove } = await import("@tauri-apps/plugin-fs");
    const { invoke } = await import("@tauri-apps/api/core");

    const fileName = `bantrol-${update.version}.apk`;
    const filePath = await join(await appCacheDir(), fileName);

    // A stale partial download would make the installer fail with a confusing
    // "problem parsing the package" dialog.
    try {
      if (await exists(filePath)) await remove(filePath);
    } catch {
      // The cache may be unavailable; the download will report the real error.
    }

    await download(
      update.url,
      filePath,
      ({ progressTotal, total }) => {
        if (total > 0) {
          onProgress(Math.min(99, Math.round((progressTotal / total) * 100)));
        }
      },
      new Map([
        ["Accept", "application/octet-stream"],
        ["User-Agent", "Bantrol"],
      ]),
    );

    if (!(await exists(filePath))) throw new Error("download-failed");
    onProgress(100);

    let allowed = true;
    try {
      allowed = await invoke<boolean>("plugin:android-installer|can_install");
    } catch {
      // The plugin is missing (old build); try the installer anyway.
    }

    if (!allowed) {
      await invoke("plugin:android-installer|request_install_permission");
      allowed = await invoke<boolean>("plugin:android-installer|can_install");
      if (!allowed) throw new Error("install-permission");
    }

    await invoke("plugin:android-installer|install", { path: filePath });
  } catch (error) {
    // Last resort: let the browser download and install the APK.
    await openInBrowser(update.pageUrl);
    throw error;
  }
}
