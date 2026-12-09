import type { Db } from 'mongodb';
import type { IEmailTransport } from '@scholaracle/agents';
import { slcRowsOfChildren } from '@scholaracle/agents';
import { logger } from '../logger';
import {
  CommunicationLogRepository,
  StudentRepository,
  UserRepository,
  serverAiConsentGate,
  type Student,
} from '@scholaracle/database';
import { GlanceSender, type GlanceInsightWriter } from './glance-sender';
import { userLocalHhmm, userLocalDateYmd } from '../digest/timezone-utils';

interface IUserGlanceDoc {
  _id: unknown;
  timezone?: string;
  email?: string;
  preferences?: {
    notifications?: {
      glanceSchedule?: { enabled?: boolean; time?: string };
    };
  };
}

export async function flushGlanceEmails(
  database: Db,
  transport: IEmailTransport,
  fromEmail: string,
  fromName: string,
  dashboardBaseUrl: string,
  insightService?: GlanceInsightWriter,
  now: Date = new Date()
): Promise<void> {
  const userRepo = new UserRepository(database);
  const studentRepo = new StudentRepository(database);
  const commLogRepo = new CommunicationLogRepository(database);
  // The AI paragraph needs server AI on for the recipient's account and the child's owner.
  const serverAiConsent = serverAiConsentGate(database);

  const ownerEmails = new Map<string, string | undefined>();
  const ownerEmailOf = async (ownerUserId: string): Promise<string | undefined> => {
    if (!ownerEmails.has(ownerUserId)) {
      ownerEmails.set(ownerUserId, (await userRepo.findById(ownerUserId))?.email);
    }
    return ownerEmails.get(ownerUserId);
  };

  const userDocs = (await database
    .collection('users')
    .find({
      'preferences.notifications.glanceSchedule.enabled': true,
      isSuspended: { $ne: true },
    })
    .project({ _id: 1, timezone: 1, preferences: 1, email: 1 })
    .toArray()) as unknown as IUserGlanceDoc[];

  for (const doc of userDocs) {
    try {
      const userId = String(doc._id);
      const tz = doc.timezone ?? 'America/New_York';
      const glanceTime = doc.preferences?.notifications?.glanceSchedule?.time ?? '07:00';
      const currentHhmm = userLocalHhmm(now, tz);

      if (currentHhmm !== glanceTime) continue;

      const todayYmd = userLocalDateYmd(now, tz);

      const students = await studentRepo.findByUserId(userId);
      if (students.length === 0) continue;

      const user = await userRepo.findById(userId);
      if (!user) continue;

      const schedule = user.preferences?.notifications?.digestSchedule;
      const recipientMode = schedule?.recipients ?? 'everybody';
      if (recipientMode === 'nobody') continue;

      const recipientEmails: string[] = [];
      if (recipientMode === 'specific') {
        recipientEmails.push(...((schedule?.specificRecipients as string[]) ?? []));
      } else {
        recipientEmails.push(user.email);
      }
      if (recipientEmails.length === 0) continue;

      const glanceSender = new GlanceSender(
        database,
        transport,
        fromEmail,
        fromName,
        dashboardBaseUrl,
        commLogRepo,
        insightService,
        serverAiConsent
      );

      for (const student of students) {
        const studentId = String(student._id);

        const alreadySent = await database.collection('communication_logs').findOne({
          userId,
          templateName: 'email_glance',
          relatedEntityId: studentId,
          status: 'sent',
          sentAt: {
            $gte: new Date(`${todayYmd}T00:00:00.000Z`),
            $lt: new Date(`${todayYmd}T23:59:59.999Z`),
          },
        });
        if (alreadySent) continue;

        const ownerUserId = student.dataUserId();
        let recipients = recipientEmails;
        if (recipientMode === 'specific') {
          const allowed = addressesAllowedFor(student, await ownerEmailOf(ownerUserId));
          recipients = recipientEmails.filter((email) => allowed.has(normalizeEmail(email)));
        }
        if (recipients.length === 0) continue;

        const child = {
          id: studentId,
          name: student.name,
          rows: await slcRowsOfChildren(database, ownerUserId, [student]),
          timeZone: tz,
          ownerUserId,
        };
        const ownerEmail = await ownerEmailOf(ownerUserId);
        for (const recipientEmail of recipients) {
          await glanceSender.sendGlanceForStudent(
            userId,
            child,
            recipientEmail,
            undefined,
            accountOfAddress(recipientEmail, [
              { email: user.email, userId },
              { email: ownerEmail, userId: ownerUserId },
              ...student.sharedWith
                .filter((person) => person.status === 'accepted')
                .map((person) => ({ email: person.email, userId: person.userId })),
            ])
          );
        }
      }
    } catch (err) {
      logger.error({ err, userId: String(doc._id), job: 'glance-email' }, 'error processing user');
    }
  }
}

/**
 * The account an address belongs to among the people who may get this child's glance (the
 * account whose setting it is, the owner, the adults the child is shared with). Undefined
 * for any other address, such as the child's own alert address.
 */
function accountOfAddress(
  address: string,
  people: readonly { readonly email?: string; readonly userId?: string }[]
): string | undefined {
  const wanted = normalizeEmail(address);
  return people.find(
    (person) =>
      person.userId !== undefined &&
      person.userId !== '' &&
      person.email !== undefined &&
      normalizeEmail(person.email) === wanted
  )?.userId;
}

/** Who may get a child's email: the owner, adults the child is shared with, and its alert address. */
function addressesAllowedFor(student: Student, ownerEmail: string | undefined): Set<string> {
  const sharedWith = student.sharedWith
    .filter((person) => person.status === 'accepted')
    .map((person) => person.email);
  return new Set(
    [ownerEmail, student.alertEmail, ...sharedWith].flatMap((address) =>
      address && normalizeEmail(address) !== '' ? [normalizeEmail(address)] : []
    )
  );
}

function normalizeEmail(address: string): string {
  return address.trim().toLowerCase();
}
