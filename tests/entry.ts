// What the tests need from the app, bundled for node by `npm test`.
export { DB } from '../src/data/db';
export { JOINT_SITES } from '../src/data/joints';
export * from '../src/quiz/decks';
export * from '../src/quiz/choices';
export * from '../src/quiz/session';
export { grade } from '../src/quiz/grader';
export { tierFor, lowerTier } from '../src/ui/tier';
export { Skeleton } from '../src/engine/skeleton';
export { bindVertices, skinPoints } from '../src/engine/soft';
export { TRACKS, poseAt } from '../src/engine/tracks';
export { decodeTrack, nodeMotion, POS_Q } from '../src/engine/rigStore';
export { BLADE, MOVEMENTS, MUSCLES, JOINT_KEYS, JOINT_GROUPS, JOINT_NAMES } from '../src/engine/motionTable';
export { placeOf } from '../src/engine/motion';
export { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
export { answerOnModel } from '../src/quiz/onModel';
export { PLACES, CLASSES } from '../src/data/places';
