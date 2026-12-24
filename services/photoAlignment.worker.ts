import { estimateAlignment, type GrayImage } from './photoAlignment.ts';

self.onmessage = ({ data }: MessageEvent<[GrayImage, GrayImage]>) => {
  self.postMessage(estimateAlignment(...data));
};
