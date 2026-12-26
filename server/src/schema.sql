CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name          text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id                text PRIMARY KEY,
  title             text NOT NULL,
  venue             text NOT NULL,
  teams             jsonb NOT NULL,
  overs_per_innings integer NOT NULL,
  loops             boolean NOT NULL DEFAULT false,
  running           boolean NOT NULL DEFAULT false,
  status            text NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'live', 'completed')),
  last_seq          integer NOT NULL DEFAULT 0,
  game_start_seq    integer NOT NULL DEFAULT 0,
  sim_state         jsonb,
  last_ball_at      timestamptz
);

CREATE TABLE IF NOT EXISTS balls (
  match_id          text NOT NULL REFERENCES matches(id),
  seq               integer NOT NULL,
  innings           integer NOT NULL,
  over              integer NOT NULL,
  ball              integer NOT NULL,
  batting_team      text NOT NULL,
  bowling_team      text NOT NULL,
  striker           text NOT NULL,
  non_striker       text NOT NULL,
  bowler            text NOT NULL,
  runs              integer NOT NULL,
  batter_runs       integer NOT NULL,
  extras            integer NOT NULL,
  extra_type        text CHECK (extra_type IN ('wide', 'noball', 'bye', 'legbye')),
  is_legal          boolean NOT NULL,
  is_wicket         boolean NOT NULL,
  wicket_kind       text,
  player_out        text,
  fielder           text,
  next_striker      text,
  next_non_striker  text,
  over_complete     boolean NOT NULL,
  innings_complete  boolean NOT NULL,
  target            integer,
  score_runs        integer NOT NULL,
  score_wickets     integer NOT NULL,
  score_legal_balls integer NOT NULL,
  commentary        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  CHECK (runs = batter_runs + extras)
);

CREATE TABLE IF NOT EXISTS predictions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id    text NOT NULL REFERENCES matches(id),
  user_id     uuid NOT NULL REFERENCES users(id),
  innings     integer NOT NULL,
  over        integer NOT NULL,
  bucket      text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'scored', 'void')),
  points      integer NOT NULL DEFAULT 0,
  actual_runs integer,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, innings, over, user_id)
);
CREATE INDEX IF NOT EXISTS predictions_by_user ON predictions (match_id, user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id   text NOT NULL REFERENCES matches(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  text       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_by_match ON chat_messages (match_id, created_at DESC);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   text NOT NULL REFERENCES matches(id),
  innings    integer NOT NULL,
  headline   text NOT NULL,
  highlights jsonb NOT NULL,
  source     text NOT NULL,
  PRIMARY KEY (match_id, innings)
);
