-- +goose Up
ALTER TABLE clips ADD COLUMN IF NOT EXISTS crop_track JSONB;

-- +goose Down
ALTER TABLE clips DROP COLUMN IF EXISTS crop_track;
