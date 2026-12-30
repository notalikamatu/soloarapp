use axum::extract::State;
use uuid::Uuid;

use crate::api::extractors::{ApiPath, ApiQuery};
use crate::api::response::{ok, paginated};
use crate::api::AppState;
use crate::modules::auth::AuthenticatedUser;
use crate::shared::{ApiResponse, AppResult, PaginatedResponse};

use super::dto::{
    ListNotificationsQuery, MarkAllReadResponse, NotificationResponse,
    UnreadNotificationsSummaryResponse,
};
use super::service;

/// List paginated in-app notifications for the signed-in user.
#[utoipa::path(
    get,
    path = "/api/v1/notifications",
    tag = "notifications",
    params(ListNotificationsQuery),
    responses((status = 200, description = "User notifications", body = [NotificationResponse]))
)]
pub async fn list_notifications(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    ApiQuery(query): ApiQuery<ListNotificationsQuery>,
) -> AppResult<PaginatedResponse<NotificationResponse>> {
    let (items, pagination) = service::list_my_notifications(&state, &auth, query).await?;
    Ok(paginated(items, pagination))
}

/// Fetch unread notification count and latest unread notification for live header updates.
#[utoipa::path(
    get,
    path = "/api/v1/notifications/unread-count",
    tag = "notifications",
    responses((status = 200, description = "Unread notification summary", body = UnreadNotificationsSummaryResponse))
)]
pub async fn get_unread_summary(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
) -> AppResult<ApiResponse<UnreadNotificationsSummaryResponse>> {
    let data = service::get_unread_summary(&state, &auth).await?;
    Ok(ok(data))
}

/// Mark a single notification as read.
#[utoipa::path(
    post,
    path = "/api/v1/notifications/{id}/read",
    tag = "notifications",
    params(("id" = Uuid, Path, description = "Notification ID")),
    responses((status = 200, description = "Marked notification as read", body = NotificationResponse))
)]
pub async fn mark_read(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    ApiPath(id): ApiPath<Uuid>,
) -> AppResult<ApiResponse<NotificationResponse>> {
    let data = service::mark_read(&state, &auth, id).await?;
    Ok(ok(data))
}

/// Mark all unread notifications for the signed-in user as read.
#[utoipa::path(
    post,
    path = "/api/v1/notifications/read-all",
    tag = "notifications",
    responses((status = 200, description = "All notifications marked as read", body = MarkAllReadResponse))
)]
pub async fn mark_all_read(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
) -> AppResult<ApiResponse<MarkAllReadResponse>> {
    let data = service::mark_all_read(&state, &auth).await?;
    Ok(ok(data))
}
