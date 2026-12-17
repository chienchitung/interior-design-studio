export interface VideoFrame {
  src: string;
  seconds: number;
  width: number;
  height: number;
}

// Work from local object URLs only. Canvas re-encoding strips audio and source metadata.
export async function extractFrames(file: File, signal: AbortSignal, progress: (n: number) => void) {
  if (!file.size || file.size > 512 * 1024 * 1024) throw Error('請選擇非空白且小於 512 MB 的短片。');
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const waitFor = (event: string, start: () => void) =>
    new Promise<void>((resolve, reject) => {
      const done = (error?: Error) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        video.removeEventListener('error', failed);
        video.removeEventListener(event, loaded);
        if (error) reject(error);
        else resolve();
      };
      const loaded = () => done();
      const abort = () => done(new DOMException('Cancelled', 'AbortError'));
      const failed = () =>
        done(Error('無法讀取這段影片。請改用瀏覽器可播放的 MP4（H.264），或縮短影片後再試。'));
      const timer = setTimeout(failed, 15000);
      signal.addEventListener('abort', abort);
      video.addEventListener('error', failed);
      video.addEventListener(event, loaded);
      if (signal.aborted) return abort();
      try {
        start();
      } catch {
        failed();
      }
    });
  try {
    await waitFor('loadedmetadata', () => {
      video.src = url;
      video.load();
    });
    const { duration, videoWidth, videoHeight } = video;
    if (!Number.isFinite(duration) || duration < 1 || duration > 180 || !videoWidth || !videoHeight)
      throw Error('請使用長度 1 秒至 3 分鐘的影片。較長的影片請先剪輯。');
    const canvas = document.createElement('canvas');
    const factor = Math.min(1, 768 / Math.max(videoWidth, videoHeight));
    canvas.width = Math.max(1, Math.round(videoWidth * factor));
    canvas.height = Math.max(1, Math.round(videoHeight * factor));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('裝置無法擷取畫面。');
    const count = Math.max(4, Math.min(16, Math.ceil(duration / 2)));
    const frames: VideoFrame[] = [];
    for (let i = 0; i < count; i++) {
      const seconds = (duration * (i + 0.5)) / count;
      await waitFor('seeked', () => {
        video.currentTime = seconds;
      });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push({
        seconds,
        width: canvas.width,
        height: canvas.height,
        src: canvas.toDataURL('image/jpeg', 0.82),
      });
      progress(Math.round(((i + 1) * 100) / count));
    }
    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
