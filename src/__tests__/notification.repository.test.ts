import pool from "../config/database";
import { notificationQueries } from "../queries/notification.queries";
import { NotificationRepository } from "../repositories/notification.repository";

jest.mock("../config/database", () => ({
  __esModule: true,
  default: {
    execute: jest.fn()
  }
}));

const execute = (pool as unknown as { execute: jest.Mock }).execute;

describe("NotificationRepository", () => {
  const repository = new NotificationRepository();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("claims a new notification", async () => {
    execute.mockResolvedValueOnce([{ affectedRows: 1 }, []]);

    await expect(
      repository.claim("evt-new", "PaymentSucceeded", "buyer@example.com")
    ).resolves.toBe("CLAIMED");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("does not claim an already sent notification again", async () => {
    const duplicate = Object.assign(new Error("Duplicate"), {
      code: "ER_DUP_ENTRY"
    });
    execute
      .mockRejectedValueOnce(duplicate)
      .mockResolvedValueOnce([
        [{ status: "SENT", lease_until: null }],
        []
      ]);

    await expect(
      repository.claim("evt-sent", "PaymentSucceeded", "buyer@example.com")
    ).resolves.toBe("SENT");
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("reopens a dead-lettered notification for explicit replay", async () => {
    const duplicate = Object.assign(new Error("Duplicate"), {
      code: "ER_DUP_ENTRY"
    });
    execute
      .mockRejectedValueOnce(duplicate)
      .mockResolvedValueOnce([
        [{ status: "DEAD_LETTER", lease_until: null }],
        []
      ])
      .mockResolvedValueOnce([{ affectedRows: 1 }, []]);

    await expect(
      repository.claim("evt-replay", "PaymentSucceeded", "buyer@example.com")
    ).resolves.toBe("CLAIMED");
    expect(execute).toHaveBeenNthCalledWith(
      3,
      notificationQueries.retryClaim,
      ["buyer@example.com", "evt-replay", "PaymentSucceeded"]
    );
    expect(notificationQueries.retryClaim).toContain("'DEAD_LETTER'");
  });

  it("surfaces non-duplicate database errors", async () => {
    execute.mockRejectedValueOnce(new Error("Database unavailable"));

    await expect(
      repository.claim("evt-error", "PaymentSucceeded", "buyer@example.com")
    ).rejects.toThrow("Database unavailable");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("records a dead-lettered event even when its notification was deferred", async () => {
    execute.mockResolvedValueOnce([{ affectedRows: 1 }, []]);

    await repository.markDeadLetter(
      "evt-deferred",
      "RefundCompleted",
      "buyer@example.com",
      "Preceding refund email was dead-lettered"
    );

    expect(execute).toHaveBeenCalledWith(
      notificationQueries.markDeadLetter,
      [
        "evt-deferred",
        "RefundCompleted",
        "buyer@example.com",
        "Preceding refund email was dead-lettered"
      ]
    );
    expect(notificationQueries.markDeadLetter).toContain("ON DUPLICATE KEY UPDATE");
    expect(notificationQueries.markDeadLetter).toContain("status = 'SENT'");
  });
});
