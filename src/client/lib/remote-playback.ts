import { useEffect, useState } from "react";

/** Safari exposes its AirPlay picker under a prefixed name that lib.dom does not type. */
interface AirPlayVideoElement extends HTMLVideoElement {
  webkitShowPlaybackTargetPicker?: () => void;
}

const REMOTE_STATE_EVENTS = ["connecting", "connect", "disconnect"] as const;

function useRemotePlaybackState(video: HTMLVideoElement | null): RemotePlaybackState {
  const [state, setState] = useState<RemotePlaybackState>("disconnected");

  useEffect(() => {
    const remote = video?.remote;
    if (!remote) {
      setState("disconnected");
      return;
    }
    const sync = () => setState(remote.state);
    sync();
    for (const event of REMOTE_STATE_EVENTS) remote.addEventListener(event, sync);
    return () => {
      for (const event of REMOTE_STATE_EVENTS) remote.removeEventListener(event, sync);
    };
  }, [video]);

  return state;
}

function isUserDismissal(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NotAllowedError";
}

/**
 * Opens the browser's device picker (Chromecast, AirPlay) for the video.
 * Resolves `false` when the browser cannot send this video to a device:
 * no Remote Playback API, no device found, or a source the device cannot play.
 */
async function openDevicePicker(video: AirPlayVideoElement): Promise<boolean> {
  if (video.remote) {
    try {
      await video.remote.prompt();
      return true;
    } catch (error) {
      return isUserDismissal(error);
    }
  }
  if (video.webkitShowPlaybackTargetPicker) {
    video.webkitShowPlaybackTargetPicker();
    return true;
  }
  return false;
}

export function useRemotePlayback(video: HTMLVideoElement | null): {
  state: RemotePlaybackState;
  openPicker: () => Promise<boolean>;
} {
  const state = useRemotePlaybackState(video);
  const openPicker = async () => (video ? openDevicePicker(video) : false);
  return { state, openPicker };
}
