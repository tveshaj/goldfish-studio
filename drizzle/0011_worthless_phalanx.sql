ALTER TABLE "backups" DROP CONSTRAINT "backups_pkey";--> statement-breakpoint
ALTER TABLE "backups" ADD COLUMN "id" serial PRIMARY KEY NOT NULL;