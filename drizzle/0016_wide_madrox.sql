CREATE TABLE "narration_cleanups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recording_id" uuid NOT NULL,
	"generation" uuid NOT NULL,
	"pending_id" uuid,
	"bytes" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "narration_cleanups_recording_id_unique" UNIQUE("recording_id"),
	CONSTRAINT "narration_cleanups_has_bytes" CHECK (octet_length("narration_cleanups"."bytes") between 1 and 52428800)
);
--> statement-breakpoint
ALTER TABLE "narration_cleanups" ADD CONSTRAINT "narration_cleanups_recording_id_narration_recordings_id_fk" FOREIGN KEY ("recording_id") REFERENCES "public"."narration_recordings"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE FUNCTION invalidate_narration_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM narration_cleanups WHERE recording_id = OLD.id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER narration_cleanup_source_changed
BEFORE UPDATE OF id, generation, state, bytes ON narration_recordings
FOR EACH ROW EXECUTE FUNCTION invalidate_narration_cleanup();