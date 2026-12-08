export const MINI_PLAYER_ENABLED_PREFERENCE = 'automaticMiniPlayerEnabled';

export interface VideoCandidateMetrics {
  visibleArea: number;
  width: number;
  height: number;
  audible: boolean;
  active: boolean;
}

export function parseMiniPlayerEnabled(value: string | undefined) {
  return value !== 'false';
}

export function rankVideoCandidates<T extends VideoCandidateMetrics>(candidates: T[]) {
  return [...candidates].sort((left, right) =>
    Number(right.active) - Number(left.active)
    || right.visibleArea - left.visibleArea
    || Number(right.audible) - Number(left.audible)
    || (right.width * right.height) - (left.width * left.height)
  );
}

// These scripts intentionally return only layout/media state. Page URLs, titles,
// media sources, and DOM content never cross into the browser process.
export const INSPECT_VIDEO_SCRIPT = `(() => {
  if (!document.pictureInPictureEnabled) return null;
  const active = document.pictureInPictureElement;
  if (active instanceof HTMLVideoElement) {
    const rect = active.getBoundingClientRect();
    return { visibleArea: Math.max(1, rect.width * rect.height), width: rect.width, height: rect.height, audible: !active.muted && active.volume > 0, active: true };
  }
  const candidates = Array.from(document.querySelectorAll('video')).flatMap((video) => {
    if (video.paused || video.ended || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.disablePictureInPicture || typeof video.requestPictureInPicture !== 'function') return [];
    const style = getComputedStyle(video);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return [];
    const rect = video.getBoundingClientRect();
    const width = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0));
    const height = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
    const visibleArea = width * height;
    if (width < 120 || height < 68 || visibleArea < 8160) return [];
    return [{ visibleArea, width: rect.width, height: rect.height, audible: !video.muted && video.volume > 0, active: false }];
  });
  candidates.sort((left, right) => right.visibleArea - left.visibleArea || Number(right.audible) - Number(left.audible));
  return candidates[0] ?? null;
})()`;

export const ENTER_VIDEO_PICTURE_IN_PICTURE_SCRIPT = `(async () => {
  if (!document.pictureInPictureEnabled) return false;
  if (document.pictureInPictureElement) return true;
  const candidates = Array.from(document.querySelectorAll('video')).flatMap((video) => {
    if (video.paused || video.ended || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.disablePictureInPicture || typeof video.requestPictureInPicture !== 'function') return [];
    const style = getComputedStyle(video);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return [];
    const rect = video.getBoundingClientRect();
    const width = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0));
    const height = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
    const visibleArea = width * height;
    if (width < 120 || height < 68 || visibleArea < 8160) return [];
    return [{ video, visibleArea, audible: !video.muted && video.volume > 0 }];
  });
  candidates.sort((left, right) => right.visibleArea - left.visibleArea || Number(right.audible) - Number(left.audible));
  const candidate = candidates[0]?.video;
  if (!candidate) return false;
  try {
    await candidate.requestPictureInPicture();
    return true;
  } catch {
    return false;
  }
})()`;

export const EXIT_VIDEO_PICTURE_IN_PICTURE_SCRIPT = `(async () => {
  if (!document.pictureInPictureElement || typeof document.exitPictureInPicture !== 'function') return false;
  try {
    await document.exitPictureInPicture();
    return true;
  } catch {
    return false;
  }
})()`;
