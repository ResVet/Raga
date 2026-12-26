// Finds the nodes that every vertex follows (soft.ts) away from the main thread.
import { bindVertices, indexNodes, type NodeIndex } from './soft';

export interface BindJob {
  id: number;
  pos: Float32Array;
  /** number of the node set; its nodes and links come with the first job that uses it */
  set: number;
  nodes?: Float32Array;
  link?: Uint16Array;
  /** vertices on the left (x > 0) are served by the mirrored nodes, numbered `split` higher */
  split: number;
}

const sets = new Map<number, NodeIndex>();

self.onmessage = (e: MessageEvent<BindJob>) => {
  const { id, pos, set, nodes, link, split } = e.data;
  if (nodes && link) sets.set(set, indexNodes({ pos: nodes, link }));
  const left: number[] = [];
  if (split) for (let i = 0; i < pos.length; i += 3) if (pos[i] > 0) {
    pos[i] = -pos[i];
    left.push(i / 3);
  }
  const { idx, w } = bindVertices(pos, sets.get(set)!);
  for (const v of left) for (let k = 0; k < 4; k++) idx[v * 4 + k] += split;
  (self as unknown as Worker).postMessage({ id, idx, w }, [idx.buffer, w.buffer]);
};
