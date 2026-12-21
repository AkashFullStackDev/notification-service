export const notificationQueries = {
  claim: `
    INSERT INTO notification_deliveries (
      event_id, notification_type, recipient_email, status,
      attempts, lease_until
    )
    VALUES (?, ?, ?, 'PROCESSING', 1, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 5 MINUTE))
  `,
  find: `
    SELECT status, lease_until
    FROM notification_deliveries
    WHERE event_id = ? AND notification_type = ?
  `,
  findStatus: `
    SELECT status
    FROM notification_deliveries
    WHERE event_id = ? AND notification_type = ?
  `,
  retryClaim: `
    UPDATE notification_deliveries
    SET status = 'PROCESSING',
        attempts = attempts + 1,
        recipient_email = ?,
        lease_until = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 5 MINUTE),
        last_error = NULL
    WHERE event_id = ?
      AND notification_type = ?
      AND status IN ('FAILED', 'PROCESSING', 'DEAD_LETTER')
      AND (status IN ('FAILED', 'DEAD_LETTER') OR lease_until < CURRENT_TIMESTAMP)
  `,
  markSent: `
    UPDATE notification_deliveries
    SET status = 'SENT',
        provider_message_id = ?,
        sent_at = CURRENT_TIMESTAMP,
        lease_until = NULL,
        last_error = NULL
    WHERE event_id = ? AND notification_type = ?
  `,
  markFailed: `
    UPDATE notification_deliveries
    SET status = 'FAILED',
        last_error = ?,
        lease_until = NULL
    WHERE event_id = ? AND notification_type = ?
      AND status <> 'SENT'
  `,
  markDeadLetter: `
    INSERT INTO notification_deliveries (
      event_id, notification_type, recipient_email, status,
      attempts, last_error, lease_until
    )
    VALUES (?, ?, ?, 'DEAD_LETTER', 1, ?, NULL)
    ON DUPLICATE KEY UPDATE
      last_error = IF(status = 'SENT', last_error, VALUES(last_error)),
      lease_until = IF(status = 'SENT', lease_until, NULL),
      status = IF(status = 'SENT', 'SENT', 'DEAD_LETTER')
  `
};
