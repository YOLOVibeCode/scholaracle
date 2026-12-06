/**
 * An email's HTML made safe to show in the website: no scripts, frames, plugins or forms, no
 * event handlers, and no `javascript:` (or other script-carrying) addresses.
 *
 * The HTML is the server's own (digest, glance, sign-in and sharing templates), with names
 * and titles from school portals inside it. The page must still show it in a sandboxed
 * iframe (`sandbox=""`, as the email history does): this is the second fence, not the only
 * one. It removes what it does not want rather than parsing the document, so it errs on the
 * side of taking too much out.
 */

/** Elements dropped together with everything inside them. */
const BLOCK_ELEMENTS = [
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'noscript',
  'template',
  'textarea',
  'select',
  'button',
] as const;

/** Elements whose tags are dropped (their text, if any, stays). */
const DROPPED_TAGS = [
  ...BLOCK_ELEMENTS,
  'form',
  'input',
  'option',
  'base',
  'meta',
  'link',
] as const;

const BLOCK_PATTERN = new RegExp(`<(${BLOCK_ELEMENTS.join('|')})\\b[\\s\\S]*?<\\/\\1\\s*>`, 'gi');
const TAG_PATTERN = new RegExp(`<\\/?(?:${DROPPED_TAGS.join('|')})\\b[^>]*>`, 'gi');
const COMMENT_PATTERN = /<!--[\s\S]*?(?:-->|$)/g;
/** `onclick=…`, `onerror=…`, also right after a quote or slash (`<img/onerror=…>`). */
const EVENT_HANDLER_PATTERN = /([\s"'/])on[a-z0-9_:-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi;
const SRCDOC_PATTERN = /([\s"'/])srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi;
const URL_ATTRIBUTE_PATTERN =
  /([\s"'/](?:href|src|action|formaction|xlink:href|background|poster|lowsrc|dynsrc|srcset|ping|cite)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]*)/gi;
const CSS_EXPRESSION_PATTERN = /expression\s*\(/gi;
const CSS_SCRIPT_URL_PATTERN = /url\s*\(\s*(['"]?)\s*(?:javascript|vbscript)\s*:/gi;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  colon: ':',
  tab: '\t',
  newline: '\n',
  nbsp: ' ',
  lpar: '(',
  rpar: ')',
};

/** What a browser reads an attribute value as: entities decoded, quotes gone. */
function attributeValue(raw: string): string {
  const unquoted =
    (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
      ? raw.slice(1, -1)
      : raw;
  return unquoted
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match);
}

/** Whether an address would run something: `javascript:`, `vbscript:`, or non-image `data:`. */
function isScriptUrl(raw: string): boolean {
  // Browsers ignore control characters and whitespace inside the scheme.
  const compact = attributeValue(raw)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000- \u007f-\u009f]/g, '')
    .toLowerCase();
  if (compact.startsWith('javascript:') || compact.startsWith('vbscript:')) return true;
  if (compact.startsWith('data:')) {
    return !/^data:image\/(?:png|gif|jpe?g|webp);/.test(compact);
  }
  // srcset is a list: any entry that runs something spoils it.
  return /,\s*(?:javascript|vbscript):/.test(compact);
}

function sanitizeOnce(html: string): string {
  return html
    .replace(COMMENT_PATTERN, '')
    .replace(BLOCK_PATTERN, '')
    .replace(TAG_PATTERN, '')
    .replace(EVENT_HANDLER_PATTERN, '$1')
    .replace(SRCDOC_PATTERN, '$1')
    .replace(URL_ATTRIBUTE_PATTERN, (match, prefix: string, value: string) =>
      isScriptUrl(value) ? `${prefix}"#"` : match
    )
    .replace(CSS_EXPRESSION_PATTERN, 'blocked(')
    .replace(CSS_SCRIPT_URL_PATTERN, 'url($1#blocked:');
}

/**
 * The HTML without what could run. Repeated until nothing changes, so a tag hidden inside
 * another (`<scr<script></script>ipt>`) does not come back together.
 */
export function sanitizeEmailHtml(html: string): string {
  let current = html;
  for (let pass = 0; pass < 10; pass += 1) {
    const next = sanitizeOnce(current);
    if (next === current) return next;
    current = next;
  }
  // Still changing after ten passes: nothing of it is shown.
  return '';
}
