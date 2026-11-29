import { useEffect, useRef } from "react";

const MAX_CONSECUTIVE_RETRIES = 5;
const RETRY_STEP_MS = 2000;

interface ResumePoint {
  time: number;
  playing: boolean;
}

/**
 * A P2P stream can fail for a while: no peer yet, or the Service Worker restarted.
 * The player reloads the source and continues at the same time, with a growing delay,
 * instead of staying in the error state until the user reloads the page.
 */
export function StreamVideo({ src }: { src: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const retries = useRef(0);
  const resumePoint = useRef<ResumePoint | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, []);

  const handleError = () => {
    const video = videoRef.current;
    if (!video || retries.current >= MAX_CONSECUTIVE_RETRIES) return;
    retries.current += 1;
    resumePoint.current ??= { time: video.currentTime, playing: !video.paused };
    retryTimer.current = setTimeout(() => video.load(), RETRY_STEP_MS * retries.current);
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    const resume = resumePoint.current;
    if (!video || !resume) return;
    resumePoint.current = null;
    video.currentTime = resume.time;
    if (resume.playing) void video.play().catch(() => undefined);
  };

  const handlePlaying = () => {
    retries.current = 0;
  };

  return (
    <video
      ref={videoRef}
      src={src}
      controls
      playsInline
      disableRemotePlayback
      preload="metadata"
      onError={handleError}
      onLoadedMetadata={handleLoadedMetadata}
      onPlaying={handlePlaying}
      className="aspect-video w-full bg-black"
    />
  );
}
