CREATE TABLE "editor_presence" (
	"book_id" text NOT NULL,
	"instance_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "editor_presence_book_id_instance_id_pk" PRIMARY KEY("book_id","instance_id")
);
