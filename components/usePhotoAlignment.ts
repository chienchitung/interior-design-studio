import { useEffect, useRef, useState } from 'react';
import type { AlignmentResult, GrayImage } from '../services/photoAlignment';

type Status = AlignmentResult | { status: 'pending' | 'unavailable' };

function thumbnail(image: HTMLImageElement): GrayImage {
  const { naturalWidth: w, naturalHeight: h } = image;
  const k = 384 / Math.max(w, h);
  const canvas = document.createElement('canvas');
  const width = (canvas.width = Math.round(w * k));
  const height = (canvas.height = Math.round(h * k));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const pixels = new Uint8Array(width * height);
  for (let i = 0; i < pixels.length; i++)
    pixels[i] = (rgba[i * 4] + 2 * rgba[i * 4 + 1] + rgba[i * 4 + 2]) >> 2;
  return { width, height, pixels };
}

// The viewer remounts the divider when either source changes. Send only
// bounded luminance thumbnails to a disposable, same-origin worker.
export function usePhotoAlignment(ready: boolean) {
  const original = useRef<HTMLImageElement>(null);
  const proposal = useRef<HTMLImageElement>(null);
  const [result, setResult] = useState<Status>({ status: 'pending' });
  useEffect(() => {
    if (!ready || !original.current || !proposal.current) return;
    let worker: Worker | undefined;
    let active = true;
    const finish = (result: Status) => {
      if (!active) return;
      active = false;
      clearTimeout(timeout);
      worker?.terminate();
      setResult(result);
    };
    const fail = () => finish({ status: 'unavailable' });
    const timeout = window.setTimeout(fail, 5000);
    try {
      const a = thumbnail(original.current),
        b = thumbnail(proposal.current);
      worker = new Worker(new URL('../services/photoAlignment.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = ({ data }: MessageEvent<AlignmentResult>) => finish(data);
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.postMessage([a, b], [a.pixels.buffer, b.pixels.buffer]);
    } catch {
      fail();
    }
    return () => {
      active = false;
      clearTimeout(timeout);
      worker?.terminate();
    };
  }, [ready]);
  return { original, proposal, result };
}
