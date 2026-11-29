export function beaconPost(path: string, body: unknown): boolean {
  if (typeof navigator === 'undefined' || !navigator.sendBeacon) return false;
  try {
    const blob = new Blob([JSON.stringify(body)], { type: 'application/json' });
    return navigator.sendBeacon(`/api${path}`, blob);
  } catch {
    return false;
  }
}

/** 草稿比对：选择/判断是 number[]，填空是 string[]，统一按字符串比 */
export function arraysEqual(
  a: readonly (number | string)[] | undefined | null,
  b: readonly (number | string)[] | undefined | null,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((v, i) => String(v) === String(right[i]));
}
