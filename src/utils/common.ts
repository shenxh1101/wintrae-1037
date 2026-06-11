import { v4 as uuidv4 } from 'uuid';

export function generateId(): string {
  return uuidv4();
}

export function getCurrentTime(): string {
  return new Date().toISOString().replace('T', ' ').substring(0, 19);
}

export function formatDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toISOString().replace('T', ' ').substring(0, 19);
}

export function buildWhereClause(conditions: Record<string, any>): { sql: string; params: any[] } {
  const clauses: string[] = [];
  const params: any[] = [];
  
  for (const [key, value] of Object.entries(conditions)) {
    if (value !== undefined && value !== null && value !== '') {
      clauses.push(`${key} = ?`);
      params.push(value);
    }
  }
  
  return {
    sql: clauses.length > 0 ? ' WHERE ' + clauses.join(' AND ') : '',
    params
  };
}
