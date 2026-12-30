use serde_json::Value;
use sqlx::{Postgres, QueryBuilder};
use uuid::Uuid;

use crate::config::database::{DbPool, DbTransaction};
use crate::shared::{AppResult, PaginationParams};

use super::model::{NotificationRecipientRow, NotificationRow};

/// Fetch active online customer accounts authorized to view and bid on `auction_id`.
pub async fn list_authorized_customer_recipients_in_tx(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    access_scope: &str,
) -> AppResult<Vec<NotificationRecipientRow>> {
    let rows = if access_scope == "selected_customers" {
        sqlx::query_as::<_, NotificationRecipientRow>(
            r#"
            SELECT u.id AS user_id, u.email, u.full_name
            FROM auction_customer_access aca
            JOIN users u ON u.id = aca.customer_id
            JOIN roles r ON r.id = u.role_id AND r.name = 'customer'
            LEFT JOIN bidder_profiles bp ON bp.customer_id = u.id
            WHERE aca.auction_id = $1
              AND u.status = 'active'
              AND COALESCE(bp.is_offline, FALSE) = FALSE
            "#,
        )
        .bind(auction_id)
        .fetch_all(&mut **tx)
        .await?
    } else {
        sqlx::query_as::<_, NotificationRecipientRow>(
            r#"
            SELECT u.id AS user_id, u.email, u.full_name
            FROM users u
            JOIN roles r ON r.id = u.role_id AND r.name = 'customer'
            LEFT JOIN bidder_profiles bp ON bp.customer_id = u.id
            WHERE u.status = 'active'
              AND COALESCE(bp.is_offline, FALSE) = FALSE
            "#,
        )
        .fetch_all(&mut **tx)
        .await?
    };

    Ok(rows)
}

/// Bulk-insert one notification per target user atomically inside an open transaction.
pub async fn insert_bulk_notifications_in_tx(
    tx: &mut DbTransaction<'_>,
    user_ids: &[Uuid],
    notification_type: &str,
    title: &str,
    body: &str,
    metadata: &Value,
) -> AppResult<u64> {
    if user_ids.is_empty() {
        return Ok(0);
    }

    let result = sqlx::query(
        r#"
        INSERT INTO notifications (
            user_id,
            notification_type,
            title,
            body,
            metadata
        )
        SELECT uid, $2, $3, $4, $5
        FROM UNNEST($1::UUID[]) AS uid
        "#,
    )
    .bind(user_ids)
    .bind(notification_type)
    .bind(title)
    .bind(body)
    .bind(metadata)
    .execute(&mut **tx)
    .await?;

    Ok(result.rows_affected())
}

/// Paginated notifications for the authenticated user (newest first).
pub async fn list_user_notifications(
    pool: &DbPool,
    user_id: Uuid,
    unread_only: bool,
    pagination: PaginationParams,
) -> AppResult<(Vec<NotificationRow>, u64)> {
    let mut count_qb = QueryBuilder::<Postgres>::new(
        "SELECT COUNT(*)::BIGINT FROM notifications WHERE user_id = ",
    );
    count_qb.push_bind(user_id);
    if unread_only {
        count_qb.push(" AND read_at IS NULL");
    }
    let total: i64 = count_qb.build_query_scalar().fetch_one(pool).await?;

    let mut data_qb = QueryBuilder::<Postgres>::new(
        r#"
        SELECT
            id,
            user_id,
            notification_type,
            title,
            body,
            metadata,
            read_at,
            created_at
        FROM notifications
        WHERE user_id = "#,
    );
    data_qb.push_bind(user_id);
    if unread_only {
        data_qb.push(" AND read_at IS NULL");
    }
    data_qb.push(" ORDER BY created_at DESC, id DESC");
    data_qb.push(" LIMIT ");
    data_qb.push_bind(pagination.limit());
    data_qb.push(" OFFSET ");
    data_qb.push_bind(pagination.offset());

    let rows = data_qb
        .build_query_as::<NotificationRow>()
        .fetch_all(pool)
        .await?;

    Ok((rows, total.max(0) as u64))
}

/// Fast unread count + newest unread notification for header badge & live alerts.
pub async fn fetch_unread_summary(
    pool: &DbPool,
    user_id: Uuid,
) -> AppResult<(i64, Option<NotificationRow>)> {
    let unread_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM notifications
        WHERE user_id = $1
          AND read_at IS NULL
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let latest = if unread_count > 0 {
        sqlx::query_as::<_, NotificationRow>(
            r#"
            SELECT
                id,
                user_id,
                notification_type,
                title,
                body,
                metadata,
                read_at,
                created_at
            FROM notifications
            WHERE user_id = $1
              AND read_at IS NULL
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            "#,
        )
        .bind(user_id)
        .fetch_optional(pool)
        .await?
    } else {
        None
    };

    Ok((unread_count, latest))
}

/// Mark a single notification owned by `user_id` as read.
pub async fn mark_notification_read(
    pool: &DbPool,
    user_id: Uuid,
    notification_id: Uuid,
) -> AppResult<Option<NotificationRow>> {
    let row = sqlx::query_as::<_, NotificationRow>(
        r#"
        UPDATE notifications
        SET read_at = COALESCE(read_at, NOW())
        WHERE id = $1
          AND user_id = $2
        RETURNING
            id,
            user_id,
            notification_type,
            title,
            body,
            metadata,
            read_at,
            created_at
        "#,
    )
    .bind(notification_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

/// Mark all unread notifications for `user_id` as read.
pub async fn mark_all_notifications_read(pool: &DbPool, user_id: Uuid) -> AppResult<u64> {
    let res = sqlx::query(
        r#"
        UPDATE notifications
        SET read_at = NOW()
        WHERE user_id = $1
          AND read_at IS NULL
        "#,
    )
    .bind(user_id)
    .execute(pool)
    .await?;
    Ok(res.rows_affected())
}
