import { Youtube } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

interface ChannelAvatarProps {
  src?: string | null;
  name?: string | null;
  sizeClass?: string;
  borderClass?: string;
  fallbackIconClass?: string;
  showConnectedDot?: boolean;
  dotClass?: string;
  connected?: boolean;
  /** When true, falls back to same-origin /api/auth/youtube/avatar if direct CDN load fails (e.g. 429 on localhost). */
  useConnectedProxyFallback?: boolean;
}

const CONNECTED_AVATAR_PROXY = "/api/auth/youtube/avatar";

function getInitials(name?: string | null): string {
  const cleaned = (name ?? "").trim();
  if (!cleaned) return "";
  const parts = cleaned
    .split(/[\s_-]+/)
    .map((p) => p.replace(/[^a-zA-Z0-9]/g, ""))
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  const single = parts[0] ?? cleaned.replace(/[^a-zA-Z0-9]/g, "");
  return single.slice(0, 2).toUpperCase();
}

/**
 * Circular YouTube channel avatar:
 * 1. Loads original HTTPS thumbnail URL with `referrerPolicy="no-referrer"`
 * 2. If blocked by browser/CDN (e.g. Google yt3.ggpht.com HTTP 429 on localhost), automatically tries same-origin cached proxy
 * 3. Falls back cleanly to actual channel initials (never a fake/random image)
 */
export function ChannelAvatar({
  src,
  name,
  sizeClass = "h-10 w-10",
  borderClass = "border border-studio-card",
  fallbackIconClass = "h-4 w-4",
  showConnectedDot = false,
  dotClass = "h-2.5 w-2.5",
  connected = true,
  useConnectedProxyFallback = true,
}: ChannelAvatarProps) {
  const [attempt, setAttempt] = useState<"direct" | "proxy" | "failed">("direct");
  const [loaded, setLoaded] = useState(false);

  const directSrc = useMemo(() => {
    if (!connected || !src) return null;
    const trimmed = src.trim();
    return trimmed.startsWith("https://") ? trimmed : null;
  }, [connected, src]);

  useEffect(() => {
    if (!connected) {
      setAttempt("failed");
      setLoaded(false);
      return;
    }
    setAttempt(directSrc ? "direct" : useConnectedProxyFallback ? "proxy" : "failed");
    setLoaded(false);
  }, [connected, directSrc, useConnectedProxyFallback]);

  const activeUrl =
    attempt === "direct" ? directSrc : attempt === "proxy" && useConnectedProxyFallback && connected ? CONNECTED_AVATAR_PROXY : null;

  const initials = getInitials(name);

  const handleError = () => {
    setLoaded(false);
    if (attempt === "direct" && useConnectedProxyFallback) {
      setAttempt("proxy");
    } else {
      setAttempt("failed");
    }
  };

  return (
    <div className={`relative shrink-0 ${sizeClass}`}>
      <div
        className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#1A1F36] to-[#0D1120] transition-transform duration-200 ${borderClass}`}
      >
        {activeUrl ? (
          <>
            {!loaded && (
              <span
                className="absolute inset-0 flex items-center justify-center text-[11px] font-bold tracking-tight text-studio-silver"
                aria-hidden="true"
              >
                {initials || <Youtube className={fallbackIconClass} />}
              </span>
            )}
            <img
              key={activeUrl}
              src={activeUrl}
              alt={name ? `${name} avatar` : "YouTube channel avatar"}
              referrerPolicy="no-referrer"
              loading="eager"
              decoding="async"
              onLoad={() => setLoaded(true)}
              onError={handleError}
              className={`h-full w-full rounded-full object-cover transition-opacity duration-300 ${
                loaded ? "opacity-100" : "opacity-0"
              }`}
            />
          </>
        ) : initials && connected ? (
          <span
            className="select-none text-[11px] font-bold tracking-tight text-studio-white"
            aria-label={name ?? "Channel initials"}
          >
            {initials}
          </span>
        ) : (
          <Youtube className={`${fallbackIconClass} text-studio-silver`} />
        )}
      </div>

      {showConnectedDot && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-[#0C101E] ${dotClass} ${
            connected ? "bg-emerald-400" : "bg-[#F2C46D]"
          }`}
        />
      )}
    </div>
  );
}
