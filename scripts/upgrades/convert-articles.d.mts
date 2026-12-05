import type postgres from 'postgres';

export interface ArticleConversionSummary {
  articles: number;
  folders: number;
  contentLinks: number;
  publishedLinks: number;
  contentLinkPaths: string[];
  publishedLinkIds: string[];
}

export function convertArticles(sql: postgres.Sql, options?: { dryRun?: boolean }): Promise<ArticleConversionSummary>;
