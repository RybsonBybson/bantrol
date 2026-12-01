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
  /** Exact byte size of the APK, when the release metadata provides it. */
  size?: number;
  /** SHA-256 of the APK, when the release metadata provides it. */
  sha256?: string;
}

interface VersionInfo {
  version: string;
  size?: number;
  sha256?: string;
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
  size?: number;
}

interface Release {
  tag_name?: string;
  html_url?: string;
  assets?: ReleaseAsset[];
}

async function versionInfo(): Promise<VersionInfo | null> {
  try {
    const response = await fetch(VERSION_FILE, { cache: "no-store" });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      version?: string;
      size?: number;
      sha256?: string;
    };
    const version = data.version?.replace(/^v/i, "") ?? "";
    if (!version) return null;
    return {
      version,
      size: typeof data.size === "number" ? data.size : undefined,
      sha256: typeof data.sha256 === "string" ? data.sha256 : undefined,
    };
  } catch {
    return null;
  }
}

export async function checkMobileUpdate(
  current: string,
): Promise<MobileUpdate | null> {
  // Start the tiny metadata request first: it also carries the checksum used
  // to verify the APK after downloading.
  const infoPromise = versionInfo();

  try {
    const response = await fetch(API, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
    });
    if (!response.ok) throw new Error("api");

    const release = (await response.json()) as Release;
    const version = release.tag_name?.replace(/^v/i, "");
    if (!version || compareVersions(version, current) <= 0) return null;

    const info = await infoPromise;
    const meta =
      info && compareVersions(info.version, version) === 0 ? info : null;

    // Prefer the stable asset name so the download URL never depends on the
    // versioned filename tauri-action happened to produce.
    const apk = release.assets?.find(
      (asset) => asset.name === "Bantrol-Android.apk",
    );
    return {
      version,
      url: apk?.browser_download_url ?? STABLE_APK,
      pageUrl: release.html_url ?? RELEASES,
      size: meta?.size ?? apk?.size,
      sha256: meta?.sha256,
    };
  } catch {
    // GitHub's API is rate limited; the tiny version file is a fallback that
    // still lets the app discover and install a newer build.
    const info = await infoPromise;
    if (!info || compareVersions(info.version, current) <= 0) return null;
    return {
      version: info.version,
      url: STABLE_APK,
      pageUrl: RELEASES,
      size: info.size,
      sha256: info.sha256,
    };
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

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/**
 * Streams the APK into the app cache, checks that the file is complete and
 * launches the system installer. The installer is allowed to replace the
 * current app only when both builds use the same signing key, which the release
 * workflow guarantees by shipping a stable debug keystore.
 */
export async function downloadAndInstall(
  update: MobileUpdate,
  onProgress: (percent: number) => void,
) {
  if (!isTauri()) {
    await openInBrowser(update.url);
    return;
  }

  const { download } = await import("@tauri-apps/plugin-upload");
  const { appCacheDir, join } = await import("@tauri-apps/api/path");
  const { exists, readFile, remove, stat } = await import("@tauri-apps/plugin-fs");
  const { invoke } = await import("@tauri-apps/api/core");

  const fileName = `bantrol-${update.version}.apk`;
  const filePath = await join(await appCacheDir(), fileName);

  const clean = async () => {
    try {
      if (await exists(filePath)) await remove(filePath);
    } catch {
      // The cache may be unavailable; the download reports the real error.
    }
  };

  const verify = async () => {
    const info = await stat(filePath);
    if (!info.isFile) throw new Error("apk-missing");
    if (info.size < 100_000) throw new Error("apk-truncated");
    if (update.size && info.size !== update.size) throw new Error("apk-size");

    if (update.sha256 && globalThis.crypto?.subtle) {
      const bytes = await readFile(filePath);
      const digest = await globalThis.crypto.subtle.digest(
        "SHA-256",
        bytes as unknown as BufferSource,
      );
      if (toHex(new Uint8Array(digest)) !== update.sha256.toLowerCase()) {
        throw new Error("apk-checksum");
      }
    }
  };

  let downloaded = false;
  try {
    // A second attempt covers a connection that dropped mid-file. A stale or
    // partial APK makes Android show a vague "app not installed" dialog.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      await clean();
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
      try {
        await verify();
        break;
      } catch (error) {
        if (attempt === 2) throw error;
        onProgress(0);
      }
    }

    downloaded = true;
    onProgress(100);

    let allowed = true;
    try {
      allowed = await invoke<boolean>("plugin:android-installer|can_install");
    } catch {
      // The plugin is missing (old build); try the installer anyway.
    }

    if (!allowed) {
      await invoke("plugin:android-installer|request_install_permission");
      // The permission screen returns without a result, so wait until the
      // system reports that the switch is actually on. This also covers the
      // case where the app was paused and resumed while the user tapped it.
      for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
          allowed = await invoke<boolean>(
            "plugin:android-installer|can_install",
          );
        } catch {
          allowed = true;
        }
        if (allowed) break;
        await new Promise((resolve) => window.setTimeout(resolve, 500));
      }
      if (!allowed) throw new Error("install-permission");
    }

    await invoke("plugin:android-installer|install", { path: filePath });
  } catch (error) {
    // Only a broken download benefits from the browser fallback. Missing
    // install permission needs the user to flip the Android switch instead.
    if (!downloaded) {
      await openInBrowser(update.url);
    }
    throw error;
  }
}
