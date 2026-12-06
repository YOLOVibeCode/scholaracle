/**
 * Same-frame popup policy for portal WebViews.
 *
 * Portals such as Skyward open their pages in new windows: window.open(url),
 * links with target="_blank", and forms that POST into a named window. A
 * WebView has no second window, so these must continue in the same frame.
 *
 * POPUP_BOOT_JS runs before the page's own scripts
 * (injectedJavaScriptBeforeContentLoaded). It:
 *   - replaces window.open with a stand-in window: pages write into it (Skyward
 *     writes a loading animation with `w.document.write`) and post a form into
 *     it by name. The stand-in has its own scratch document, so those writes never
 *     touch this page; a form posted into it goes to _self (below) with its POST
 *     body. Only when no form follows within OPEN_FOLLOW_MS is the opened address
 *     loaded here. Setting `w.location` on the stand-in loads it here at once.
 *     (Returning `window` itself let Skyward's Android path write over the page,
 *     which removed the sign-in form before it was posted: the phone landed on a
 *     blank helper page and read nothing.);
 *   - forces form.target and link target to "_self" at submit and click time,
 *     so POST bodies survive (a re-sent URL would lose them);
 *   - patches HTMLFormElement.prototype.submit, which does not fire "submit".
 *
 * onOpenWindow on the WebView is the fallback for windows the boot script did
 * not catch (Android can run page scripts before early injection lands).
 *
 * This replaces the old intercept of navigationType === "other", which
 * re-sent every Skyward navigation as another "other" navigation: an endless
 * loop on iOS, and never triggered on Android.
 */

/**
 * How long a window.open waits for a form to be posted into it before its address is
 * loaded here instead. Skyward posts in the same task; other portals may animate first.
 */
export const OPEN_FOLLOW_MS = 1000;

export const POPUP_BOOT_JS = `(function () {
  if (window.__slc_popup_boot__) return;
  window.__slc_popup_boot__ = true;
  var OPEN_FOLLOW_MS = ${OPEN_FOLLOW_MS};
  var navigable = function (url) {
    if (url === undefined || url === null) return '';
    var s = String(url);
    if (s === '' || s === 'about:blank') return '';
    if (/^\\s*javascript:/i.test(s)) return '';
    return s;
  };
  var pending = null;
  var cancelPending = function () {
    if (pending !== null) { clearTimeout(pending); pending = null; }
  };
  var goNow = function (url) {
    cancelPending();
    var s = navigable(url);
    if (s !== '') window.location.assign(s);
  };
  var scratchDocument = function () {
    try {
      if (document.implementation && document.implementation.createHTMLDocument) {
        return document.implementation.createHTMLDocument('');
      }
    } catch (e) {}
    var noop = function () {};
    return { open: noop, write: noop, writeln: noop, close: noop, body: null, forms: [] };
  };
  window.open = function (url, name) {
    cancelPending();
    var place = { href: '' };
    place.assign = function (u) { goNow(u); };
    place.replace = function (u) { goNow(u); };
    var stand = {
      document: scratchDocument(),
      closed: false,
      opener: window,
      name: name === undefined || name === null ? '' : String(name),
      focus: function () {},
      blur: function () {},
      close: function () { stand.closed = true; },
      moveTo: function () {},
      resizeTo: function () {},
      postMessage: function () {}
    };
    Object.defineProperty(stand, 'location', {
      get: function () { return place; },
      set: function (u) { goNow(u); }
    });
    var s = navigable(url);
    if (s !== '') {
      pending = setTimeout(function () { pending = null; window.location.assign(s); }, OPEN_FOLLOW_MS);
    }
    return stand;
  };
  var toSelf = function (el) {
    if (el && el.target && el.target !== '_self') el.target = '_self';
  };
  // A form posted into the opened window carries what that window needed (Skyward's
  // session): it goes here, with its body, and the bare address is not loaded after it.
  document.addEventListener('submit', function (e) { cancelPending(); toSelf(e.target); }, true);
  document.addEventListener('click', function (e) {
    var n = e.target;
    while (n && n.nodeType === 1 && n.tagName !== 'A') n = n.parentNode;
    if (n && n.nodeType === 1) toSelf(n);
  }, true);
  if (window.HTMLFormElement && window.HTMLFormElement.prototype) {
    var submit = window.HTMLFormElement.prototype.submit;
    window.HTMLFormElement.prototype.submit = function () {
      cancelPending();
      toSelf(this);
      return submit.apply(this, arguments);
    };
  }
})();
true;`;

/**
 * Decide whether an onOpenWindow request should continue in the same frame.
 * Only http(s) URLs are followed; a repeat of the URL being opened right now
 * is dropped so a page that re-opens on every load cannot loop.
 */
export function shouldFollowOpenWindow(params: {
  readonly targetUrl: string;
  readonly lastFollowedUrl: string | null;
  readonly msSinceLastFollow: number;
}): boolean {
  const { targetUrl, lastFollowedUrl, msSinceLastFollow } = params;
  if (!/^https?:\/\//i.test(targetUrl)) return false;
  if (lastFollowedUrl === targetUrl && msSinceLastFollow < 5000) return false;
  return true;
}
