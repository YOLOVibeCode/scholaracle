/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { ConnectSourceWizard } from './ConnectSourceWizard';

jest.mock('@/lib/api/sourceInvites', () => ({
  sourceInvitesApi: {
    issue: jest.fn(),
  },
}));

describe('ConnectSourceWizard Canvas pairing', () => {
  it('explains pairing in Safari and never offers a pairing-code field', () => {
    render(
      <ConnectSourceWizard open studentId="stu-1" onClose={() => undefined} />
    );

    fireEvent.click(screen.getByTestId('provider-canvas'));
    fireEvent.change(screen.getByTestId('input-portal-url'), {
      target: { value: 'https://district.instructure.com' },
    });
    fireEvent.click(screen.getByTestId('button-step2-next'));

    expect(screen.getByTestId('canvas-pairing-hint')).toHaveTextContent('Pair with Observer');
    expect(screen.getByTestId('canvas-pairing-hint')).toHaveTextContent(
      'never asks for the pairing code'
    );
    expect(screen.getByTestId('canvas-pairing-urls')).toHaveTextContent(
      'https://district.instructure.com/profile/settings'
    );
    expect(screen.getByTestId('canvas-pairing-urls')).toHaveTextContent(
      'https://district.instructure.com/login/canvas'
    );
    expect(screen.queryByTestId('input-pairing-code')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/pairing code/i)).not.toBeInTheDocument();
  });
});
