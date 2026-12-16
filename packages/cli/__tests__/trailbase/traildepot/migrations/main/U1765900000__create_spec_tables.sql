-- Tables for the reader specs: one column of every kind TrailBase types differently, and a UUID key.
CREATE TABLE kitchen (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT,
  score REAL NOT NULL DEFAULT 0,
  count INTEGER,
  flag INTEGER NOT NULL DEFAULT 0,
  data BLOB,
  meta TEXT CHECK(json_valid(meta)),
  doc TEXT CHECK(jsonschema('std.FileUpload', doc)),
  anything ANY
) STRICT;

CREATE TABLE notes (
  id BLOB PRIMARY KEY NOT NULL CHECK(is_uuid(id)) DEFAULT (uuid_v7()),
  body TEXT NOT NULL
) STRICT;
