use serde_json::json;
use uuid::Uuid;

use crate::api::AppState;
use crate::config::database::DbTransaction;
use crate::modules::auth::AuthenticatedUser;
use crate::shared::{AppError, AppResult, PaginationMeta, PaginationParams};

use super::dto::{
    ListNotificationsQuery, MarkAllReadResponse, NotificationResponse,
    UnreadNotificationsSummaryResponse,
};
use super::model::{BatchNotificationEvent, NotificationRecipientRow, NotificationRow};
use super::repository;

fn row_to_response(row: NotificationRow) -> NotificationResponse {
    NotificationResponse {
        id: row.id,
        notification_type: row.notification_type,
        title: row.title,
        body: row.body,
        metadata: row.metadata,
        read_at: row.read_at,
        created_at: row.created_at,
    }
}

/// Email job prepared inside a DB transaction and dispatched asynchronously after commit.
#[derive(Debug, Clone)]
pub struct PendingBatchEmailDispatch {
    pub auction_id: Uuid,
    pub auction_title: String,
    pub batch_id: Uuid,
    pub batch_name: String,
    pub event: BatchNotificationEvent,
    pub recipients: Vec<NotificationRecipientRow>,
}

/// Insert in-app batch open/reopen/close notifications for all authorized online customers inside
/// the caller's transaction, and return a post-commit email dispatch payload.
#[allow(clippy::too_many_arguments)]
pub async fn enqueue_batch_status_notifications_in_tx(
    tx: &mut DbTransaction<'_>,
    auction_id: Uuid,
    auction_title: &str,
    access_scope: &str,
    batch_id: Uuid,
    batch_name: &str,
    event: BatchNotificationEvent,
) -> AppResult<Option<PendingBatchEmailDispatch>> {
    let recipients =
        repository::list_authorized_customer_recipients_in_tx(tx, auction_id, access_scope).await?;
    if recipients.is_empty() {
        return Ok(None);
    }

    let (title, body, action_path) = match event {
        BatchNotificationEvent::Opened => (
            format!("Batch Open: {batch_name}"),
            format!(
                "Bidding is now open for batch \"{batch_name}\" in {auction_title}. Open Bid Sheets to submit your offers."
            ),
            format!("/customer/bulk-bidding?auction_id={auction_id}&batch_id={batch_id}"),
        ),
        BatchNotificationEvent::Reopened => (
            format!("Batch Reopened: {batch_name}"),
            format!(
                "Batch \"{batch_name}\" in {auction_title} has been reopened for bidding. You can now enter or revise your offers."
            ),
            format!("/customer/bulk-bidding?auction_id={auction_id}&batch_id={batch_id}"),
        ),
        BatchNotificationEvent::Closed => (
            format!("Batch Closed: {batch_name}"),
            format!(
                "Batch \"{batch_name}\" in {auction_title} is now closed for bidding. Submitted offers are locked."
            ),
            format!("/customer/bulk-bidding?auction_id={auction_id}&batch_id={batch_id}"),
        ),
    };

    let metadata = json!({
        "auction_id": auction_id,
        "auction_title": auction_title,
        "batch_id": batch_id,
        "batch_name": batch_name,
        "event": event.event_key(),
        "action_url": action_path,
    });

    let user_ids: Vec<Uuid> = recipients.iter().map(|r| r.user_id).collect();
    repository::insert_bulk_notifications_in_tx(
        tx,
        &user_ids,
        event.notification_type(),
        &title,
        &body,
        &metadata,
    )
    .await?;

    Ok(Some(PendingBatchEmailDispatch {
        auction_id,
        auction_title: auction_title.to_string(),
        batch_id,
        batch_name: batch_name.to_string(),
        event,
        recipients,
    }))
}

/// Dispatch transactional batch open/close emails in the background after transaction commit so
/// admin batch toggles never block or roll back on email provider latency.
pub fn dispatch_batch_emails(state: &AppState, dispatches: Vec<PendingBatchEmailDispatch>) {
    if dispatches.is_empty() {
        return;
    }

    let email_service = state.email.clone();
    let app_base_url = state
        .settings
        .email
        .app_base_url
        .trim_end_matches('/')
        .to_string();

    tokio::spawn(async move {
        for job in dispatches {
            let action_url = format!(
                "{app_base_url}/customer/bulk-bidding?auction_id={}&batch_id={}",
                job.auction_id, job.batch_id
            );
            for recipient in job.recipients {
                if recipient.email.ends_with(".invalid") {
                    continue;
                }
                if let Err(err) = email_service
                    .send_batch_status_notification(
                        &recipient.email,
                        &recipient.full_name,
                        &job.auction_title,
                        &job.batch_name,
                        job.event.event_key(),
                        &action_url,
                    )
                    .await
                {
                    tracing::warn!(
                        error = %err,
                        recipient = %recipient.email,
                        batch_id = %job.batch_id,
                        event = %job.event.event_key(),
                        "failed to deliver batch status notification email"
                    );
                }
            }
        }
    });
}

/// Paginated notifications for the signed-in user.
pub async fn list_my_notifications(
    state: &AppState,
    auth: &AuthenticatedUser,
    query: ListNotificationsQuery,
) -> AppResult<(Vec<NotificationResponse>, PaginationMeta)> {
    let pagination = PaginationParams {
        page: query.page,
        per_page: query.per_page.or(Some(25)),
    };
    let (rows, total) = repository::list_user_notifications(
        &state.db,
        auth.user_id,
        query.unread_only.unwrap_or(false),
        pagination.clone(),
    )
    .await?;

    let items = rows.into_iter().map(row_to_response).collect();
    Ok((
        items,
        PaginationMeta::new(pagination.page(), pagination.per_page(), total),
    ))
}

/// Lightweight unread count + latest unread notification for header badge polling.
pub async fn get_unread_summary(
    state: &AppState,
    auth: &AuthenticatedUser,
) -> AppResult<UnreadNotificationsSummaryResponse> {
    let (unread_count, latest) = repository::fetch_unread_summary(&state.db, auth.user_id).await?;
    Ok(UnreadNotificationsSummaryResponse {
        unread_count,
        latest_unread: latest.map(row_to_response),
    })
}

/// Mark one notification read (strictly scoped to the authenticated user).
pub async fn mark_read(
    state: &AppState,
    auth: &AuthenticatedUser,
    notification_id: Uuid,
) -> AppResult<NotificationResponse> {
    let row = repository::mark_notification_read(&state.db, auth.user_id, notification_id)
        .await?
        .ok_or_else(|| AppError::not_found("Notification was not found"))?;
    Ok(row_to_response(row))
}

/// Mark all unread notifications for the authenticated user as read.
pub async fn mark_all_read(
    state: &AppState,
    auth: &AuthenticatedUser,
) -> AppResult<MarkAllReadResponse> {
    let marked_count = repository::mark_all_notifications_read(&state.db, auth.user_id).await?;
    Ok(MarkAllReadResponse { marked_count })
}
