import type postgres from 'postgres';

export function convertItemIds(sql: postgres.Sql, options?: { dryRun?: boolean; now?: Date }): Promise<{
  items: number;
  folders: number;
  missingDates: number;
}>;
