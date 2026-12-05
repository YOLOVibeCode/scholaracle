/**
 * Wire contracts for parent-provisioned student logins
 * (`GET|POST|PATCH|DELETE /api/students/:id/login`).
 *
 * Parent-only. Studio clients must not import this module.
 */

export const STUDENT_LOGIN_STATUS_KEYS = [
  'provisioned',
  'email',
  'showGrades',
  'createdAt',
  'userId',
] as const;

export const STUDENT_LOGIN_INVITE_RESPONSE_KEYS = ['email', 'temporaryPassword'] as const;

/** GET /api/students/:id/login */
export interface IStudentLoginStatus {
  readonly provisioned: boolean;
  readonly email?: string;
  readonly showGrades: boolean;
  readonly createdAt?: string;
  readonly userId?: string;
}

/** POST /api/students/:id/login */
export interface IStudentLoginInviteRequest {
  readonly email?: string;
}

export interface IStudentLoginInviteResponse {
  readonly email: string;
  readonly temporaryPassword: string;
}

/** PATCH /api/students/:id/login */
export interface IStudentLoginPatchRequest {
  readonly showGrades: boolean;
}

/**
 * How long a child's sign-in QR code lives. A parent shows it on a screen and the child scans it
 * there and then, so it is short. The API mints it with this and the settings card says it.
 */
export const SIGN_IN_QR_LIFETIME_MINUTES = 15;

/**
 * How long a sign-in link sent by email or text lives, for a child or another adult. A parent
 * often forwards it, and it may be opened hours later. It still works once only, a newer link for
 * the same person replaces it, and it dies with the person's access. The API mints the link with
 * this, and the email, the text and the web confirmations say it.
 */
export const SENT_SIGN_IN_LINK_LIFETIME_HOURS = 24;

export const STUDENT_MAGIC_LINK_RESPONSE_KEYS = ['loginUrl', 'expiresAt', 'qrDataUrl'] as const;

/** POST /api/students/:id/login/magic-link: the QR sign-in, a `/login?magic=` URL. */
export interface IStudentMagicLinkResponse {
  readonly loginUrl: string;
  readonly expiresAt: string;
  readonly qrDataUrl: string;
}
