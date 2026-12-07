const RANDOM_MODULUS = 2147483647;

export function createSeededRandom(seed) {
  if (!Number.isSafeInteger(seed)) {
    throw new TypeError("seed must be a safe integer");
  }

  let state = ((seed % (RANDOM_MODULUS - 1)) + RANDOM_MODULUS - 1) %
    (RANDOM_MODULUS - 1) + 1;
  return () => {
    state = (state * 16807) % RANDOM_MODULUS;
    return (state - 1) / (RANDOM_MODULUS - 1);
  };
}
