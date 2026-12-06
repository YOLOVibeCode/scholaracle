import { sanitizeEmailHtml } from './sanitizeEmailHtml';

describe('sanitizeEmailHtml', () => {
  it('keeps the email as it was written: markup, inline styles and links', () => {
    const html =
      '<table style="width:100%"><tr><td><h1 style="color:#4f46e5">Pip’s Snapshot</h1>' +
      '<p>2 missing &amp; 1 due</p><a href="https://scholarmancy.com/dashboard">Open</a>' +
      '<img src="https://scholarmancy.com/logo.png" alt="logo"></td></tr></table>';

    expect(sanitizeEmailHtml(html)).toBe(html);
  });

  it.each([
    ['a script', '<p>hi</p><script>alert(1)</script>', '<p>hi</p>'],
    // What is left is text: no script element comes back together.
    ['a script split around another', '<scr<script></script>ipt>alert(1)</script>', 'alert(1)'],
    ['an unclosed script tag', '<p>hi</p><script src="https://x.test/a.js">', '<p>hi</p>'],
    ['a frame', '<iframe src="https://x.test"></iframe><p>ok</p>', '<p>ok</p>'],
    ['an object', '<object data="x.swf"></object>', ''],
    ['a form', '<form action="https://x.test"><input name="p"></form>', ''],
    ['a comment', '<!--[if mso]><script>x</script><![endif]--><p>ok</p>', '<p>ok</p>'],
  ])('removes %s', (_what, html, expected) => {
    expect(sanitizeEmailHtml(html)).toBe(expected);
  });

  it.each([
    '<img src=x onerror="alert(1)">',
    '<img/onerror=alert(1) src=x>',
    "<p ONCLICK='alert(1)'>x</p>",
    '<svg onload=alert(1)></svg>',
  ])('removes the event handler from %s', (html) => {
    expect(sanitizeEmailHtml(html)).not.toMatch(/on(error|click|load)/i);
  });

  it.each([
    '<a href="javascript:alert(1)">x</a>',
    '<a href=" JaVaScRiPt:alert(1)">x</a>',
    '<a href="jav&#x09;ascript:alert(1)">x</a>',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<a href="javascript&colon;alert(1)">x</a>',
    "<a href='vbscript:msgbox(1)'>x</a>",
    '<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>',
  ])('takes the script address out of %s', (html) => {
    expect(sanitizeEmailHtml(html)).toBe('<a href="#">x</a>');
  });

  it('keeps an image given inline', () => {
    const html = '<img src="data:image/png;base64,iVBORw0KGgo=">';
    expect(sanitizeEmailHtml(html)).toBe(html);
  });

  it('defuses script in styles', () => {
    const out = sanitizeEmailHtml(
      '<div style="width: expression(alert(1)); background: url(javascript:alert(2))">x</div>'
    );
    expect(out).not.toMatch(/expression\s*\(|javascript:/i);
  });
});
