import { ApiClientError } from '@/lib/api/client';
import { deleteFailureMessage } from './deleteFailureMessage';

describe('deleteFailureMessage', () => {
  it('blames the password only when the server refused it', () => {
    expect(deleteFailureMessage(new ApiClientError('Invalid password', 401))).toMatch(/password/i);
  });

  it('passes on the server’s words when the paid plan could not be cancelled', () => {
    const fromServer =
      'Your paid plan could not be cancelled just now, so your account was not deleted. Please try again in a few minutes.';

    expect(deleteFailureMessage(new ApiClientError(fromServer, 502))).toBe(fromServer);
  });

  it('does not tell the person to check a password that was right', () => {
    const message = deleteFailureMessage(new ApiClientError('', 502));

    expect(message).not.toMatch(/password/i);
    expect(message).toMatch(/nothing was deleted/i);
  });

  it('says nothing was deleted when the request never reached the server', () => {
    expect(deleteFailureMessage(new TypeError('Failed to fetch'))).toMatch(/nothing was deleted/i);
  });
});
