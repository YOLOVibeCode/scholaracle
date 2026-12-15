/**
 * One household: Maya and Leo. Sam is on Maya only. Kim is on both.
 * Each child's pages, and a child's login on files, must not show the other child.
 */

import { Readable } from 'node:stream';
import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { StudentRepository } from '@scholaracle/database';
import { studentsRouter } from './students';
import { createAssetServeRouter } from '../assets/assets';
import { authMiddleware } from '../../middleware/auth';
import { requireParent } from '../../middleware/requireRole';
import { createErrorHandler } from '../../middleware/errorHandler';
import type { IAssetStore } from '../../services/assets/IAssetStore';

const JWT_SECRET = 'household-visibility-jwt-secret';
const OWNER = 'visibility-owner@test.com';
const SAM = 'visibility-sam@test.com';
const KIM = 'visibility-kim@test.com';
const MAYA_LOGIN = 'visibility-maya-login@test.com';
const LEO_ASSIGNMENT = 'Leo lab report';
const MAYA_ASSIGNMENT = 'Maya essay';
const LEO_MATERIAL = 'Leo biology packet';
const MAYA_MATERIAL = 'Maya history packet';
const LEO_COMMENT = 'Leo comment should not leak';
const MAYA_COMMENT = 'Maya comment is fine';
const LEO_ASSET = 'visibility-leo-asset';
const MAYA_ASSET = 'visibility-maya-asset';

function accepted(userId: string, email: string) {
  return {
    userId,
    email,
    role: 'parent' as const,
    status: 'accepted' as const,
    invitedAt: new Date(),
    acceptedAt: new Date(),
  };
}

function memoryAssetStore(): IAssetStore {
  const files = new Map<string, Buffer>([
    [LEO_ASSET, Buffer.from('%PDF-1.4 leo')],
    [MAYA_ASSET, Buffer.from('%PDF-1.4 maya')],
  ]);
  return {
    put: async () => undefined,
    get: async (key) => {
      const bytes = files.get(key) ?? Buffer.from('missing');
      return {
        stream: Readable.from(bytes),
        metadata: { contentType: 'application/pdf', contentLength: bytes.length },
      };
    },
    delete: async () => undefined,
    exists: async (key) => files.has(key),
    getSignedUrl: async () => '',
  };
}

