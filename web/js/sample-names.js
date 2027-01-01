// Made-up players for the practice board and the local demo.
export const SAMPLE_NAMES = ['William', 'Monica', 'Pumpkin', 'Danny', 'Sharon', 'Billy', 'Kevin', 'T.J.', 'Anjali', 'Honey'];

/** A random few of them, different each time but always in this order. */
export function sampleNames(count) {
  const names = [...SAMPLE_NAMES];
  while (names.length > count) names.splice(Math.floor(Math.random() * names.length), 1);
  return names;
}
