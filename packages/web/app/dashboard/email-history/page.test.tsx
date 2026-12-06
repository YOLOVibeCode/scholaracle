/**
 * The old Email History address still works: it sends the reader to Messages.
 */
import { redirect } from 'next/navigation';
import EmailHistoryRedirect from './page';

jest.mock('next/navigation', () => ({
  redirect: jest.fn(() => {
    throw new Error('NEXT_REDIRECT');
  }),
}));

describe('/dashboard/email-history', () => {
  it('redirects to /dashboard/messages', () => {
    expect(() => EmailHistoryRedirect()).toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenCalledWith('/dashboard/messages');
  });
});
