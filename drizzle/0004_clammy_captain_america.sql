CREATE TABLE "redirects" (
	"from_path" text PRIMARY KEY NOT NULL,
	"wildcard" boolean DEFAULT false NOT NULL,
	"book_id" text,
	"to_target" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	"last_hit_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "redirects" ADD CONSTRAINT "redirects_book_id_publications_book_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."publications"("book_id") ON DELETE cascade ON UPDATE no action;