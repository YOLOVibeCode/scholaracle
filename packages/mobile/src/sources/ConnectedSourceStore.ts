/**
 * ConnectedSourceStore — persists connected portal sources (no passwords).
 * Credentials stay in SecureStore under credentialKey.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const STORE_KEY = 'slc_connected_sources';

export interface IConnectedSource {
  readonly provider: 'canvas' | 'skyward' | 'aeries' | 'parent-square';
  readonly adapterId: string;
  readonly baseUrl: string;
  readonly sourceId: string;
  readonly credentialKey: string;
  readonly studentExternalId: string;
  readonly institutionExternalId: string;
  readonly studentId?: string;
  readonly portalAccountId?: string;
  readonly adapterVersion: string;
}

export interface IConnectedStudentRef {
  readonly id: string;
  readonly studentId?: string;
}

export interface IConnectedSourceStore {
  list(): Promise<readonly IConnectedSource[]>;
  getForStudent(studentExternalId: string): Promise<IConnectedSource | null>;
  getForStudentRecord(student: IConnectedStudentRef): Promise<IConnectedSource | null>;
  listForStudentRecord(student: IConnectedStudentRef): Promise<readonly IConnectedSource[]>;
  upsert(source: IConnectedSource): Promise<void>;
  remove(sourceId: string): Promise<void>;
}

/** True when a registry row belongs to the student. */
export function sourceBelongsToStudent(
  source: IConnectedSource,
  student: IConnectedStudentRef
): boolean {
  if (source.studentId !== undefined && source.studentId !== '') {
    return source.studentId === student.id;
  }
  return (
    student.studentId !== undefined &&
    student.studentId !== '' &&
    source.studentExternalId === student.studentId
  );
}

export class ConnectedSourceStore implements IConnectedSourceStore {
  async list(): Promise<readonly IConnectedSource[]> {
    try {
      const raw = await AsyncStorage.getItem(STORE_KEY);
      if (!raw) return [];
      return JSON.parse(raw) as IConnectedSource[];
    } catch {
      return [];
    }
  }

  async getForStudent(studentExternalId: string): Promise<IConnectedSource | null> {
    const all = await this.list();
    // No fallback to another student's source: syncing the wrong portal is
    // worse than prompting the user to connect one.
    return all.find((s) => s.studentExternalId === studentExternalId) ?? null;
  }

  async listForStudentRecord(student: IConnectedStudentRef): Promise<readonly IConnectedSource[]> {
    const all = await this.list();
    return all.filter((s) => sourceBelongsToStudent(s, student));
  }

  async getForStudentRecord(student: IConnectedStudentRef): Promise<IConnectedSource | null> {
    const matches = await this.listForStudentRecord(student);
    return matches[0] ?? null;
  }

  async upsert(source: IConnectedSource): Promise<void> {
    const all = [...(await this.list())];
    const idx = all.findIndex((s) => s.sourceId === source.sourceId);
    const next =
      idx >= 0 ? [...all.slice(0, idx), source, ...all.slice(idx + 1)] : [...all, source];
    await AsyncStorage.setItem(STORE_KEY, JSON.stringify(next));
  }

  async remove(sourceId: string): Promise<void> {
    const next = (await this.list()).filter((s) => s.sourceId !== sourceId);
    await AsyncStorage.setItem(STORE_KEY, JSON.stringify(next));
  }
}

export const connectedSourceStore = new ConnectedSourceStore();

export const ADAPTER_IDS: Record<string, string> = {
  canvas: 'canvas',
  skyward: 'skyward',
  aeries: 'aeries',
  'parent-square': 'parent-square',
};

export function sourceIdForStudent(
  provider: string,
  institutionExternalId: string,
  studentMongoId: string
): string {
  return `local-${provider}-${institutionExternalId}-${studentMongoId}`;
}

/**
 * SecureStore keys may contain only letters, digits, ".", "-" and "_". Portal URLs
 * with a path or port (Aeries "/student/", Skyward "/scripts/...") made the key
 * invalid, so "Save & Connect" failed. Other characters become "_"; keys that were
 * already valid are unchanged, so saved credentials keep their key.
 */
export function buildCredentialKey(provider: string, baseUrl: string): string {
  const domain = baseUrl.replace(/https?:\/\//, '').replace(/\/$/, '');
  return `slc_creds_${provider}_${domain}`.replace(/[^A-Za-z0-9._-]/g, '_');
}
