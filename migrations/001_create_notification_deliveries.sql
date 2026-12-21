CREATE TABLE IF NOT EXISTS notification_deliveries (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    event_id VARCHAR(128) NOT NULL,
    notification_type VARCHAR(80) NOT NULL,
    recipient_email VARCHAR(255) NOT NULL,
    status ENUM('PROCESSING', 'SENT', 'FAILED', 'DEAD_LETTER')
        NOT NULL DEFAULT 'PROCESSING',
    attempts INT UNSIGNED NOT NULL DEFAULT 1,
    last_error TEXT NULL,
    provider_message_id VARCHAR(255) NULL,
    lease_until TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    sent_at TIMESTAMP NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_notification_event_type (event_id, notification_type),
    KEY idx_notification_status_lease (status, lease_until),
    KEY idx_notification_recipient_created (recipient_email, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
