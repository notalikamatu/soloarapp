DROP INDEX IF EXISTS uq_auction_batches_auction_reference_code;

ALTER TABLE auction_batches
    DROP COLUMN IF EXISTS reference_code;
