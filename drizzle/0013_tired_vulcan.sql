CREATE TABLE "narration_recordings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" text NOT NULL,
	"chapter_id" text NOT NULL,
	"generation" uuid NOT NULL,
	"state" text NOT NULL,
	"source" text NOT NULL,
	"type" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "narration_recordings_book_id_chapter_id_state_unique" UNIQUE("book_id","chapter_id","state"),
	CONSTRAINT "narration_recordings_state" CHECK ("narration_recordings"."state" in ('pending', 'published')),
	CONSTRAINT "narration_recordings_source" CHECK ("narration_recordings"."source" in ('uploaded', 'ai')),
	CONSTRAINT "narration_recordings_has_bytes" CHECK (octet_length("narration_recordings"."bytes") > 0)
);
