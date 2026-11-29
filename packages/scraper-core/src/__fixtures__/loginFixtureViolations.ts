const LOGIN_FORBIDDEN = ['keller', 'lake dallas', 'lakedallas', 'ldisd', 'kellerisd'] as const;

/** Parse attributes from a single input tag fragment (order-independent). */
export function parseInputTagAttrs(fragment: string): { type: string; value: string } {
  const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/i.exec(fragment);
  const valueMatch = /\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/i.exec(fragment);
  const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').toLowerCase();
  const value = valueMatch?.[1] ?? valueMatch?.[2] ?? valueMatch?.[3] ?? '';
  return { type, value };
}

export function hiddenInputNonemptyViolations(html: string): string[] {
  const violations: string[] = [];
  const re = /<input\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const attrs = parseInputTagAttrs(m[1] ?? '');
    if (attrs.type === 'hidden' && attrs.value.length > 0) {
      violations.push('hidden input with non-empty value');
    }
  }
  return violations;
}

export function loginFixtureViolations(text: string, file: string): string[] {
  const lower = text.toLowerCase();
  const violations: string[] = [];
  for (const bad of LOGIN_FORBIDDEN) {
    if (lower.includes(bad)) violations.push(`${file}: contains "${bad}"`);
  }
  if (lower.includes('data-captured-hidden')) {
    violations.push(`${file}: contains data-captured-hidden`);
  }
  if (/<script/i.test(text)) {
    violations.push(`${file}: contains <script`);
  }
  for (const v of hiddenInputNonemptyViolations(text)) {
    violations.push(`${file}: ${v}`);
  }
  return violations;
}
