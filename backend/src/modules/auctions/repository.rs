use chrono::{DateTime, NaiveDate, Utc};
use sqlx::{Postgres, QueryBuilder};
use uuid::Uuid;

use crate::config::database::{DbPool, DbTransaction};
use crate::modules::auth::AuthenticatedUser;
use crate::shared::{AppResult, PaginationParams};

use super::dto::{AuctionSortBy, ListAuctionsQuery, SortDir};
use super::model::{
    AuctionAccessScope, AuctionBatchRow, AuctionCustomerAccessRow, AuctionDashboardStatsRow,
    AuctionRow, AuctionStatus, BatchStatus,
};

const AUCTION_SELECT_COLUMNS: &str = r#"
    a.id,
    a.title,
    a.reference_code,
    a.description,
    a.status,
    a.access_scope,
    a.timezone,
    a.opens_at,
    a.closes_at,
    a.published_at,
    a.closed_at,
    a.archived_at,
    (
        SELECT u.email
        FROM users u
        WHERE u.id = a.created_by
    ) AS created_by_email,
    a.created_at,
    a.updated_at,
    (
        SELECT COUNT(*)::BIGINT
        FROM auction_batches b
        WHERE b.auction_id = a.id
    ) AS batch_count,
    (
        SELECT COUNT(*)::BIGINT
        FROM auction_batches b
        WHERE b.auction_id = a.id AND b.status = 'published'
    ) AS published_batch_count,
    (
        SELECT COUNT(*)::BIGINT
        FROM auction_items i
        WHERE i.auction_id = a.id
    ) AS item_count,
    (
        SELECT COUNT(*)::BIGINT
        FROM auction_items i
        WHERE i.auction_id = a.id AND i.availability_status = 'published'
    ) AS published_item_count,
    (
        SELECT COUNT(*)::BIGINT
        FROM bids bd
        WHERE bd.auction_id = a.id
    ) AS bid_count,
    (
        SELECT COUNT(*)::BIGINT
        FROM auction_customer_access aca
        WHERE aca.auction_id = a.id
    ) AS selected_customer_count
"#;

const BATCH_SELECT_COLUMNS: &str = r#"
    b.id,
    b.auction_id,
    b.batch_name,
    b.reference_code,
    b.batch_date,
    b.status,
    b.published_at,
    (
        SELECT u.email
        FROM users u
        WHERE u.id = b.created_by
    ) AS created_by_email,
    b.created_at,
    b.updated_at,
    (
        SELECT COUNT(*)::BIGINT
        FROM auction_items i
        WHERE i.auction_batch_id = b.id
    ) AS item_count,
    (
        SELECT COUNT(*)::BIGINT
        FROM auction_items i
        WHERE i.auction_batch_id = b.id AND i.availability_status = 'published'
    ) AS published_item_count,
    (
        SELECT COUNT(*)::BIGINT
        FROM imports imp
        WHERE imp.auction_batch_id = b.id
    ) AS import_count
"#;

fn escape_like_pattern(input: &str) -> String {
    let mut escaped = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' | '%' | '_' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            other => escaped.push(other),
        }
    }
    escaped
}

