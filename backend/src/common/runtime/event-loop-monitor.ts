import { Logger } from '@nestjs/common';
import { monitorEventLoopDelay } from 'node:perf_hooks';

/**
 * Event loop kechikishini o‘lchaydi: jarayon (API/worker) bir necha soniya javob bermasa, logga
 * `Event loop N ms band bo‘ldi` yoziladi — «API qotib qoldi» holatlarini aniqlash uchun.
 */
export function startEventLoopMonitor(
  name: string,
  thresholdMs = 1000,
): () => void {
  const logger = new Logger(`EventLoop:${name}`);
  const histogram = monitorEventLoopDelay({ resolution: 20 });
  histogram.enable();
  const timer = setInterval(() => {
    const maxMs = Math.round(histogram.max / 1e6);
    histogram.reset();
    if (maxMs >= thresholdMs) {
      logger.warn(`Event loop ${maxMs} ms davomida band bo‘ldi`);
    }
  }, 5000);
  timer.unref();
  return () => {
    clearInterval(timer);
    histogram.disable();
  };
}
