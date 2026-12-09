import type { Db } from 'mongodb';
import { StudentRepository, UserRepository, serverAiConsentAllows } from '@scholaracle/database';
import type { IDigestServerAiConsent } from './interfaces';

/**
 * Server AI consent for a digest email, read from the database.
 *
 * The recipient is the account that owns the address the email goes to, not the pending
 * item's `userId`: a digest sent from a child's page (`POST /api/students/:id/send-digest`)
 * is kept under the child's owner even when it goes to a co-parent. The owner is the
 * account the child belongs to (`Student.dataUserId()`). Anything that cannot be resolved
 * (an address with no account, no child, an unreadable id) is not allowed.
 */
export function digestServerAiConsent(database: Db): IDigestServerAiConsent {
  const users = new UserRepository(database);
  const students = new StudentRepository(database);
  return {
    async allows({ recipientEmail, studentId }): Promise<boolean> {
      if (!studentId || recipientEmail.trim() === '') return false;
      try {
        const [recipient, student] = await Promise.all([
          users.findByEmail(recipientEmail),
          students.findById(studentId),
        ]);
        if (!recipient?._id || !student) return false;
        return await serverAiConsentAllows(database, [
          recipient._id.toString(),
          student.dataUserId(),
        ]);
      } catch {
        return false;
      }
    },
  };
}
