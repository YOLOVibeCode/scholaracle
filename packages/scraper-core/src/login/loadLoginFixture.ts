import { readFileSync } from 'fs';
import { join } from 'path';

export function loadLoginFixture(name: string): string {
  return readFileSync(join(__dirname, '..', '__fixtures__', 'login', name), 'utf8');
}
