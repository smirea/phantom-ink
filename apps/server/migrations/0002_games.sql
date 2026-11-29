CREATE TABLE games (
	id text PRIMARY KEY,
	room_code text NOT NULL,
	ended_at text NOT NULL,
	entry text NOT NULL
);
CREATE INDEX games_ended_at_idx ON games(ended_at);
