//! Notifications module: in-app notifications and Resend email alerts for batch open/close events.
//!
//! Routes under `/api/v1`:
//! - `GET /notifications`
//! - `GET /notifications/unread-count`
//! - `POST /notifications/{id}/read`
//! - `POST /notifications/read-all`

pub mod dto;
pub mod handler;
pub mod model;
pub mod repository;
pub mod routes;
pub mod service;

use axum::Router;

use crate::api::AppState;

pub use model::BatchNotificationEvent;

pub fn router() -> Router<AppState> {
    routes::router()
}
