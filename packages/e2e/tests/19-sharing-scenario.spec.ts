import { test, expect, type APIRequestContext } from '@playwright/test';
import { loginExpecting } from '../fixtures/auth';
import { generateUniqueEmail, seedHeaders } from '../fixtures/test-data';

/**
 * SHARING SCENARIO — docs/sharing-spec.md §6, the owner's exact case with throwaway accounts.
 *
 *   Amy        → Rupert (member), Juliana (admin)
 *   Cornelius  → Juliana (admin), Jeanette (member)
 *   Graham     → Juliana (admin), Jeanette (member)
 *
 * Three invitations, six grants. SH-001 drives the API end to end (what the phone and web both
 * rely on); SH-002 checks the web pages: pending-invites banner, /dashboard/invites, "Shared with
 * you", hidden Edit/Delete for a member, the Family & guardians tab for member and owner, and the
 * Share dialog. Alerts (§6 step 6) land in S3 and are not covered here.
 */
test.describe('@feature Sharing scenario (spec §6)', () => {
  const apiBaseUrl = process.env['API_BASE_URL'] ?? 'http://localhost:2801';
  const password = 'SecurePass123!';

  interface Person {
    readonly email: string;
    readonly name: string;
    readonly token: string;
  }

  interface StudentRow {
    readonly id: string;
    readonly name: string;
    readonly access: 'owner' | 'admin' | 'member';
    readonly peopleCount: number;
  }

  interface InviteResult {
    readonly inviteGroupId: string;
    readonly perStudent: ReadonlyArray<{ readonly studentId: string; readonly status: string }>;
  }

  interface PendingRow {
    readonly studentId: string;
    readonly studentName: string;
    readonly inviteGroupId?: string;
    readonly invitedByName?: string;
    readonly invite: { readonly isAdmin: boolean };
  }

  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  async function registerUser(request: APIRequestContext, prefix: string, name: string): Promise<Person> {
    const email = generateUniqueEmail(prefix).toLowerCase();
    const res = await request.post(`${apiBaseUrl}/api/auth/register`, {
      data: { email, password, name },
    });
    expect(res.ok(), `register ${prefix}`).toBeTruthy();
    const body = (await res.json()) as { token?: string };
    expect(body.token).toBeTruthy();
    return { email, name, token: body.token! };
  }

  /**
   * A fresh account is on the free plan (one student). The owner of the scenario holds three,
   * so the seed route puts them on the family plan (the shared adults stay on free: §6 step 8).
   */
  async function registerOwner(request: APIRequestContext, prefix: string, name: string): Promise<Person> {
    const owner = await registerUser(request, prefix, name);
    const plan = await request.post(`${apiBaseUrl}/api/seed/set-plan`, {
      headers: seedHeaders(),
      data: { email: owner.email, plan: 'family' },
    });
    expect(plan.status(), 'seed set-plan family for the owner').toBe(200);
    return owner;
  }

  async function createStudent(
    request: APIRequestContext,
    owner: Person,
    name: string,
    grade: number
  ): Promise<{ id: string; name: string }> {
    const res = await request.post(`${apiBaseUrl}/api/students`, {
      data: { name, grade },
      headers: auth(owner.token),
    });
    expect(res.status(), `create ${name}`).toBe(201);
    const body = (await res.json()) as { id: string };
    return { id: body.id, name };
  }

  async function invite(
    request: APIRequestContext,
    inviter: Person,
    person: Person,
    studentIds: readonly string[],
    opts: { label: 'parent' | 'guardian' | 'caregiver'; isAdmin?: boolean }
  ): Promise<InviteResult> {
    const res = await request.post(`${apiBaseUrl}/api/sharing/invites`, {
      data: {
        email: person.email,
        name: person.name,
        label: opts.label,
        studentIds,
        ...(opts.isAdmin ? { isAdmin: true } : {}),
      },
      headers: auth(inviter.token),
    });
    expect(res.status(), `invite ${person.name}`).toBe(201);
    const body = (await res.json()) as InviteResult;
    expect(body.inviteGroupId).toBeTruthy();
    expect(body.perStudent.map((p) => p.status)).toEqual(studentIds.map(() => 'invited'));
    return body;
  }

  async function listStudents(request: APIRequestContext, person: Person): Promise<StudentRow[]> {
    const res = await request.get(`${apiBaseUrl}/api/students`, { headers: auth(person.token) });
    expect(res.ok()).toBeTruthy();
    const rows = (await res.json()) as StudentRow[];
    return [...rows].sort((a, b) => a.name.localeCompare(b.name));
  }

  async function pendingFor(request: APIRequestContext, person: Person): Promise<PendingRow[]> {
    const res = await request.get(`${apiBaseUrl}/api/sharing/invites/pending`, {
      headers: auth(person.token),
    });
    expect(res.ok()).toBeTruthy();
    return (await res.json()) as PendingRow[];
  }

  test('SH-001: owner shares three students with three adults; each sees exactly theirs with the right access', async ({
    request,
  }) => {
    test.setTimeout(120_000);

    // 1. Owner creates Amy, Cornelius, Graham.
    const owner = await registerOwner(request, 'share-owner', 'Raymond Owner');
    const amy = await createStudent(request, owner, 'Amy', 10);
    const cornelius = await createStudent(request, owner, 'Cornelius', 7);
    const graham = await createStudent(request, owner, 'Graham', 4);

    const juliana = await registerUser(request, 'share-juliana', 'Juliana');
    const rupert = await registerUser(request, 'share-rupert', 'Rupert');
    const jeanette = await registerUser(request, 'share-jeanette', 'Jeanette');

    // 2. Six grants in three invitations.
    const julianaInvite = await invite(request, owner, juliana, [amy.id, cornelius.id, graham.id], {
      label: 'parent',
      isAdmin: true,
    });
    const rupertInvite = await invite(request, owner, rupert, [amy.id], { label: 'parent' });
    const jeanetteInvite = await invite(request, owner, jeanette, [cornelius.id, graham.id], {
      label: 'guardian',
    });

    // Nobody else can accept Juliana's invitation: identity is the JWT email.
    const hijack = await request.post(`${apiBaseUrl}/api/sharing/invites/accept`, {
      data: { inviteGroupId: julianaInvite.inviteGroupId },
      headers: auth(rupert.token),
    });
    expect(hijack.status()).toBe(404);

    // 3–5. Each person sees their own pending list and accepts with their own token.
    const julianaPending = await pendingFor(request, juliana);
    expect(julianaPending.map((p) => p.studentName).sort()).toEqual(['Amy', 'Cornelius', 'Graham']);
    expect(new Set(julianaPending.map((p) => p.inviteGroupId))).toEqual(new Set([julianaInvite.inviteGroupId]));
    expect(julianaPending.every((p) => p.invite.isAdmin)).toBe(true);
    expect(julianaPending[0]!.invitedByName).toBe('Raymond Owner');

    const julianaAccept = await request.post(`${apiBaseUrl}/api/sharing/invites/accept`, {
      data: { inviteGroupId: julianaInvite.inviteGroupId },
      headers: auth(juliana.token),
    });
    expect(julianaAccept.status()).toBe(200);
    expect(((await julianaAccept.json()) as { studentIds: string[] }).studentIds).toHaveLength(3);

    const rupertPending = await pendingFor(request, rupert);
    expect(rupertPending.map((p) => p.studentName)).toEqual(['Amy']);
    const rupertAccept = await request.post(`${apiBaseUrl}/api/sharing/invites/accept`, {
      data: { inviteGroupId: rupertInvite.inviteGroupId },
      headers: auth(rupert.token),
    });
    expect(rupertAccept.status()).toBe(200);

    const jeanettePending = await pendingFor(request, jeanette);
    expect(jeanettePending.map((p) => p.studentName).sort()).toEqual(['Cornelius', 'Graham']);
    const jeanetteAccept = await request.post(`${apiBaseUrl}/api/sharing/invites/accept`, {
      data: { studentIds: [cornelius.id, graham.id] },
      headers: auth(jeanette.token),
    });
    expect(jeanetteAccept.status()).toBe(200);
    expect(await pendingFor(request, jeanette)).toEqual([]);
    expect(jeanetteInvite.perStudent).toHaveLength(2);

    // Each person's GET /api/students shows exactly their students with the right access.
    const ownerView = await listStudents(request, owner);
    expect(ownerView.map((s) => [s.name, s.access, s.peopleCount])).toEqual([
      ['Amy', 'owner', 3],
      ['Cornelius', 'owner', 3],
      ['Graham', 'owner', 3],
    ]);
    const julianaView = await listStudents(request, juliana);
    expect(julianaView.map((s) => [s.name, s.access])).toEqual([
      ['Amy', 'admin'],
      ['Cornelius', 'admin'],
      ['Graham', 'admin'],
    ]);
    const rupertView = await listStudents(request, rupert);
    expect(rupertView.map((s) => [s.name, s.access])).toEqual([['Amy', 'member']]);
    const jeanetteView = await listStudents(request, jeanette);
    expect(jeanetteView.map((s) => [s.name, s.access])).toEqual([
      ['Cornelius', 'member'],
      ['Graham', 'member'],
    ]);

    // 4. Juliana (admin) edits Cornelius but cannot remove him.
    const julianaEdit = await request.put(`${apiBaseUrl}/api/students/${cornelius.id}`, {
      data: { grade: 8 },
      headers: auth(juliana.token),
    });
    expect(julianaEdit.status()).toBe(200);
    const julianaDelete = await request.delete(`${apiBaseUrl}/api/students/${cornelius.id}`, {
      headers: auth(juliana.token),
    });
    expect(julianaDelete.status()).toBe(403);

    // 5. Jeanette (member) cannot edit.
    const jeanetteEdit = await request.put(`${apiBaseUrl}/api/students/${cornelius.id}`, {
      data: { name: 'Chris' },
      headers: auth(jeanette.token),
    });
    expect(jeanetteEdit.status()).toBe(403);

    // 6b. Jeanette leaves Graham herself and keeps Cornelius.
    const leave = await request.post(`${apiBaseUrl}/api/sharing/leave`, {
      data: { studentId: graham.id },
      headers: auth(jeanette.token),
    });
    expect(leave.status()).toBe(200);
    expect((await listStudents(request, jeanette)).map((s) => s.name)).toEqual(['Cornelius']);
    const grahamPeople = await request.get(`${apiBaseUrl}/api/students/${graham.id}/contacts`, {
      headers: auth(owner.token),
    });
    const grahamRows = (await grahamPeople.json()) as Array<{ email?: string }>;
    expect(grahamRows.some((r) => r.email === jeanette.email)).toBe(false);

    // 7. Owner removes Rupert from Amy: Rupert sees nothing.
    const removeRupert = await request.delete(
      `${apiBaseUrl}/api/students/${amy.id}/contacts/${encodeURIComponent(rupert.email)}`,
      { headers: auth(owner.token) }
    );
    expect(removeRupert.status()).toBe(200);
    expect(await listStudents(request, rupert)).toEqual([]);
    const rupertAmy = await request.get(`${apiBaseUrl}/api/students/${amy.id}`, {
      headers: auth(rupert.token),
    });
    expect(rupertAmy.status()).toBe(404);

    // 8. Jeanette (free plan) adds her own child: shared students did not count.
    const ownKid = await request.post(`${apiBaseUrl}/api/students`, {
      data: { name: 'Jeanette Junior', grade: 2 },
      headers: auth(jeanette.token),
    });
    expect(ownKid.status()).toBe(201);
    expect((await listStudents(request, jeanette)).map((s) => [s.name, s.access])).toEqual([
      ['Cornelius', 'member'],
      ['Jeanette Junior', 'owner'],
    ]);
  });

  test('SH-002: web — invites banner and page, "Shared with you", member and owner views of Family & guardians, Share dialog @local-only', async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(150_000);

    const owner = await registerOwner(request, 'share-web-owner', 'Raymond Owner');
    const cornelius = await createStudent(request, owner, 'Cornelius', 7);
    const graham = await createStudent(request, owner, 'Graham', 4);
    const jeanette = await registerUser(request, 'share-web-jeanette', 'Jeanette');
    const sent = await invite(request, owner, jeanette, [cornelius.id, graham.id], { label: 'guardian' });

    // Jeanette signs in: the dashboard shows the pending-invites banner.
    await loginExpecting(page, jeanette.email, password, '/dashboard');
    const banner = page.getByTestId('pending-invites-banner');
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(banner).toContainText('1 pending invitation');
    await page.getByTestId('pending-invites-link').click();
    await page.waitForURL(/\/dashboard\/invites/);

    // One card for the whole invitation; Accept takes both students.
    const card = page.getByTestId(`invite-card-${sent.inviteGroupId}`);
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText('Raymond Owner invited you to follow Cornelius and Graham');
    const acceptResponse = page.waitForResponse(
      (r) => r.url().includes('/api/sharing/invites/accept') && r.request().method() === 'POST'
    );
    await page.getByTestId(`invite-accept-${sent.inviteGroupId}`).click();
    expect((await acceptResponse).status()).toBe(200);
    await expect(page.getByTestId('invites-status')).toContainText('You now follow Cornelius and Graham');
    await expect(page.getByTestId('invites-empty')).toBeVisible({ timeout: 15_000 });

    // Students list: badge with the inviter's name; no Edit, no Delete for a member.
    await page.goto('/dashboard/students');
    await expect(page.getByTestId('shared-with-you')).toHaveCount(2, { timeout: 15_000 });
    await expect(page.getByTestId('shared-with-you').first()).toContainText('Shared with you · by Raymond Owner');
    await expect(page.getByTestId('button-delete-student')).toHaveCount(0);
    // Owners get the Edit link (`student-link`); members get Details (`student-details-link`).
    await expect(page.getByTestId('student-link')).toHaveCount(0);
    await expect(page.getByTestId('student-details-link')).toHaveCount(2);
    await expect(page.getByTestId('button-share')).toHaveCount(0);

    // Student page as a member: tab renamed, read-only overview, no connect, role-aware card.
    await page.goto(`/dashboard/students/${cornelius.id}?tab=parents`);
    await expect(page.getByTestId('tab-parents')).toHaveText('Family & guardians');
    const family = page.getByTestId('family-card');
    await expect(family).toBeVisible({ timeout: 15_000 });
    const myRow = page.getByTestId(`family-row-${jeanette.email}`);
    await expect(myRow).toBeVisible({ timeout: 15_000 });
    await expect(myRow).toContainText('(you)');
    await expect(page.getByTestId(`family-chip-role-${jeanette.email}`)).toHaveText('Member');
    await expect(page.getByTestId(`family-chip-status-${jeanette.email}`)).toHaveText('Accepted');
    await expect(page.getByTestId(`family-leave-${jeanette.email}`)).toBeVisible();
    await expect(page.getByTestId(`family-my-alerts-${jeanette.email}`)).toBeVisible();
    await expect(page.getByTestId('family-name-owner')).toContainText('Raymond Owner');
    await expect(page.getByTestId('family-share')).toHaveCount(0);
    await expect(page.getByTestId('family-member-note')).toBeVisible();
    await expect(page.getByTestId('button-share-student')).toHaveCount(0);

    // "My alerts" opens how she hears about this child: one panel on the child's Alerts tab.
    await page.getByTestId(`family-my-alerts-${jeanette.email}`).click();
    await expect(page.getByTestId('tab-alerts')).toHaveAttribute('aria-selected', 'true');
    const myAlerts = page.getByTestId('family-my-alerts-panel');
    await expect(myAlerts).toBeVisible({ timeout: 15_000 });
    await expect(myAlerts.getByTestId('family-alerts-delivery-account')).toBeChecked();
    await myAlerts.getByTestId('family-alerts-delivery-digest').check();
    await myAlerts.getByTestId('family-alerts-save').click();
    await expect(page.getByTestId('my-child-alerts-notice')).toContainText('Saved', { timeout: 15_000 });
    await expect(page.getByTestId('family-alerts-delivery-digest')).toBeChecked();

    await page.getByTestId('tab-overview').click();
    await expect(page.getByTestId('student-overview-readonly')).toBeVisible();
    await expect(page.getByTestId('button-save-student')).toHaveCount(0);
    await page.getByTestId('tab-sources').click();
    await expect(page.getByTestId('empty-sources')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('button-connect-source')).toHaveCount(0);

    // Owner's view in a fresh browser: management controls and the Share dialog.
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await loginExpecting(ownerPage, owner.email, password, '/dashboard');
    await ownerPage.goto(`/dashboard/students/${cornelius.id}?tab=parents`);
    await expect(ownerPage.getByTestId(`family-row-${jeanette.email}`)).toBeVisible({ timeout: 15_000 });
    await expect(ownerPage.getByTestId('family-share')).toBeVisible();
    await expect(ownerPage.getByTestId(`family-toggle-admin-${jeanette.email}`)).toHaveText(/Make admin/);
    await expect(ownerPage.getByTestId(`family-remove-${jeanette.email}`)).toBeVisible();
    await expect(ownerPage.getByTestId(`family-resend-${jeanette.email}`)).toContainText('Send sign-in link');
    await expect(ownerPage.getByTestId('family-name-owner')).toContainText('(you)');
    // The owner has the same panel for herself, on the same tab.
    await ownerPage.getByTestId('family-my-alerts-owner').click();
    await expect(ownerPage.getByTestId('family-my-alerts-panel')).toBeVisible({ timeout: 15_000 });
    await expect(ownerPage.getByTestId('family-alerts-delivery-now')).toBeVisible();
    await ownerPage.getByTestId('tab-parents').click();

    await ownerPage.getByTestId('family-share').click();
    const dialog = ownerPage.getByTestId('share-dialog');
    await expect(dialog).toBeVisible();
    await expect(ownerPage.getByTestId(`share-student-${cornelius.id}`)).toBeChecked({ timeout: 15_000 });
    await expect(ownerPage.getByTestId(`share-student-${graham.id}`)).not.toBeChecked();
    await expect(ownerPage.getByTestId('share-channel-email')).toBeChecked();
    await expect(ownerPage.getByTestId('share-channel-push')).toBeChecked();
    await expect(ownerPage.getByTestId('share-channel-sms')).not.toBeChecked();
    await ownerContext.close();
  });
});
