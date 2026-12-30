use axum::routing::{get, post};
use axum::Router;

use crate::api::AppState;

use super::handler;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/notifications", get(handler::list_notifications))
        .route(
            "/notifications/unread-count",
            get(handler::get_unread_summary),
        )
        .route("/notifications/read-all", post(handler::mark_all_read))
        .route("/notifications/{id}/read", post(handler::mark_read))
}
