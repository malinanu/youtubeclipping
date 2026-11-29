-- +goose Up
ALTER TABLE publications ADD COLUMN IF NOT EXISTS draft BOOLEAN NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE publications DROP COLUMN IF EXISTS draft;
