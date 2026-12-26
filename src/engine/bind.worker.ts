// Finds the nodes that every vertex follows (soft.ts) away from the main thread.
import { bindVertices } from './soft';

export interface BindJob {
  id: number;
  pos: Float32Array;
  nodes: Float32Array;
  link: Uint16Array;
  /** vertices on the left (x > 0) are served by the mirrored nodes, numbered `split` higher */
  split: number;
}

self.onmessage = (e: MessageEvent<BindJob>) => {
  const { id, pos, nodes, link, split } = e.data;
  const left: number[] = [];
  if (split) for (let i = 0; i < pos.length; i += 3) if (pos[i] > 0) {
    pos[i] = -pos[i];
    left.push(i / 3);
  }
  const { idx, w } = bindVertices(pos, { pos: nodes, link });
  for (const v of left) for (let k = 0; k < 4; k++) idx[v * 4 + k] += split;
  (self as unknown as Worker).postMessage({ id, idx, w }, [idx.buffer, w.buffer]);
};
