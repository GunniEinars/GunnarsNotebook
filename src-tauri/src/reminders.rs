use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;

/// Represents a scheduled reminder for a playbook action
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Reminder {
    pub id: String,
    pub user_id: i64,
    pub playbook_id: String,
    pub action_id: String,
    pub message: String,
    pub scheduled_at: DateTime<Utc>,
    pub context: String,
    pub status: ReminderStatus,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum ReminderStatus {
    Pending,
    Sent,
    Failed,
    Cancelled,
    Expired,
}

/// Manages reminders and tracks 24-hour window compliance
pub struct ReminderManager {
    reminders: Mutex<HashMap<String, Reminder>>,
    recent_messages: Mutex<HashMap<i64, DateTime<Utc>>>,
}

impl ReminderManager {
    pub fn new() -> Self {
        ReminderManager {
            reminders: Mutex::new(HashMap::new()),
            recent_messages: Mutex::new(HashMap::new()),
        }
    }

    fn generate_id() -> String {
        use std::time::SystemTime;
        let now = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        format!("rem_{}", now)
    }

    pub fn create_reminder(
        &self,
        user_id: i64,
        playbook_id: &str,
        action_id: &str,
        message: &str,
        scheduled_at: DateTime<Utc>,
        context: &str,
    ) -> String {
        let id = Self::generate_id();
        let reminder = Reminder {
            id: id.clone(),
            user_id,
            playbook_id: playbook_id.to_string(),
            action_id: action_id.to_string(),
            message: message.to_string(),
            scheduled_at,
            context: context.to_string(),
            status: ReminderStatus::Pending,
            created_at: Utc::now(),
        };

        println!(
            "[ReminderManager] Creating reminder {} for user {} at {}",
            id, user_id, scheduled_at
        );

        let mut reminders = self.reminders.lock().unwrap();
        reminders.insert(id.clone(), reminder);

        id
    }

    pub fn record_user_message(&self, user_id: i64) {
        let mut recent = self.recent_messages.lock().unwrap();
        let now = Utc::now();
        recent.insert(user_id, now);
        println!(
            "[ReminderManager] Recorded message from user {} at {}",
            user_id, now
        );
    }

    pub fn can_send_to_user(&self, user_id: i64) -> bool {
        let recent = self.recent_messages.lock().unwrap();
        if let Some(last_message) = recent.get(&user_id) {
            let hours_since = (Utc::now() - *last_message).num_hours();
            let can = hours_since < 24;
            println!(
                "[ReminderManager] User {} last messaged {}h ago, can_send: {}",
                user_id, hours_since, can
            );
            can
        } else {
            println!(
                "[ReminderManager] User {} never messaged, can_send: false",
                user_id
            );
            false
        }
    }

    pub fn get_due_reminders(&self) -> Vec<Reminder> {
        let reminders = self.reminders.lock().unwrap();
        let now = Utc::now();

        reminders
            .values()
            .filter(|r| {
                r.status == ReminderStatus::Pending
                    && r.scheduled_at <= now
                    && self.can_send_to_user(r.user_id)
            })
            .cloned()
            .collect()
    }

    pub fn mark_sent(&self, reminder_id: &str) {
        let mut reminders = self.reminders.lock().unwrap();
        if let Some(reminder) = reminders.get_mut(reminder_id) {
            println!("[ReminderManager] Marking reminder {} as SENT", reminder_id);
            reminder.status = ReminderStatus::Sent;
        }
    }

    pub fn cancel_reminder(&self, reminder_id: &str) {
        let mut reminders = self.reminders.lock().unwrap();
        if let Some(reminder) = reminders.get_mut(reminder_id) {
            println!("[ReminderManager] Cancelling reminder {}", reminder_id);
            reminder.status = ReminderStatus::Cancelled;
        }
    }

    pub fn get_user_reminders(&self, user_id: i64) -> Vec<Reminder> {
        let reminders = self.reminders.lock().unwrap();
        reminders
            .values()
            .filter(|r| r.user_id == user_id && r.status == ReminderStatus::Pending)
            .cloned()
            .collect()
    }

    pub fn get_all_pending(&self) -> Vec<Reminder> {
        let reminders = self.reminders.lock().unwrap();
        reminders
            .values()
            .filter(|r| r.status == ReminderStatus::Pending)
            .cloned()
            .collect()
    }

    pub fn cleanup_old(&self) {
        let mut reminders = self.reminders.lock().unwrap();
        let cutoff = Utc::now() - Duration::days(7);

        let before_count = reminders.len();
        reminders.retain(|_, r| {
            r.status != ReminderStatus::Sent && r.status != ReminderStatus::Failed
                || r.created_at > cutoff
        });

        let removed = before_count - reminders.len();
        if removed > 0 {
            println!("[ReminderManager] Cleaned up {} old reminders", removed);
        }
    }

}

use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn create_reminder(
    app: AppHandle,
    user_id: i64,
    playbook_id: String,
    action_id: String,
    message: String,
    scheduled_at: String,
    context: String,
) -> Result<String, String> {
    let manager = app.state::<ReminderManager>();
    let manager = manager.inner();

    let dt = chrono::DateTime::parse_from_rfc3339(&scheduled_at)
        .map_err(|e| format!("Invalid date format: {}", e))?
        .with_timezone(&Utc);

    Ok(manager.create_reminder(user_id, &playbook_id, &action_id, &message, dt, &context))
}

#[tauri::command]
pub fn get_user_reminders(app: AppHandle, user_id: i64) -> Result<Vec<Reminder>, String> {
    let manager = app.state::<ReminderManager>();
    let manager = manager.inner();
    Ok(manager.get_user_reminders(user_id))
}

#[tauri::command]
pub fn cancel_reminder(app: AppHandle, reminder_id: String) -> Result<(), String> {
    let manager = app.state::<ReminderManager>();
    let manager = manager.inner();
    manager.cancel_reminder(&reminder_id);
    Ok(())
}

#[tauri::command]
pub fn can_send_to_user(app: AppHandle, user_id: i64) -> bool {
    let manager = app.state::<ReminderManager>();
    let manager = manager.inner();
    manager.can_send_to_user(user_id)
}

#[tauri::command]
pub fn record_user_message(app: AppHandle, user_id: i64) {
    if let Some(manager) = app.try_state::<ReminderManager>() {
        manager.record_user_message(user_id);
    }
}

#[tauri::command]
pub fn get_due_reminders(app: AppHandle) -> Result<Vec<Reminder>, String> {
    let manager = app.state::<ReminderManager>();
    let manager = manager.inner();
    Ok(manager.get_due_reminders())
}

#[tauri::command]
pub fn mark_reminder_sent(app: AppHandle, reminder_id: String) -> Result<(), String> {
    let manager = app.state::<ReminderManager>();
    let manager = manager.inner();
    manager.mark_sent(&reminder_id);
    Ok(())
}

#[tauri::command]
pub fn get_all_pending_reminders(app: AppHandle) -> Result<Vec<Reminder>, String> {
    let manager = app.state::<ReminderManager>();
    let manager = manager.inner();
    Ok(manager.get_all_pending())
}

#[tauri::command]
pub fn cleanup_reminders(app: AppHandle) -> Result<(), String> {
    let manager = app.state::<ReminderManager>();
    let manager = manager.inner();
    manager.cleanup_old();
    Ok(())
}
