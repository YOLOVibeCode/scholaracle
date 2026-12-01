import type { PortalProvider } from '../credentials/portalLoginStore';
import { canvasPasswordLoginUrl, type ISignInPageState } from '@scholaracle/scraper-core';

export interface IGoogleSignInGuidance {
  readonly title: string;
  readonly body: string;
  readonly openPortalUrl?: string;
}

export function googleSignInGuidance(
  provider: PortalProvider,
  portalBaseUrl: string,
  page: ISignInPageState
): IGoogleSignInGuidance {
  const providerName =
    page.identityProvider === 'microsoft'
      ? 'Microsoft'
      : page.identityProvider === 'clever'
        ? 'Clever'
        : page.identityProvider === 'classlink'
          ? 'ClassLink'
          : 'Google';

  if (provider === 'canvas') {
    return {
      title: `${providerName} sign-in not supported here`,
      body: 'Use your school’s own Canvas sign-in page with your parent email and password. Tap Open Canvas to continue there.',
      openPortalUrl: canvasPasswordLoginUrl(portalBaseUrl),
    };
  }

  if (provider === 'parent-square') {
    return {
      title: `${providerName} sign-in not supported here`,
      body: 'ParentSquare works with your email and password on their sign-in page. Sign out of Google and use email/password instead.',
    };
  }

  return {
    title: `${providerName} sign-in not supported here`,
    body: 'This app cannot complete Google or district SSO for you. Use your school portal’s email and password path instead.',
  };
}
