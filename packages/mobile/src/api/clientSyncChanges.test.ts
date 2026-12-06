/**
 * The "changed in the latest sync" mark through the phone's API client. fetch is mocked: no
 * network.
 */

import * as SecureStore from 'expo-secure-store';
import type {
  IActionBoardResponse,
  IActionItem,
  IStudentGradesResponse,
} from '@scholaracle/contracts';
import { ScholarmancyApiClient } from './client';

const BASE_URL = 'https://api.test.local';
const STUDENT_ID = 'stu-casey';
const secureStoreData = new Map<string, string>();

function mockFetch(body: unknown): jest.Mock {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    statusText: '200',
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response);
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function boardItem(id: string, extra: Partial<IActionItem> = {}): IActionItem {
  return {
    assignmentExternalId: id,
    title: `Assignment ${id}`,
    status: 'missing',
    isOverdue: true,
    course: { externalId: 'c-geo', name: 'Geometry', riskLevel: 'none' },
    assets: [],
    materials: [],
    ...extra,
  };
}

describe('ScholarmancyApiClient latest-sync marks', () => {
  let client: ScholarmancyApiClient;

  beforeEach(() => {
    secureStoreData.clear();
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(
      async (key: string) => secureStoreData.get(key) ?? null
    );
    secureStoreData.set('slc_access_token', 'jwt-access-token-1');
    client = new ScholarmancyApiClient(BASE_URL);
  });

  it('getStudentAssignments carries each item mark and keeps the board order', async () => {
    const board: IActionBoardResponse = {
      studentId: STUDENT_ID,
      studentName: 'Casey Example',
      changesSinceLastSync: 2,
      buckets: [
        {
          id: 'needs_attention',
          label: 'Needs attention',
          count: 2,
          items: [
            boardItem('a-old'),
            boardItem('a-new', { changedSinceLastSync: true, changeKind: 'missing' }),
          ],
        },
        {
          id: 'due_soon',
          label: 'Due soon',
          count: 2,
          items: [
            boardItem('a-due', {
              status: 'unknown',
              isOverdue: false,
              changedSinceLastSync: true,
              changeKind: 'due',
            }),
            boardItem('a-same', {
              status: 'unknown',
              isOverdue: false,
              changedSinceLastSync: false,
            }),
          ],
        },
      ],
    };
    const fetchMock = mockFetch(board);

    const items = await client.getStudentAssignments(STUDENT_ID);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${BASE_URL}/api/students/${STUDENT_ID}/action-board`
    );
    expect(items.map((i) => i.assignmentExternalId)).toEqual(['a-old', 'a-new', 'a-due', 'a-same']);
    expect(items[0]).toMatchObject({ changedSinceLastSync: false });
    expect(items[0]).not.toHaveProperty('changeKind');
    expect(items[1]).toMatchObject({ changedSinceLastSync: true, changeKind: 'missing' });
    expect(items[2]).toMatchObject({ changedSinceLastSync: true, changeKind: 'due' });
    expect(items[3]).toMatchObject({ changedSinceLastSync: false });
  });

  it('getStudentAssignments drops a stray kind when the item is not marked', async () => {
    mockFetch({
      studentId: STUDENT_ID,
      studentName: 'Casey Example',
      buckets: [
        {
          id: 'due_soon',
          label: 'Due soon',
          count: 1,
          items: [boardItem('a-1', { changedSinceLastSync: false, changeKind: 'new' })],
        },
      ],
    });
    const [item] = await client.getStudentAssignments(STUDENT_ID);
    expect(item?.changedSinceLastSync).toBe(false);
    expect(item).not.toHaveProperty('changeKind');
  });

  it('getStudentGrades passes course and assignment marks and the count straight through', async () => {
    const grades: IStudentGradesResponse = {
      studentId: STUDENT_ID,
      studentName: 'Casey Example',
      overallGPA: 3.2,
      atRiskCourses: 0,
      changesSinceLastSync: 2,
      courseGrades: [
        {
          courseExternalId: 'c-geo',
          courseName: 'Geometry',
          officialGrade: 88,
          letterGrade: 'B+',
          gradeSource: 'sis',
          totalAssignments: 1,
          gradedAssignments: 1,
          missingAssignments: 0,
          lateAssignments: 0,
          totalPointsPossible: 10,
          totalPointsEarned: 9,
          recentTrend: 'improving',
          riskLevel: 'none',
          materialCount: 0,
          changedSinceLastSync: true,
          changeKind: 'grade',
          changeDirection: 'up',
          assignments: [
            {
              externalId: 'a-hw',
              title: 'Homework 1',
              status: 'graded',
              isOverdue: false,
              changedSinceLastSync: true,
              changeKind: 'grade',
            },
          ],
        },
      ],
    };
    mockFetch(grades);

    const res = await client.getStudentGrades(STUDENT_ID);

    expect(res.changesSinceLastSync).toBe(2);
    expect(res.courseGrades[0]).toMatchObject({
      changedSinceLastSync: true,
      changeKind: 'grade',
      changeDirection: 'up',
    });
    expect(res.courseGrades[0]?.assignments[0]).toMatchObject({
      changedSinceLastSync: true,
      changeKind: 'grade',
    });
  });
});
