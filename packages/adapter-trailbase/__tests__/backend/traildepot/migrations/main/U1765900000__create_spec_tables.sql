-- Tables for the specs against a real TrailBase. Every spec writes its own `team`, so specs never see each other's rows.
CREATE TABLE todos (
  id INTEGER PRIMARY KEY,
  team TEXT NOT NULL,
  title TEXT NOT NULL,
  priority INTEGER,
  done INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE notes (
  id BLOB PRIMARY KEY NOT NULL CHECK(is_uuid(id)) DEFAULT (uuid_v7()),
  team TEXT NOT NULL,
  body TEXT NOT NULL
) STRICT;