fn push_auction_filters(
    qb: &mut QueryBuilder<'_, Postgres>,
    auth: &AuthenticatedUser,
    query: &ListAuctionsQuery,
) {
    if auth.is_customer() {
        qb.push(" AND a.status IN ('published', 'closed')");
        qb.push(" AND (a.access_scope = 'all_customers' OR EXISTS (SELECT 1 FROM auction_customer_access aca WHERE aca.auction_id = a.id AND aca.customer_id = ");
        qb.push_bind(auth.user_id);
        qb.push("))");

        if let Some(status) = query.status {
            if matches!(status, AuctionStatus::Published | AuctionStatus::Closed) {
                qb.push(" AND a.status = ");
                qb.push_bind(status.as_str().to_string());
            } else {
                qb.push(" AND 1 = 0");
            }
        }
    } else {
        if let Some(status) = query.status {
            qb.push(" AND a.status = ");
            qb.push_bind(status.as_str().to_string());
        }
        if let Some(scope) = query.access_scope {
            qb.push(" AND a.access_scope = ");
            qb.push_bind(scope.as_str().to_string());
        }
    }

    if let Some(raw_search) = query.search.as_deref() {
        let trimmed = raw_search.trim();
        if !trimmed.is_empty() {
            let pattern = format!("%{}%", escape_like_pattern(trimmed));
            qb.push(" AND (a.title ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(r" ESCAPE '\' OR COALESCE(a.reference_code, '') ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(r" ESCAPE '\' OR COALESCE(a.description, '') ILIKE ");
            qb.push_bind(pattern);
            qb.push(r" ESCAPE '\')");
        }
    }
}

pub async fn list_auctions(
    pool: &DbPool,
    auth: &AuthenticatedUser,
    query: &ListAuctionsQuery,
    pagination: &PaginationParams,
) -> AppResult<(Vec<AuctionRow>, u64)> {
    let mut count_qb =
        QueryBuilder::<Postgres>::new("SELECT COUNT(*)::BIGINT FROM auctions a WHERE 1 = 1");
    push_auction_filters(&mut count_qb, auth, query);
    let total: i64 = count_qb.build_query_scalar().fetch_one(pool).await?;

    let mut data_qb = QueryBuilder::<Postgres>::new("SELECT ");
    data_qb.push(AUCTION_SELECT_COLUMNS);
    data_qb.push(" FROM auctions a WHERE 1 = 1");
    push_auction_filters(&mut data_qb, auth, query);

    let sort_col = match query.sort_by.unwrap_or_default() {
        AuctionSortBy::CreatedAt => "a.created_at",
        AuctionSortBy::ClosesAt => "a.closes_at",
        AuctionSortBy::PublishedAt => "a.published_at",
        AuctionSortBy::Title => "LOWER(a.title)",
    };
    let sort_dir = match query.sort_dir.unwrap_or_default() {
        SortDir::Asc => "ASC NULLS LAST",
        SortDir::Desc => "DESC NULLS LAST",
    };

    data_qb.push(" ORDER BY ");
    data_qb.push(sort_col);
    data_qb.push(" ");
    data_qb.push(sort_dir);
    data_qb.push(", a.id DESC LIMIT ");
    data_qb.push_bind(pagination.limit());
    data_qb.push(" OFFSET ");
    data_qb.push_bind(pagination.offset());

    let rows: Vec<AuctionRow> = data_qb.build_query_as().fetch_all(pool).await?;

    Ok((rows, u64::try_from(total.max(0)).unwrap_or(0)))
}

pub async fn find_auction_by_id(pool: &DbPool, auction_id: Uuid) -> AppResult<Option<AuctionRow>> {
    let sql = format!("SELECT {AUCTION_SELECT_COLUMNS} FROM auctions a WHERE a.id = $1 LIMIT 1");
    let row = sqlx::query_as::<_, AuctionRow>(&sql)
        .bind(auction_id)
        .fetch_optional(pool)
        .await?;
    Ok(row)
}

pub async fn find_auction_by_id_for_update(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
) -> AppResult<Option<AuctionRow>> {
    let sql =
        format!("SELECT {AUCTION_SELECT_COLUMNS} FROM auctions a WHERE a.id = $1 FOR UPDATE OF a");
    let row = sqlx::query_as::<_, AuctionRow>(&sql)
        .bind(auction_id)
        .fetch_optional(&mut **tx)
        .await?;
    Ok(row)
}

pub async fn customer_has_access(
    pool: &DbPool,
    auction_id: Uuid,
    customer_id: Uuid,
) -> AppResult<bool> {
    let exists: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS (
            SELECT 1
            FROM auction_customer_access
            WHERE auction_id = $1 AND customer_id = $2
        )
        "#,
    )
    .bind(auction_id)
    .bind(customer_id)
    .fetch_one(pool)
    .await?;

    Ok(exists)
}

pub async fn reference_code_exists_in_tx(
    tx: &mut DbTransaction<'_>,
    reference_code: &str,
    exclude_auction_id: Option<Uuid>,
) -> AppResult<bool> {
    let exists: bool = match exclude_auction_id {
        Some(exclude_id) => {
            sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM auctions WHERE LOWER(reference_code) = LOWER($1) AND id <> $2)",
            )
            .bind(reference_code)
            .bind(exclude_id)
            .fetch_one(&mut **tx)
            .await?
        }
        None => {
            sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM auctions WHERE LOWER(reference_code) = LOWER($1))",
            )
            .bind(reference_code)
            .fetch_one(&mut **tx)
            .await?
        }
    };

    Ok(exists)
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_auction(
    tx: &mut DbTransaction<'_>,
    title: &str,
    reference_code: Option<&str>,
    description: Option<&str>,
    access_scope: AuctionAccessScope,
    timezone: &str,
    opens_at: Option<DateTime<Utc>>,
    closes_at: Option<DateTime<Utc>>,
    created_by: Uuid,
) -> AppResult<Uuid> {
    let id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO auctions (
            title,
            reference_code,
            description,
            status,
            access_scope,
            timezone,
            opens_at,
            closes_at,
            created_by
        )
        VALUES ($1, $2, $3, 'draft', $4, $5, $6, $7, $8)
        RETURNING id
        "#,
    )
    .bind(title)
    .bind(reference_code)
    .bind(description)
    .bind(access_scope.as_str())
    .bind(timezone)
    .bind(opens_at)
    .bind(closes_at)
    .bind(created_by)
    .fetch_one(&mut **tx)
    .await?;

    Ok(id)
}

