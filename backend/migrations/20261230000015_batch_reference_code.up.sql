-- Add optional normalized reference_code to auction_batches so batch-scoped files
-- (exports, bid sheets, winner reports, and award invoices) can be named consistently
-- after the batch reference code (mirroring auctions.reference_code).

ALTER TABLE auction_batches
    ADD COLUMN IF NOT EXISTS reference_code VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS uq_auction_batches_auction_reference_code
    ON auction_batches (auction_id, LOWER(reference_code))
    WHERE reference_code IS NOT NULL;
