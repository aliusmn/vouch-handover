export function blankToNull(value: string | null): string | null {
  return value === null || isBlank(value) ? null : value;
}

export function isBlank(text: string): boolean {
  return text.trim() === '';
}