#[allow(clippy::too_many_arguments)]
pub async fn update_auction(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    title: &str,
    reference_code: Option<&str>,
    description: Option<&str>,
    access_scope: AuctionAccessScope,
    timezone: &str,
    opens_at: Option<DateTime<Utc>>,
    closes_at: Option<DateTime<Utc>>,
) -> AppResult<()> {
    sqlx::query(
        r#"
        UPDATE auctions
        SET
            title = $2,
            reference_code = $3,
            description = $4,
            access_scope = $5,
            timezone = $6,
            opens_at = $7,
            closes_at = $8
        WHERE id = $1
        "#,
    )
    .bind(auction_id)
    .bind(title)
    .bind(reference_code)
    .bind(description)
    .bind(access_scope.as_str())
    .bind(timezone)
    .bind(opens_at)
    .bind(closes_at)
    .execute(&mut **tx)
    .await?;

    Ok(())
}

pub async fn delete_auction(tx: &mut DbTransaction<'_>, auction_id: Uuid) -> AppResult<u64> {
    let result = sqlx::query("DELETE FROM auctions WHERE id = $1")
        .bind(auction_id)
        .execute(&mut **tx)
        .await?;
    Ok(result.rows_affected())
}

pub async fn count_imports_for_auction_in_tx(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
) -> AppResult<i64> {
    let count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM imports i
        INNER JOIN auction_batches b ON b.id = i.auction_batch_id
        WHERE b.auction_id = $1
        "#,
    )
    .bind(auction_id)
    .fetch_one(&mut **tx)
    .await?;

    Ok(count)
}

