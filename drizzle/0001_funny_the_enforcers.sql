CREATE TABLE "publications" (
	"book_id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text DEFAULT '' NOT NULL,
	"author" text DEFAULT '' NOT NULL,
	"blurb" text DEFAULT '' NOT NULL,
	"cover" "bytea",
	"cover_type" text,
	"cover_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publications_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "published_chapters" (
	"book_id" text NOT NULL,
	"chapter_id" text NOT NULL,
	"slug" text NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"title" text NOT NULL,
	"html" text NOT NULL,
	"words" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"first_published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "published_chapters_book_id_chapter_id_pk" PRIMARY KEY("book_id","chapter_id"),
	CONSTRAINT "published_chapters_book_id_slug_unique" UNIQUE("book_id","slug")
);
--> statement-breakpoint
ALTER TABLE "published_chapters" ADD CONSTRAINT "published_chapters_book_id_publications_book_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."publications"("book_id") ON DELETE cascade ON UPDATE no action;