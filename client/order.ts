// Stored orders of items the user moved (hosts).

/**
 * A stored order after moving `key` to position `to` among the items on screen (`shown`, in their current
 * order). The shown items take that order at the front; items not on screen keep their stored order behind them.
 */
export function moveInOrder(order: readonly string[], shown: readonly string[], key: string, to: number): string[] {
  const moved = shown.filter((candidate) => candidate !== key);
  moved.splice(Math.max(0, Math.min(to, moved.length)), 0, key);
  return [...moved, ...order.filter((candidate) => !moved.includes(candidate))];
}
