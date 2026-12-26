export interface JointSite {
  /** The bones that meet in the joint. */
  bones: string[];
  /** Where to look from, for the right side of the body (x to the left, y up, z forwards). */
  from: [number, number, number];
  /** A landmark on the joint surface, for a joint that is small against its bones. */
  at?: string;
}

/** Joints without a capsule or ligament of their own in the model: the bones that meet there stand for them. */
export const JOINT_SITES: Record<string, JointSite> = {
  'humero-ulnar-joint': { from: [-0.35, 0.1, 1], bones: ['humerus', 'ulna'], at: 'trochlea-of-humerus' },
  'humeroradial-joint': { from: [-0.35, 0.1, 1], bones: ['humerus', 'radius'], at: 'capitulum-of-humerus' },
  'proximal-radio-ulnar-joint': { from: [-0.35, 0.1, 1], bones: ['radius', 'ulna'], at: 'articular-circumference-of-head-of-radius' },
  'midcarpal-joint': { from: [0, 0.1, 1], bones: ['scaphoid-bone', 'lunate-bone', 'triquetrum-bone', 'trapezium-bone', 'trapezoid-bone', 'capitate-bone', 'hamate-bone'] },
  'carpometacarpal-joint-of-thumb': { from: [-0.35, 0.1, 1], bones: ['trapezium-bone', 'first-metacarpal-bone'] },
  'subtalar-joint': { from: [-0.9, 0.12, -0.45], bones: ['talus', 'calcaneus'] },
  'talocalcaneonavicular-joint': { from: [0.9, 0.35, 0.4], bones: ['talus', 'calcaneus', 'navicular-bone'] },
  'calcaneocuboid-joint': { from: [-1, 0.3, 0.15], bones: ['calcaneus', 'cuboid-bone'] },
  'transverse-tarsal-joint': { from: [-0.12, 0.95, 0.4], bones: ['talus', 'navicular-bone', 'calcaneus', 'cuboid-bone'] },
  'cuneonavicular-joint': { from: [0.4, 0.75, 0.55], bones: ['navicular-bone', 'medial-cuneiform-bone', 'intermediate-cuneiform-bone', 'lateral-cuneiform-bone'] },
  'median-atlanto-axial-joint': { from: [0, 0.55, -0.85], bones: ['atlas-c1', 'axis-c2'] },
  'lateral-atlanto-axial-joint': { from: [0, 0.05, 1], bones: ['atlas-c1', 'axis-c2'] },
  'uncovertebral-joints': { from: [-0.2, 0.08, 1], bones: ['vertebra-c3', 'vertebra-c4', 'vertebra-c5', 'vertebra-c6', 'vertebra-c7'] },
  'zygapophysial-joints': { from: [-0.4, 0.08, -1], bones: ['vertebra-l1', 'vertebra-l2', 'vertebra-l3', 'vertebra-l4', 'vertebra-l5'] },
  'lumbosacral-symphysis': { from: [-1, 0.1, 0.35], bones: ['vertebra-l5', 'sacrum'] },
  'cartilaginous-joints-of-sternum': { from: [-0.15, 0.05, 1], bones: ['manubrium-of-sternum', 'body-of-sternum', 'xiphoid-process'] },
  'manubriosternal-joint': { from: [-0.15, 0.05, 1], bones: ['manubrium-of-sternum', 'body-of-sternum'] },
  'xiphisternal-joint': { from: [-0.15, 0.05, 1], bones: ['body-of-sternum', 'xiphoid-process'] },
  'sternochondral-synchondrosis-of-first-rib': { from: [-0.15, 0.1, 1], bones: ['costal-cartilage-of-first-rib', 'manubrium-of-sternum'] },
  'sternochondral-joints': {
    from: [-0.15, 0.05, 1],
    bones: ['second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'].map((n) => `costal-cartilage-of-${n}-rib`),
  },
  'interchondral-joints': { from: [-0.3, 0.02, 1], bones: ['sixth', 'seventh', 'eighth', 'ninth'].map((n) => `costal-cartilage-of-${n}-rib`) },
  'costochondral-joints': {
    from: [-0.3, 0.05, 1],
    bones: ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'].map((n) => `costal-cartilage-of-${n}-rib`),
  },
  'cricothyroid-joint': { from: [-0.75, 0.1, 0.65], bones: ['cricoid-cartilage', 'thyroid-cartilage'] },
};
