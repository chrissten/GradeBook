-- A second dropbox class. A row is all it takes for a class to appear in the list.
INSERT INTO "DropboxClass" ("id", "name", "instructorName", "instructorEmail")
VALUES ('00000000-0000-4000-8000-000000000002', 'Algebra II', 'Mr Stehno', 'cstehno@diaclassical.org')
ON CONFLICT ("name") DO NOTHING;
