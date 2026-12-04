CREATE TABLE "narration_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" text NOT NULL,
	"chapter_id" text NOT NULL,
	"generation" uuid NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"error" text,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "narration_jobs_book_id_chapter_id_unique" UNIQUE("book_id","chapter_id"),
	CONSTRAINT "narration_jobs_state" CHECK ("narration_jobs"."state" in ('queued', 'running', 'failed', 'completed')),
	CONSTRAINT "narration_jobs_progress" CHECK ("narration_jobs"."progress" between 0 and 100)
);
