import {
  INGEST_MISSING_BINDING_CODE,
  householdSourceKind,
  sourceDisplayName,
  uniqueSourceDisplayNames,
  type IHouseholdSourcesResponse,
  type IPortalAccountUpsertRequest,
  type IPortalBindingUpsertRequest,
  type ISlcBinding,
  type ISlcPortalAccount,
} from './household';

describe('household wire types', () => {
  it('defines MISSING_BINDING ingest code', () => {
    expect(INGEST_MISSING_BINDING_CODE).toBe('MISSING_BINDING');
  });

  it('accepts portal account upsert shape', () => {
    const req: IPortalAccountUpsertRequest = {
      provider: 'canvas',
      adapterId: 'canvas',
      portalBaseUrl: 'https://school.instructure.com',
      institutionExternalId: 'school.instructure.com',
      displayName: 'Canvas (school.instructure.com)',
    };
    expect(req.provider).toBe('canvas');
  });

  it('accepts binding upsert shape', () => {
    const req: IPortalBindingUpsertRequest = {
      studentId: '507f1f77bcf86cd799439011',
      sourceId: 'local-canvas-x-stu1',
      studentExternalId: 'stu-emma',
    };
    const account: ISlcPortalAccount = {
      portalAccountId: 'pa-1',
      provider: 'canvas',
      adapterId: 'canvas',
      portalBaseUrl: 'https://x.com',
      institutionExternalId: 'x.com',
      displayName: 'Canvas',
    };
    const binding: ISlcBinding = { ...req, portalAccountId: account.portalAccountId };
    expect(binding.studentExternalId).toBe('stu-emma');
  });

  it('labels providers and kinds for the household sources page', () => {
    expect(sourceDisplayName('aeries')).toBe('Aeries');
    expect(sourceDisplayName('parent_square')).toBe('ParentSquare');
    expect(householdSourceKind('aeries')).toBe('gradebook');
    expect(householdSourceKind('parent-square')).toBe('school_messages');
    expect(householdSourceKind('canvas', ['messages'])).toBe('school_messages');
    expect(uniqueSourceDisplayNames(['aeries', 'Aeries', 'canvas', ''])).toEqual([
      'Aeries',
      'Canvas',
    ]);
    const body: IHouseholdSourcesResponse = { children: [], logins: [] };
    expect(body.children).toEqual([]);
  });
});
