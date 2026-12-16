// Orders text by code unit, so the result is the same on every machine and in the
// Function (localeCompare depends on the runtime's locale). Equal text gives 0,
// which a sort comparator needs.
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
