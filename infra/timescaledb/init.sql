CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS positions (
    ts          TIMESTAMPTZ      NOT NULL,
    tenant_id   TEXT             NOT NULL,
    vehicle_id  TEXT             NOT NULL,
    lat         DOUBLE PRECISION NOT NULL,
    lng         DOUBLE PRECISION NOT NULL,
    speed_kmh   DOUBLE PRECISION NOT NULL DEFAULT 0,
    heading     DOUBLE PRECISION NOT NULL DEFAULT 0,
    ignition    BOOLEAN          NOT NULL DEFAULT TRUE,
    attrs       JSONB            NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (tenant_id, vehicle_id, ts)
);

SELECT create_hypertable('positions', 'ts', if_not_exists => TRUE);

CREATE INDEX IF NOT EXISTS idx_positions_vehicle_history
    ON positions (tenant_id, vehicle_id, ts DESC);
