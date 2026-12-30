use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

/// Batch lifecycle event that notifies authorized customers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BatchNotificationEvent {
    Opened,
    Reopened,
    Closed,
}

impl BatchNotificationEvent {
    pub const fn notification_type(self) -> &'static str {
        match self {
            Self::Opened => "batch_opened",
            Self::Reopened => "batch_reopened",
            Self::Closed => "batch_closed",
        }
    }

    pub const fn event_key(self) -> &'static str {
        match self {
            Self::Opened => "opened",
            Self::Reopened => "reopened",
            Self::Closed => "closed",
        }
    }
}

/// Persisted in-app notification row (`notifications`).
#[derive(Debug, Clone, FromRow)]
pub struct NotificationRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub notification_type: String,
    pub title: String,
    pub body: String,
    pub metadata: Value,
    pub read_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

/// Active platform customer eligible to receive in-app & email notifications for an auction.
#[derive(Debug, Clone, FromRow)]
pub struct NotificationRecipientRow {
    pub user_id: Uuid,
    pub email: String,
    pub full_name: String,
}