pub async fn mark_auction_published(tx: &mut DbTransaction<'_>, auction_id: Uuid) -> AppResult<()> {
    sqlx::query(
        r#"
        UPDATE auctions
        SET
            status = 'published',
            published_at = COALESCE(published_at, NOW())
        WHERE id = $1
        "#,
    )
    .bind(auction_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn mark_auction_closed(tx: &mut DbTransaction<'_>, auction_id: Uuid) -> AppResult<()> {
    sqlx::query(
        r#"
        UPDATE auctions
        SET
            status = 'closed',
            closed_at = COALESCE(closed_at, NOW())
        WHERE id = $1
        "#,
    )
    .bind(auction_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn mark_auction_archived(tx: &mut DbTransaction<'_>, auction_id: Uuid) -> AppResult<()> {
    sqlx::query(
        r#"
        UPDATE auctions
        SET
            status = 'archived',
            archived_at = COALESCE(archived_at, NOW())
        WHERE id = $1
        "#,
    )
    .bind(auction_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn list_batches_for_auction(
    pool: &DbPool,
    auction_id: Uuid,
    customer_only_visible: bool,
) -> AppResult<Vec<AuctionBatchRow>> {
    let sql = if customer_only_visible {
        format!(
            "SELECT {BATCH_SELECT_COLUMNS} FROM auction_batches b WHERE b.auction_id = $1 AND b.status IN ('published', 'closed') ORDER BY (b.status = 'published') DESC, b.created_at DESC, b.id DESC"
        )
    } else {
        format!(
            "SELECT {BATCH_SELECT_COLUMNS} FROM auction_batches b WHERE b.auction_id = $1 ORDER BY b.created_at DESC, b.id DESC"
        )
    };

    let rows = sqlx::query_as::<_, AuctionBatchRow>(&sql)
        .bind(auction_id)
        .fetch_all(pool)
        .await?;
    Ok(rows)
}

/// Find the most recently created batch for an auction inside an active transaction.
pub async fn find_newest_batch_id_in_tx(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
) -> AppResult<Option<Uuid>> {
    let id: Option<Uuid> = sqlx::query_scalar(
        r#"
        SELECT id
        FROM auction_batches
        WHERE auction_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT 1
        "#,
    )
    .bind(auction_id)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(id)
}

pub async fn find_batch_by_id_in_tx(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    batch_id: Uuid,
) -> AppResult<Option<AuctionBatchRow>> {
    let sql = format!(
        "SELECT {BATCH_SELECT_COLUMNS} FROM auction_batches b WHERE b.auction_id = $1 AND b.id = $2 FOR UPDATE OF b"
    );
    let row = sqlx::query_as::<_, AuctionBatchRow>(&sql)
        .bind(auction_id)
        .bind(batch_id)
        .fetch_optional(&mut **tx)
        .await?;
    Ok(row)
}

/// Check whether `reference_code` is already used by another batch in the same auction.
pub async fn batch_reference_code_exists_in_tx(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    reference_code: &str,
    exclude_batch_id: Option<Uuid>,
) -> AppResult<bool> {
    let exists: bool = match exclude_batch_id {
        Some(exclude_id) => {
            sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM auction_batches WHERE auction_id = $1 AND LOWER(reference_code) = LOWER($2) AND id <> $3)",
            )
            .bind(auction_id)
            .bind(reference_code)
            .bind(exclude_id)
            .fetch_one(&mut **tx)
            .await?
        }
        None => {
            sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM auction_batches WHERE auction_id = $1 AND LOWER(reference_code) = LOWER($2))",
            )
            .bind(auction_id)
            .bind(reference_code)
            .fetch_one(&mut **tx)
            .await?
        }
    };
    Ok(exists)
}

/// Fetch a batch's configured `reference_code`, if any.
pub async fn find_batch_reference_code(
    pool: &DbPool,
    batch_id: Uuid,
) -> AppResult<Option<String>> {
    let code: Option<Option<String>> = sqlx::query_scalar(
        "SELECT reference_code FROM auction_batches WHERE id = $1",
    )
    .bind(batch_id)
    .fetch_optional(pool)
    .await?;
    Ok(code.flatten())
}

pub async fn insert_batch(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    batch_name: &str,
    reference_code: Option<&str>,
    batch_date: Option<NaiveDate>,
    created_by: Uuid,
) -> AppResult<Uuid> {
    let id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO auction_batches (
            auction_id,
            batch_name,
            reference_code,
            batch_date,
            status,
            created_by
        )
        VALUES ($1, $2, $3, $4, 'draft', $5)
        RETURNING id
        "#,
    )
    .bind(auction_id)
    .bind(batch_name)
    .bind(reference_code)
    .bind(batch_date)
    .bind(created_by)
    .fetch_one(&mut **tx)
    .await?;

    Ok(id)
}

pub async fn update_batch(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    batch_id: Uuid,
    batch_name: &str,
    reference_code: Option<&str>,
    batch_date: Option<NaiveDate>,
    status: BatchStatus,
) -> AppResult<()> {
    sqlx::query(
        r#"
        UPDATE auction_batches
        SET
            batch_name = $3,
            reference_code = $4,
            batch_date = $5,
            status = $6
        WHERE auction_id = $1 AND id = $2
        "#,
    )
    .bind(auction_id)
    .bind(batch_id)
    .bind(batch_name)
    .bind(reference_code)
    .bind(batch_date)
    .bind(status.as_str())
    .execute(&mut **tx)
    .await?;

    Ok(())
}

pub async fn delete_batch(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    batch_id: Uuid,
) -> AppResult<u64> {
    let result = sqlx::query("DELETE FROM auction_batches WHERE auction_id = $1 AND id = $2")
        .bind(auction_id)
        .bind(batch_id)
        .execute(&mut **tx)
        .await?;
    Ok(result.rows_affected())
}

/// Publish all open (`draft` / `ready_for_review`) batches (or specific `batch_ids`) and their `draft` items.
/// Returns `(published_batches_as_(id, batch_name), published_items_count)`.
pub async fn publish_batches_and_items(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    specific_batch_ids: Option<&[Uuid]>,
) -> AppResult<(Vec<(Uuid, String)>, u64)> {
    let published_batches: Vec<(Uuid, String)> = match specific_batch_ids {
        Some(ids) => {
            if ids.is_empty() {
                return Ok((Vec::new(), 0));
            }
            sqlx::query_as(
                r#"
                UPDATE auction_batches
                SET
                    status = 'published',
                    published_at = COALESCE(published_at, NOW())
                WHERE auction_id = $1
                  AND id = ANY($2)
                  AND status IN ('draft', 'ready_for_review')
                RETURNING id, batch_name
                "#,
            )
            .bind(auction_id)
            .bind(ids)
            .fetch_all(&mut **tx)
            .await?
        }
        None => {
            sqlx::query_as(
                r#"
                UPDATE auction_batches
                SET
                    status = 'published',
                    published_at = COALESCE(published_at, NOW())
                WHERE auction_id = $1
                  AND status IN ('draft', 'ready_for_review')
                RETURNING id, batch_name
                "#,
            )
            .bind(auction_id)
            .fetch_all(&mut **tx)
            .await?
        }
    };

    if published_batches.is_empty() {
        return Ok((Vec::new(), 0));
    }

    let published_batch_ids: Vec<Uuid> = published_batches.iter().map(|(id, _)| *id).collect();

    let items_result = sqlx::query(
        r#"
        UPDATE auction_items
        SET availability_status = 'published'
        WHERE auction_id = $1
          AND auction_batch_id = ANY($2)
          AND availability_status = 'draft'
        "#,
    )
    .bind(auction_id)
    .bind(&published_batch_ids)
    .execute(&mut **tx)
    .await?;

    Ok((published_batches, items_result.rows_affected()))
}

/// Automatically close every previous open (`draft`, `ready_for_review`, `published`) batch in
/// `auction_id` whenever a newer batch is created, closing their items and locking active bids.
/// Returns `(closed_batches_as_(id, batch_name, previous_status), closed_items, locked_bids)`.
pub async fn close_previous_open_batches_in_tx(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    newest_batch_id: Uuid,
) -> AppResult<(Vec<(Uuid, String, String)>, u64, u64)> {
    let target_batches: Vec<(Uuid, String, String)> = sqlx::query_as(
        r#"
        SELECT id, batch_name, status
        FROM auction_batches
        WHERE auction_id = $1
          AND id <> $2
          AND status IN ('draft', 'ready_for_review', 'published')
        FOR UPDATE
        "#,
    )
    .bind(auction_id)
    .bind(newest_batch_id)
    .fetch_all(&mut **tx)
    .await?;

    if target_batches.is_empty() {
        return Ok((target_batches, 0, 0));
    }

    let closed_ids: Vec<Uuid> = target_batches.iter().map(|(id, _, _)| *id).collect();

    sqlx::query(
        r#"
        UPDATE auction_batches
        SET status = 'closed'
        WHERE auction_id = $1
          AND id = ANY($2)
        "#,
    )
    .bind(auction_id)
    .bind(&closed_ids)
    .execute(&mut **tx)
    .await?;

    let items_result = sqlx::query(
        r#"
        UPDATE auction_items
        SET availability_status = 'closed'
        WHERE auction_id = $1
          AND auction_batch_id = ANY($2)
          AND availability_status IN ('draft', 'published')
        "#,
    )
    .bind(auction_id)
    .bind(&closed_ids)
    .execute(&mut **tx)
    .await?;

    let bids_result = sqlx::query(
        r#"
        UPDATE bid_items bi
        SET status = 'locked'
        FROM auction_items ai
        WHERE ai.id = bi.auction_item_id
          AND bi.auction_id = $1
          AND ai.auction_batch_id = ANY($2)
          AND bi.status IN ('submitted', 'revised')
        "#,
    )
    .bind(auction_id)
    .bind(&closed_ids)
    .execute(&mut **tx)
    .await?;

    Ok((
        target_batches,
        items_result.rows_affected(),
        bids_result.rows_affected(),
    ))
}

/// Close any other currently `published` batch in `auction_id` before opening/reopening `target_batch_id`
/// so at most one batch accepts customer bids at any time.
pub async fn close_other_published_batches_in_tx(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    target_batch_id: Uuid,
) -> AppResult<(Vec<(Uuid, String)>, u64, u64)> {
    let other_published: Vec<(Uuid, String)> = sqlx::query_as(
        r#"
        SELECT id, batch_name
        FROM auction_batches
        WHERE auction_id = $1
          AND id <> $2
          AND status = 'published'
        FOR UPDATE
        "#,
    )
    .bind(auction_id)
    .bind(target_batch_id)
    .fetch_all(&mut **tx)
    .await?;

    if other_published.is_empty() {
        return Ok((other_published, 0, 0));
    }

    let closed_ids: Vec<Uuid> = other_published.iter().map(|(id, _)| *id).collect();

    sqlx::query(
        r#"
        UPDATE auction_batches
        SET status = 'closed'
        WHERE auction_id = $1
          AND id = ANY($2)
        "#,
    )
    .bind(auction_id)
    .bind(&closed_ids)
    .execute(&mut **tx)
    .await?;

    let items_result = sqlx::query(
        r#"
        UPDATE auction_items
        SET availability_status = 'closed'
        WHERE auction_id = $1
          AND auction_batch_id = ANY($2)
          AND availability_status = 'published'
        "#,
    )
    .bind(auction_id)
    .bind(&closed_ids)
    .execute(&mut **tx)
    .await?;

    let bids_result = sqlx::query(
        r#"
        UPDATE bid_items bi
        SET status = 'locked'
        FROM auction_items ai
        WHERE ai.id = bi.auction_item_id
          AND bi.auction_id = $1
          AND ai.auction_batch_id = ANY($2)
          AND bi.status IN ('submitted', 'revised')
        "#,
    )
    .bind(auction_id)
    .bind(&closed_ids)
    .execute(&mut **tx)
    .await?;

    Ok((
        other_published,
        items_result.rows_affected(),
        bids_result.rows_affected(),
    ))
}

/// Reopen a `closed` batch inside a published auction: restores `closed`/`draft` items to
/// `published` and unlocks previously `locked` bids so customers can bid and revise again.
pub async fn reopen_single_batch_and_items(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    batch_id: Uuid,
) -> AppResult<(u64, u64)> {
    sqlx::query(
        r#"
        UPDATE auction_batches
        SET
            status = 'published',
            published_at = NOW()
        WHERE auction_id = $1 AND id = $2
        "#,
    )
    .bind(auction_id)
    .bind(batch_id)
    .execute(&mut **tx)
    .await?;

    let items_result = sqlx::query(
        r#"
        UPDATE auction_items
        SET availability_status = 'published'
        WHERE auction_id = $1
          AND auction_batch_id = $2
          AND availability_status IN ('closed', 'draft')
        "#,
    )
    .bind(auction_id)
    .bind(batch_id)
    .execute(&mut **tx)
    .await?;

    let bids_result = sqlx::query(
        r#"
        UPDATE bid_items bi
        SET status = CASE
            WHEN EXISTS (
                SELECT 1
                FROM bid_revisions br
                WHERE br.bid_item_id = bi.id
            ) THEN 'revised'
            ELSE 'submitted'
        END
        FROM auction_items ai
        WHERE ai.id = bi.auction_item_id
          AND bi.auction_id = $1
          AND ai.auction_batch_id = $2
          AND bi.status = 'locked'
        "#,
    )
    .bind(auction_id)
    .bind(batch_id)
    .execute(&mut **tx)
    .await?;

    Ok((items_result.rows_affected(), bids_result.rows_affected()))
}

/// Close a single batch, mark its published items `closed`, and lock active bids on those items.
pub async fn close_single_batch_and_items(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    batch_id: Uuid,
) -> AppResult<(u64, u64)> {
    sqlx::query(
        r#"
        UPDATE auction_batches
        SET status = 'closed'
        WHERE auction_id = $1 AND id = $2
        "#,
    )
    .bind(auction_id)
    .bind(batch_id)
    .execute(&mut **tx)
    .await?;

    let items_result = sqlx::query(
        r#"
        UPDATE auction_items
        SET availability_status = 'closed'
        WHERE auction_id = $1
          AND auction_batch_id = $2
          AND availability_status IN ('draft', 'published')
        "#,
    )
    .bind(auction_id)
    .bind(batch_id)
    .execute(&mut **tx)
    .await?;

    let bids_result = sqlx::query(
        r#"
        UPDATE bid_items bi
        SET status = 'locked'
        FROM auction_items ai
        WHERE ai.id = bi.auction_item_id
          AND bi.auction_id = $1
          AND ai.auction_batch_id = $2
          AND bi.status IN ('submitted', 'revised')
        "#,
    )
    .bind(auction_id)
    .bind(batch_id)
    .execute(&mut **tx)
    .await?;

    Ok((items_result.rows_affected(), bids_result.rows_affected()))
}

/// Close all non-closed/non-archived batches and published items belonging to `auction_id`.
/// Returns `(total_closed_batches, closed_items, previously_published_batches)`.
pub async fn close_all_batches_and_items(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
) -> AppResult<(u64, u64, Vec<(Uuid, String)>)> {
    let previously_published: Vec<(Uuid, String)> = sqlx::query_as(
        r#"
        SELECT id, batch_name
        FROM auction_batches
        WHERE auction_id = $1
          AND status = 'published'
        FOR UPDATE
        "#,
    )
    .bind(auction_id)
    .fetch_all(&mut **tx)
    .await?;

    let batches_result = sqlx::query(
        r#"
        UPDATE auction_batches
        SET status = 'closed'
        WHERE auction_id = $1
          AND status IN ('draft', 'ready_for_review', 'published')
        "#,
    )
    .bind(auction_id)
    .execute(&mut **tx)
    .await?;

    let items_result = sqlx::query(
        r#"
        UPDATE auction_items
        SET availability_status = 'closed'
        WHERE auction_id = $1
          AND availability_status = 'published'
        "#,
    )
    .bind(auction_id)
    .execute(&mut **tx)
    .await?;

    Ok((
        batches_result.rows_affected(),
        items_result.rows_affected(),
        previously_published,
    ))
}

/// Lock all submitted or revised `bid_items` when an auction closes.
pub async fn lock_auction_bid_items(tx: &mut DbTransaction<'_>, auction_id: Uuid) -> AppResult<u64> {
    let result = sqlx::query(
        r#"
        UPDATE bid_items
        SET status = 'locked'
        WHERE auction_id = $1
          AND status IN ('submitted', 'revised')
        "#,
    )
    .bind(auction_id)
    .execute(&mut **tx)
    .await?;

    Ok(result.rows_affected())
}

/// Cascade non-archived batches to `archived` when archiving an auction.
pub async fn archive_all_batches(tx: &mut DbTransaction<'_>, auction_id: Uuid) -> AppResult<u64> {
    let result = sqlx::query(
        r#"
        UPDATE auction_batches
        SET status = 'archived'
        WHERE auction_id = $1
          AND status <> 'archived'
        "#,
    )
    .bind(auction_id)
    .execute(&mut **tx)
    .await?;

    Ok(result.rows_affected())
}

pub async fn list_auction_customer_access(
    pool: &DbPool,
    auction_id: Uuid,
) -> AppResult<Vec<AuctionCustomerAccessRow>> {
    let rows = sqlx::query_as::<_, AuctionCustomerAccessRow>(
        r#"
        SELECT
            u.id AS customer_id,
            u.username,
            u.email,
            u.full_name,
            u.company_name,
            u.status,
            actor.email AS granted_by_email,
            aca.created_at AS granted_at
        FROM auction_customer_access aca
        INNER JOIN users u ON u.id = aca.customer_id
        LEFT JOIN users actor ON actor.id = aca.granted_by
        WHERE aca.auction_id = $1
        ORDER BY LOWER(u.full_name) ASC, aca.created_at DESC
        "#,
    )
    .bind(auction_id)
    .fetch_all(pool)
    .await?;

    Ok(rows)
}

pub async fn count_valid_customer_ids_in_tx(
    tx: &mut DbTransaction<'_>,
    customer_ids: &[Uuid],
) -> AppResult<i64> {
    if customer_ids.is_empty() {
        return Ok(0);
    }

    let count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM users u
        INNER JOIN roles r ON r.id = u.role_id
        WHERE u.id = ANY($1)
          AND r.name = 'customer'
        "#,
    )
    .bind(customer_ids)
    .fetch_one(&mut **tx)
    .await?;

    Ok(count)
}

