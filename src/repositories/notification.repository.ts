import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import pool from "../config/database";
import { notificationQueries } from "../queries/notification.queries";

export type DeliveryStatus = "PROCESSING" | "SENT" | "FAILED" | "DEAD_LETTER";

interface DeliveryRow extends RowDataPacket {
  status: DeliveryStatus;
  lease_until: Date | null;
}

export type ClaimResult = "CLAIMED" | "SENT" | "BUSY";

export class NotificationRepository {
  async getStatus(
    eventId: string,
    notificationType: string
  ): Promise<DeliveryStatus | null> {
    const [rows] = await pool.execute<Array<DeliveryRow>>(
      notificationQueries.findStatus,
      [eventId, notificationType]
    );
    return rows[0]?.status ?? null;
  }

  async claim(
    eventId: string,
    notificationType: string,
    recipientEmail: string
  ): Promise<ClaimResult> {
    try {
      await pool.execute<ResultSetHeader>(notificationQueries.claim, [
        eventId,
        notificationType,
        recipientEmail
      ]);
      return "CLAIMED";
    } catch (error) {
      if (
        error === null ||
        typeof error !== "object" ||
        !("code" in error) ||
        error.code !== "ER_DUP_ENTRY"
      ) {
        throw error;
      }
    }

    const [rows] = await pool.execute<DeliveryRow[]>(notificationQueries.find, [
      eventId,
      notificationType
    ]);
    const delivery = rows[0];

    if (!delivery) {
      throw new Error("Notification delivery claim was not persisted");
    }
    if (delivery.status === "SENT") return "SENT";

    if (delivery.status === "PROCESSING") {
      const [result] = await pool.execute<ResultSetHeader>(
        notificationQueries.retryClaim,
        [recipientEmail, eventId, notificationType]
      );
      if (result.affectedRows === 1) return "CLAIMED";
      return "BUSY";
    }

    const [result] = await pool.execute<ResultSetHeader>(
      notificationQueries.retryClaim,
      [recipientEmail, eventId, notificationType]
    );
    return result.affectedRows === 1 ? "CLAIMED" : "BUSY";
  }

  async markSent(
    eventId: string,
    notificationType: string,
    messageId: string | null
  ): Promise<void> {
    const [result] = await pool.execute<ResultSetHeader>(notificationQueries.markSent, [
      messageId,
      eventId,
      notificationType
    ]);
    if (result.affectedRows !== 1) {
      throw new Error(`Notification delivery could not be marked sent: ${eventId}`);
    }
  }

  async markFailed(
    eventId: string,
    notificationType: string,
    error: string
  ): Promise<void> {
    const [result] = await pool.execute<ResultSetHeader>(notificationQueries.markFailed, [
      error.slice(0, 4000),
      eventId,
      notificationType
    ]);
    if (result.affectedRows !== 1) {
      throw new Error(`Notification delivery failure could not be recorded: ${eventId}`);
    }
  }

  async markDeadLetter(
    eventId: string,
    notificationType: string,
    recipientEmail: string,
    error: string
  ): Promise<void> {
    await pool.execute<ResultSetHeader>(notificationQueries.markDeadLetter, [
      eventId,
      notificationType,
      recipientEmail,
      error.slice(0, 4000)
    ]);
  }
}