describe('Household visibility sweep', () => {
  let app: Express;
  let database: Db;
  let mongoClient: MongoClient;
  let authService: AuthService;
  let ownerId = '';
  let mayaId = '';
  let leoId = '';
  const tokens = { owner: '', sam: '', kim: '', mayaLogin: '' };

  async function signUp(email: string, name: string): Promise<{ id: string; token: string }> {
    await database.collection('users').deleteMany({ email });
    const reg = await authService.register(email, 'password123', name);
    if (!reg.success || !reg.token || !reg.user?.id) {
      throw new Error(`Failed to create ${email}`);
    }
    return { id: reg.user.id, token: reg.token };
  }

  beforeAll(async () => {
    mongoClient = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await mongoClient.connect();
    database = mongoClient.db(`household_visibility_${process.pid}`);
    authService = new AuthService(database, JWT_SECRET);

    app = express();
    app.use(express.json());
    app.use(
      '/api/students',
      authMiddleware(authService),
      requireParent,
      studentsRouter({ database, baseUrl: 'http://test.example', jwtSecret: JWT_SECRET })
    );
    app.use(
      '/api/assets',
      createAssetServeRouter({
        database,
        jwtSecret: JWT_SECRET,
        connectorJwtSecret: `${JWT_SECRET}-connector`,
        assetStore: memoryAssetStore(),
        baseUrl: 'http://test.example',
        authService,
      })
    );
    app.use(createErrorHandler());

    const owner = await signUp(OWNER, 'Dana');
    const sam = await signUp(SAM, 'Sam');
    const kim = await signUp(KIM, 'Kim');
    ownerId = owner.id;
    tokens.owner = owner.token;
    tokens.sam = sam.token;
    tokens.kim = kim.token;

    await database
      .collection('students')
      .deleteMany({ studentId: { $in: ['skyward:visibility-maya', 'visibility-leo'] } });
    const students = new StudentRepository(database);
    const maya = await students.create({
      userId: owner.id,
      name: 'Maya',
      grade: 7,
      studentId: 'skyward:visibility-maya',
      sharedWith: [accepted(sam.id, SAM), accepted(kim.id, KIM)],
    });
    const leo = await students.create({
      userId: owner.id,
      name: 'Leo',
      grade: 9,
      studentId: 'visibility-leo',
      sharedWith: [accepted(kim.id, KIM)],
    });
    mayaId = maya._id?.toString() ?? '';
    leoId = leo._id?.toString() ?? '';

    const mayaLogin = await signUp(MAYA_LOGIN, 'Maya Login');
    await database
      .collection('users')
      .updateOne({ email: MAYA_LOGIN }, { $set: { role: 'student', studentId: mayaId } });
    await database.collection('students').updateOne(
      { _id: maya._id },
      {
        $set: {
          studentLogin: {
            userId: mayaLogin.id,
            showGrades: true,
            createdAt: new Date(),
          },
        },
      }
    );
    const loggedIn = await authService.login(MAYA_LOGIN, 'password123');
    if (!loggedIn.success || !loggedIn.token) {
      throw new Error('Maya student login failed');
    }
    tokens.mayaLogin = loggedIn.token;

    const dueAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
    await database.collection('slc_assignments').deleteMany({ userId: ownerId });
    await database.collection('slc_courses').deleteMany({ userId: ownerId });
    await database.collection('slc_grade_snapshots').deleteMany({ userId: ownerId });
    await database.collection('slc_course_materials').deleteMany({ userId: ownerId });
    await database.collection('slc_assignment_comments').deleteMany({ userId: ownerId });
    await database.collection('slc_assets').deleteMany({ userId: ownerId });

    await database.collection('slc_courses').insertMany([
      {
        userId: ownerId,
        externalId: 'maya-history',
        studentExternalId: 'visibility-maya',
        deletedAt: null,
        record: { name: 'Maya History' },
      },
      {
        userId: ownerId,
        externalId: 'leo-biology',
        studentExternalId: 'visibility-leo',
        deletedAt: null,
        record: { name: 'Leo Biology' },
      },
    ]);
    await database.collection('slc_assignments').insertMany([
      {
        userId: ownerId,
        studentId: mayaId,
        studentExternalId: 'visibility-maya',
        courseExternalId: 'maya-history',
        externalId: 'maya-essay',
        deletedAt: null,
        record: { title: MAYA_ASSIGNMENT, status: 'missing', dueAt },
      },
      {
        userId: ownerId,
        studentId: leoId,
        studentExternalId: 'visibility-leo',
        courseExternalId: 'leo-biology',
        externalId: 'leo-lab',
        deletedAt: null,
        record: { title: LEO_ASSIGNMENT, status: 'missing', dueAt },
      },
    ]);
    await database.collection('slc_grade_snapshots').insertMany([
      {
        userId: ownerId,
        studentId: mayaId,
        studentExternalId: 'visibility-maya',
        courseExternalId: 'maya-history',
        deletedAt: null,
        record: { percentGrade: 91, courseExternalId: 'maya-history', asOfDate: '2026-11-01' },
      },
      {
        userId: ownerId,
        studentId: leoId,
        studentExternalId: 'visibility-leo',
        courseExternalId: 'leo-biology',
        deletedAt: null,
        record: { percentGrade: 72, courseExternalId: 'leo-biology', asOfDate: '2026-11-01' },
      },
    ]);
    await database.collection('slc_course_materials').insertMany([
      {
        userId: ownerId,
        studentId: mayaId,
        studentExternalId: 'visibility-maya',
        courseExternalId: 'maya-history',
        externalId: 'maya-packet',
        deletedAt: null,
        record: { title: MAYA_MATERIAL, type: 'handout' },
      },
      {
        userId: ownerId,
        studentId: leoId,
        studentExternalId: 'visibility-leo',
        courseExternalId: 'leo-biology',
        externalId: 'leo-packet',
        deletedAt: null,
        record: { title: LEO_MATERIAL, type: 'handout' },
      },
    ]);
    await database.collection('slc_assignment_comments').insertMany([
      {
        userId: ownerId,
        assignmentExternalId: 'maya-essay',
        deletedAt: null,
        body: MAYA_COMMENT,
        createdAt: new Date(),
      },
      {
        userId: ownerId,
        assignmentExternalId: 'leo-lab',
        deletedAt: null,
        body: LEO_COMMENT,
        createdAt: new Date(),
      },
    ]);
    await database.collection('slc_assets').insertMany([
      {
        assetId: MAYA_ASSET,
        sourceId: 'test',
        userId: ownerId,
        originalUrl: 'https://example.test/maya.pdf',
        storageKey: MAYA_ASSET,
        fileName: 'maya.pdf',
        mimeType: 'application/pdf',
        fileSize: 12,
        contentHash: 'maya-hash',
        entityType: 'courseMaterial',
        entityExternalId: 'maya-packet',
        deletedAt: null,
        uploadedAt: new Date(),
        lastAccessedAt: new Date(),
      },
      {
        assetId: LEO_ASSET,
        sourceId: 'test',
        userId: ownerId,
        originalUrl: 'https://example.test/leo.pdf',
        storageKey: LEO_ASSET,
        fileName: 'leo.pdf',
        mimeType: 'application/pdf',
        fileSize: 11,
        contentHash: 'leo-hash',
        entityType: 'courseMaterial',
        entityExternalId: 'leo-packet',
        deletedAt: null,
        uploadedAt: new Date(),
        lastAccessedAt: new Date(),
      },
    ]);
  });

  afterAll(async () => {
    await database.dropDatabase();
    await mongoClient.close();
  });

  function asSam(path: string) {
    return request(app).get(path).set('Authorization', `Bearer ${tokens.sam}`);
  }

  function bodyText(body: unknown): string {
    return JSON.stringify(body);
  }

  it('Sam cannot open Leo, and Maya pages never mention Leo', async () => {
    const leoBoard = await asSam(`/api/students/${leoId}/action-board`);
    expect(leoBoard.status).toBe(404);

    const mayaBoard = await asSam(`/api/students/${mayaId}/action-board`);
    expect(mayaBoard.status).toBe(200);
    expect(bodyText(mayaBoard.body)).toContain(MAYA_ASSIGNMENT);
    expect(bodyText(mayaBoard.body)).not.toContain(LEO_ASSIGNMENT);
    expect(bodyText(mayaBoard.body)).not.toContain('Leo Biology');

    const workflow = await asSam(`/api/students/${mayaId}/assignment-workflow`);
    expect(workflow.status).toBe(200);
    expect(bodyText(workflow.body)).toContain(MAYA_ASSIGNMENT);
    expect(bodyText(workflow.body)).not.toContain(LEO_ASSIGNMENT);

    const activity = await asSam(`/api/students/${mayaId}/activity`);
    expect(activity.status).toBe(200);
    expect(bodyText(activity.body)).not.toContain(LEO_COMMENT);
    expect(bodyText(activity.body)).not.toContain(LEO_ASSIGNMENT);

    const materials = await asSam(`/api/students/${mayaId}/materials`);
    expect(materials.status).toBe(200);
    expect(bodyText(materials.body)).toContain(MAYA_MATERIAL);
    expect(bodyText(materials.body)).not.toContain(LEO_MATERIAL);
  });

  it("Kim on both children still sees each child's own page only", async () => {
    const leoBoard = await request(app)
      .get(`/api/students/${leoId}/action-board`)
      .set('Authorization', `Bearer ${tokens.kim}`);
    expect(leoBoard.status).toBe(200);
    expect(bodyText(leoBoard.body)).toContain(LEO_ASSIGNMENT);
    expect(bodyText(leoBoard.body)).not.toContain(MAYA_ASSIGNMENT);

    const mayaBoard = await request(app)
      .get(`/api/students/${mayaId}/action-board`)
      .set('Authorization', `Bearer ${tokens.kim}`);
    expect(mayaBoard.status).toBe(200);
    expect(bodyText(mayaBoard.body)).toContain(MAYA_ASSIGNMENT);
    expect(bodyText(mayaBoard.body)).not.toContain(LEO_ASSIGNMENT);
  });

  it("a child's login cannot open a sibling's file", async () => {
    const own = await request(app)
      .head(`/api/assets/${MAYA_ASSET}`)
      .set('Authorization', `Bearer ${tokens.mayaLogin}`);
    expect(own.status).toBe(200);

    const sibling = await request(app)
      .head(`/api/assets/${LEO_ASSET}`)
      .set('Authorization', `Bearer ${tokens.mayaLogin}`);
    expect(sibling.status).toBe(404);
  });
});