pub async fn replace_auction_customer_access(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    customer_ids: &[Uuid],
    granted_by: Uuid,
) -> AppResult<()> {
    sqlx::query("DELETE FROM auction_customer_access WHERE auction_id = $1")
        .bind(auction_id)
        .execute(&mut **tx)
        .await?;

    for customer_id in customer_ids {
        sqlx::query(
            r#"
            INSERT INTO auction_customer_access (auction_id, customer_id, granted_by)
            VALUES ($1, $2, $3)
            ON CONFLICT (auction_id, customer_id) DO NOTHING
            "#,
        )
        .bind(auction_id)
        .bind(customer_id)
        .bind(granted_by)
        .execute(&mut **tx)
        .await?;
    }

    Ok(())
}

pub async fn update_auction_access_scope(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    access_scope: AuctionAccessScope,
) -> AppResult<()> {
    sqlx::query("UPDATE auctions SET access_scope = $2 WHERE id = $1")
        .bind(auction_id)
        .bind(access_scope.as_str())
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub async fn fetch_dashboard_stats(pool: &DbPool) -> AppResult<AuctionDashboardStatsRow> {
    let row = sqlx::query_as::<_, AuctionDashboardStatsRow>(
        r#"
        SELECT
            (SELECT COUNT(*)::BIGINT FROM auctions) AS total_auctions,
            (SELECT COUNT(*)::BIGINT FROM auctions WHERE status = 'draft') AS draft_auctions,
            (SELECT COUNT(*)::BIGINT FROM auctions WHERE status = 'published') AS published_auctions,
            (SELECT COUNT(*)::BIGINT FROM auctions WHERE status = 'closed') AS closed_auctions,
            (SELECT COUNT(*)::BIGINT FROM auctions WHERE status = 'archived') AS archived_auctions,
            (
                SELECT COUNT(*)::BIGINT
                FROM auctions
                WHERE status = 'published'
                  AND closes_at IS NOT NULL
                  AND closes_at > NOW()
                  AND closes_at <= NOW() + INTERVAL '48 hours'
            ) AS closing_within_48h,
            (SELECT COUNT(*)::BIGINT FROM auction_batches) AS total_batches,
            (SELECT COUNT(*)::BIGINT FROM auction_batches WHERE status IN ('draft', 'ready_for_review')) AS draft_batches,
            (SELECT COUNT(*)::BIGINT FROM auction_batches WHERE status = 'published') AS published_batches,
            (SELECT COUNT(*)::BIGINT FROM auction_items) AS total_items,
            (SELECT COUNT(*)::BIGINT FROM auction_items WHERE availability_status = 'published') AS published_items,
            (SELECT COUNT(*)::BIGINT FROM bids) AS total_bids,
            (
                SELECT COUNT(*)::BIGINT
                FROM users u
                INNER JOIN roles r ON r.id = u.role_id
                WHERE r.name = 'customer' AND u.status = 'active'
            ) AS active_customers,
            (
                SELECT COUNT(*)::BIGINT
                FROM users u
                INNER JOIN roles r ON r.id = u.role_id
                WHERE r.name = 'customer' AND u.status = 'pending'
            ) AS pending_customers,
            (
                SELECT COUNT(*)::BIGINT
                FROM imports
                WHERE status IN ('UPLOADED', 'VALIDATING', 'PROCESSING', 'READY_FOR_REVIEW')
            ) AS pending_imports,
            (
                SELECT COUNT(*)::BIGINT
                FROM imports
                WHERE status = 'FAILED'
            ) AS failed_imports
        "#,
    )
    .fetch_one(pool)
    .await?;

    Ok(row)
}

pub async fn list_closing_soon_auctions(pool: &DbPool, limit: i64) -> AppResult<Vec<AuctionRow>> {
    let sql = format!(
        r#"
        SELECT {AUCTION_SELECT_COLUMNS}
        FROM auctions a
        WHERE a.status = 'published'
        ORDER BY
            CASE WHEN a.closes_at IS NULL THEN 1 ELSE 0 END ASC,
            a.closes_at ASC NULLS LAST,
            a.published_at DESC NULLS LAST
        LIMIT $1
        "#
    );
    let rows = sqlx::query_as::<_, AuctionRow>(&sql)
        .bind(limit.clamp(1, 20))
        .fetch_all(pool)
        .await?;
    Ok(rows)
}

pub async fn list_draft_queue_auctions(pool: &DbPool, limit: i64) -> AppResult<Vec<AuctionRow>> {
    let sql = format!(
        r#"
        SELECT {AUCTION_SELECT_COLUMNS}
        FROM auctions a
        WHERE a.status = 'draft'
        ORDER BY a.updated_at DESC
        LIMIT $1
        "#
    );
    let rows = sqlx::query_as::<_, AuctionRow>(&sql)
        .bind(limit.clamp(1, 20))
        .fetch_all(pool)
        .await?;
    Ok(rows)
}

pub async fn list_recent_auctions(pool: &DbPool, limit: i64) -> AppResult<Vec<AuctionRow>> {
    let sql = format!(
        r#"
        SELECT {AUCTION_SELECT_COLUMNS}
        FROM auctions a
        ORDER BY a.updated_at DESC
        LIMIT $1
        "#
    );
    let rows = sqlx::query_as::<_, AuctionRow>(&sql)
        .bind(limit.clamp(1, 20))
        .fetch_all(pool)
        .await?;
    Ok(rows)
}
