-- Who a note from another app mentions, by exact email address. Only for you: no model reads it.
CREATE TABLE note_people (
  note_id   INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, person_id)
) WITHOUT ROWID;
CREATE INDEX note_people_person ON note_people(person_id);

-- Every import looks for each note by its id in the other app. Without this it reads all of them each time.
CREATE INDEX notes_imported ON notes(scope, props ->> '$.imported_id');

-- "May a model see this?", as in 012 and 015. Never, whatever is switched on: the notes themselves are kept away too.
CREATE VIEW ai_note_people AS SELECT * FROM note_people WHERE false;
