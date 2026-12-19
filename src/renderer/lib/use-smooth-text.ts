import { useEffect, useState } from "react";
import { SMOOTH_STEP_MS, SmoothStream, visibleText } from "./smooth-stream";

/** 流式消息的平滑显示。挂载时直接显示已有内容，之后新增的部分按 SmoothStream 逐步露出。 */
export function useSmoothText(text: string, streaming: boolean): string {
  const [stream] = useState(() => {
    const s = new SmoothStream();
    s.reset(text.length);
    return s;
  });
  const [, setFrame] = useState(0);

  useEffect(() => {
    stream.push(text.length, performance.now());
  }, [text, stream]);

  useEffect(() => {
    if (!streaming && stream.settled) return;
    const timer = setInterval(() => {
      const before = stream.shown;
      stream.tick(!streaming);
      if (stream.shown !== before) setFrame((frame) => frame + 1);
      if (!streaming && stream.settled) clearInterval(timer);
    }, SMOOTH_STEP_MS);
    return () => clearInterval(timer);
  }, [streaming, stream]);

  return visibleText(text, stream.shown);
}
