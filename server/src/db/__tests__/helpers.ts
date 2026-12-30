import { open } from 'lowdb';
import { type Database, defaultData } from '../database';
import type { DatabaseSchema } from '../types';

export function createTestDb(initialData?: Partial<DatabaseSchema>): Database {
  return open<DatabaseSchema>(':memory:', { ...defaultData, ...initialData });
}
