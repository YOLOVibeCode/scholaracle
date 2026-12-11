/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';

const mockPathname = { current: '/' };

jest.mock('next/navigation', () => ({ usePathname: () => mockPathname.current }));
// next/script needs Next's head manager; render a plain <script> that keeps the props.
jest.mock('next/script', () => {
  function ScriptStandIn({ strategy, ...props }: { strategy: string; src: string }): React.ReactElement {
    return <script data-strategy={strategy} {...props} />;
  }
  return { __esModule: true, default: ScriptStandIn };
});

import { VisitorCounter } from './VisitorCounter';

describe('VisitorCounter', () => {
  beforeEach(() => {
    mockPathname.current = '/';
  });

  it('loads the counter on the home page with the Scholarmancy site id and domain', () => {
    render(<VisitorCounter />);
    const tag = screen.getByTestId('script-visitor-counter');
    expect(tag.tagName).toBe('SCRIPT');
    expect(tag).toHaveAttribute('src', 'https://pulse.noctusoft.com/p');
    expect(tag).toHaveAttribute('data-website-id', 'dd95434f-58c9-430d-88aa-eb9d23c2b5fd');
    expect(tag).toHaveAttribute('data-domains', 'scholarmancy.com');
    expect(tag).toHaveAttribute('data-before-send', 'scholarmancyCounterBeforeSend');
    expect(tag).toHaveAttribute('data-strategy', 'afterInteractive');
  });

  it('registers the before-send filter on window', () => {
    expect(typeof (window as unknown as Record<string, unknown>).scholarmancyCounterBeforeSend).toBe('function');
  });

  it.each(['/pricing', '/get-app', '/guides/track-grades-canvas-aeries-skyward', '/register'])('loads on %s', (p) => {
    mockPathname.current = p;
    render(<VisitorCounter />);
    expect(screen.getByTestId('script-visitor-counter')).toBeInTheDocument();
  });

  it.each(['/dashboard', '/dashboard/students/abc', '/alerts', '/admin', '/login'])('is absent on %s', (p) => {
    mockPathname.current = p;
    render(<VisitorCounter />);
    expect(screen.queryByTestId('script-visitor-counter')).toBeNull();
  });
});
