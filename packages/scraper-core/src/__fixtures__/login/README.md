# Sign-in page fixtures

Trimmed HTML snapshots of each portal’s public sign-in page, captured in a real browser on 2026-11-29. They exercise sign-in table selectors and the `login.describeSignInPage` / `login.fillSignInPage` page functions in jsdom.

## Files

| File                        | Portal step                                                      |
| --------------------------- | ---------------------------------------------------------------- |
| `aeries-username-step.html` | Aeries two-step flow: e-mail visible, password hidden            |
| `aeries-password-step.html` | Aeries after **Next**: password visible                          |
| `skyward.html`              | Skyward username/password and SSO links                          |
| `canvas.html`               | Canvas login form plus hidden forgot-password form               |
| `parent-square.html`        | ParentSquare sign-in, registration, and hidden code verification |

## Visibility

Captured pages tagged elements that were not visible with `data-captured-hidden="1"`. Those attributes were removed and replaced with `style="display:none"`. Elements that were visible had inline `style` removed so jsdom matches what a user saw.

## Trimming rules

- Kept forms, labels, inputs, buttons, selects, and sign-in-related links with structural wrappers.
- Removed scripts, styles, images, comments, and inline event handlers.
- Hidden input `value` attributes were cleared; district names and contact info were replaced with synthetic **Example ISD** / demo hostnames.
- No fixture names a real school district, person, phone number, or street address.
- **ParentSquare** additionally drops site chrome (`header`, `footer`, `nav`, `template`, forgot-password dialog), mobile-app download blocks, and `class` tokens longer than 60 characters; the code-verification form keeps only its code `input`.
