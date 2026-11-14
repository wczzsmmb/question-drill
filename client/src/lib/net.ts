export function beaconPost(path: string, body: unknown): boolean {
  if (typeof navigator === 'undefined' || !navigator.sendBeacon) return false;
  try {
    const blob = new Blob([JSON.stringify(body)], { type: 'application/json' });
    return navigator.sendBeacon(`/api${path}`, blob);
  } catch {
    return false;
  }
}

export function arraysEqual(a: number[] | undefined | null, b: number[] | undefined | null): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((v, i) => v === right[i]);
}
