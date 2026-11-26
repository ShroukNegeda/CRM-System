export function paymentDateLabel(
  value: string | Date | null | undefined,
  formatDate: (date: string | Date) => string,
  unknownLabel: string,
): string {
  return value ? formatDate(value) : unknownLabel;
}
