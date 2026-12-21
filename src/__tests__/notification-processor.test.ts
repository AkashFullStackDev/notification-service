import {
  NotificationBusyError,
  NotificationPrerequisiteFailedError,
  NotificationProcessor
} from "../services/notification-processor.service";
import { NotificationRepository } from "../repositories/notification.repository";
import { EmailDeliveryService } from "../services/email-delivery.service";

describe("NotificationProcessor", () => {
  const repository = {
    claim: jest.fn(),
    getStatus: jest.fn(),
    markSent: jest.fn(),
    markFailed: jest.fn(),
    markDeadLetter: jest.fn()
  };
  const emailDelivery = {
    send: jest.fn()
  };
  let processor: NotificationProcessor;

  beforeEach(() => {
    jest.clearAllMocks();
    repository.claim.mockResolvedValue("CLAIMED");
    repository.getStatus.mockResolvedValue("SENT");
    repository.markSent.mockResolvedValue(undefined);
    repository.markFailed.mockResolvedValue(undefined);
    emailDelivery.send.mockResolvedValue({ messageId: "smtp-123" });
    processor = new NotificationProcessor(
      repository as unknown as NotificationRepository,
      emailDelivery as unknown as EmailDeliveryService
    );
  });

  it("sends an order placed email with order details", async () => {
    const result = await processor.process("evt-placed", "OrderPlaced", {
      orderId: "order-placed-1",
      orderNumber: "QC-PLACED",
      recipientEmail: "buyer@example.com",
      recipientName: "Ada",
      subtotal: 24,
      discount: 0,
      shippingCharges: 0,
      total: 24,
      currency: "INR",
      deliveryAddress: "221B Baker Street",
      items: [{
        productName: "Tea",
        sku: "TEA-1",
        quantity: 2,
        unitPrice: 12,
        lineTotal: 24
      }]
    });

    expect(result).toBe("SENT");
    const email = emailDelivery.send.mock.calls[0][0];
    expect(email.subject).toContain("QC-PLACED placed");
    expect(email.text).toContain("Tea - Qty 2");
    expect(email.text).toContain("Order total: INR 24.00");
    expect(email.text).toContain("221B Baker Street");
    expect(email.attachments).toBeUndefined();
    expect(repository.markSent).toHaveBeenCalledWith("evt-placed", "OrderPlaced", "smtp-123");
  });

  it("sends a complete order confirmation with a PDF invoice", async () => {
    const result = await processor.process("evt-1", "OrderConfirmed", {
      orderId: "order-1",
      orderNumber: "QC-123",
      recipientEmail: "buyer@example.com",
      recipientName: "Ada",
      subtotal: 24,
      discount: 2,
      shippingCharges: 3,
      total: 25,
      paymentMethod: "UPI",
      currency: "INR",
      items: [{
        productName: "Tea",
        sku: "TEA-1",
        quantity: 2,
        unitPrice: 12,
        lineTotal: 24
      }]
    });

    expect(result).toBe("SENT");
    expect(emailDelivery.send).toHaveBeenCalledTimes(1);
    const email = emailDelivery.send.mock.calls[0][0];
    expect(email.to).toBe("buyer@example.com");
    expect(email.subject).toContain("QC-123");
    expect(email.html).toContain("Tea");
    expect(email.text).toContain("Qty 2");
    expect(email.html).toContain("INR 12.00");
    expect(email.html).toContain("INR 24.00");
    expect(email.html).toContain("Discount");
    expect(email.html).toContain("INR 2.00");
    expect(email.html).toContain("Shipping charges");
    expect(email.html).toContain("INR 3.00");
    expect(email.html).toContain("Grand total");
    expect(email.html).toContain("INR 25.00");
    expect(email.html).toContain("Payment method");
    expect(email.html).toContain("UPI");
    expect(email.html).toContain(
      'href="http://localhost:4201/orders?orderId=order-1"'
    );
    expect(email.attachments[0].filename).toBe("invoice-QC-123.pdf");
    const invoice = email.attachments[0].content.toString("ascii");
    expect(invoice).toMatch(/^%PDF-1\.4/);
    expect(invoice).toContain("Discount: INR 2.00");
    expect(invoice).toContain("Shipping: INR 3.00");
    expect(invoice).toContain("Payment method: UPI");
    expect(invoice).toContain("%%EOF");
    expect(repository.markSent).toHaveBeenCalledWith(
      "evt-1",
      "OrderConfirmed",
      "smtp-123"
    );
  });

  it("records payment failure details in the notification email", async () => {
    await processor.process("evt-2", "PaymentFailed", {
      orderId: "order-2",
      recipientEmail: "buyer@example.com",
      amount: 125,
      currency: "INR",
      paymentMethod: "UPI",
      failureReason: "Card declined",
      orderDetails: {
        orderNumber: "QC-FAILED",
        subtotal: 100,
        discount: 0,
        shippingCharges: 0,
        total: 100,
        currency: "INR",
        items: [{
          productName: "Coffee",
          sku: "COF-1",
          quantity: 1,
          unitPrice: 100,
          lineTotal: 100
        }]
      }
    });

    expect(emailDelivery.send.mock.calls[0][0].text).toContain("Card declined");
    expect(emailDelivery.send.mock.calls[0][0].text).toContain("Coffee - Qty 1");
  });

  it("sends cancellation emails with the supplied failure reason", async () => {
    await processor.process("evt-order-cancelled", "OrderCancelled", {
      orderId: "order-3",
      orderNumber: "QC-003",
      recipientEmail: "buyer@example.com",
      reason: "Payment failed"
    });

    expect(emailDelivery.send.mock.calls[0][0].subject).toContain("QC-003 cancelled");
    expect(emailDelivery.send.mock.calls[0][0].text).toContain("Reason: Payment failed");
  });

  it("sends a replayed PaymentSucceeded event using the original event shape", async () => {
    await processor.process("evt-payment-replay", "PaymentSucceeded", {
      paymentId: "payment-1",
      orderId: "order-1",
      amount: 125,
      currency: "INR",
      paymentMethod: "UPI",
      recipientEmail: "buyer@example.com",
      recipientName: "Ada"
    });

    expect(repository.claim).toHaveBeenCalledWith(
      "evt-payment-replay",
      "PaymentSucceeded",
      "buyer@example.com"
    );
    expect(emailDelivery.send).toHaveBeenCalledTimes(1);
    expect(emailDelivery.send.mock.calls[0][0].subject).toContain(
      "order-1"
    );
    expect(repository.markSent).toHaveBeenCalledWith(
      "evt-payment-replay",
      "PaymentSucceeded",
      "smtp-123"
    );
  });

  it("renders the order snapshot carried by a PaymentSucceeded event", async () => {
    await processor.process("evt-payment-details", "PaymentSucceeded", {
      paymentId: "payment-2",
      orderId: "order-2",
      amount: 125,
      currency: "INR",
      paymentMethod: "UPI",
      recipientEmail: "buyer@example.com",
      orderDetails: {
        orderNumber: "QC-002",
        subtotal: 100,
        discount: 5,
        shippingCharges: 10,
        total: 105,
        currency: "INR",
        items: [{
          productName: "Coffee",
          sku: "COF-1",
          quantity: 1,
          unitPrice: 100,
          lineTotal: 100
        }]
      }
    });

    const email = emailDelivery.send.mock.calls[0][0];
    expect(email.subject).toContain("QC-002");
    expect(email.text).toContain("Coffee - Qty 1 - INR 100.00 each - INR 100.00");
    expect(email.text).toContain("Discount: INR 5.00");
    expect(email.text).toContain("Shipping charges: INR 10.00");
    expect(email.text).toContain("Grand total: INR 105.00");
    expect(email.text).toContain("Payment method: UPI");
  });

  it("notifies customers of shipped and delivered order transitions", async () => {
    await processor.process("evt-ship", "OrderDeliveryStatusChanged", {
      orderId: "order-ship",
      orderNumber: "QC-SHIP",
      recipientEmail: "buyer@example.com",
      previousEventId: "evt-confirm",
      previousEventType: "OrderConfirmed",
      deliveryStatus: "SHIPPED"
    });
    await processor.process("evt-delivery", "OrderDeliveryStatusChanged", {
      orderId: "order-ship",
      orderNumber: "QC-SHIP",
      recipientEmail: "buyer@example.com",
      previousEventId: "evt-ship",
      previousEventType: "OrderDeliveryStatusChanged",
      deliveryStatus: "DELIVERED"
    });

    expect(emailDelivery.send).toHaveBeenCalledTimes(2);
    expect(emailDelivery.send.mock.calls[0][0].subject).toContain("on its way");
    expect(emailDelivery.send.mock.calls[1][0].subject).toContain("delivered");
  });

  it("holds a refund-completed email until its initiated email is sent", async () => {
    repository.getStatus.mockResolvedValue("FAILED");

    await expect(
      processor.process("evt-refund-completed", "RefundCompleted", {
        refundId: "refund-1",
        orderId: "order-1",
        recipientEmail: "buyer@example.com",
        amount: 50,
        currency: "INR",
        previousEventId: "evt-refund-initiated",
        previousEventType: "RefundInitiated"
      })
    ).rejects.toBeInstanceOf(NotificationBusyError);

    expect(repository.claim).not.toHaveBeenCalled();
    expect(emailDelivery.send).not.toHaveBeenCalled();
  });

  it("dead-letters a later event when its prerequisite was dead-lettered", async () => {
    repository.getStatus.mockResolvedValue("DEAD_LETTER");

    await expect(
      processor.process("evt-refund-completed", "RefundCompleted", {
        refundId: "refund-1",
        orderId: "order-1",
        recipientEmail: "buyer@example.com",
        amount: 50,
        currency: "INR",
        previousEventId: "evt-refund-initiated",
        previousEventType: "RefundInitiated"
      })
    ).rejects.toBeInstanceOf(NotificationPrerequisiteFailedError);

    expect(repository.claim).not.toHaveBeenCalled();
    expect(emailDelivery.send).not.toHaveBeenCalled();
  });

  it("renders a return decision with the supplied reason", async () => {
    await processor.process("evt-return", "ReturnRejected", {
      returnId: "return-1",
      orderId: "order-1",
      orderNumber: "QC-001",
      recipientEmail: "buyer@example.com",
      reason: "Item is outside the return window"
    });

    expect(emailDelivery.send.mock.calls[0][0].text).toContain(
      "Item is outside the return window"
    );
  });

  it("does not resend an already delivered event", async () => {
    repository.claim.mockResolvedValue("SENT");

    await expect(
      processor.process("evt-3", "ReturnApproved", {
        returnId: "return-3",
        orderId: "order-3",
        recipientEmail: "buyer@example.com"
      })
    ).resolves.toBe("DUPLICATE");

    expect(emailDelivery.send).not.toHaveBeenCalled();
  });

  it("ignores unrelated domain events without requiring notification fields", async () => {
    await expect(
      processor.process("evt-4", "ProductCreated", { productId: "product-4" })
    ).resolves.toBe("IGNORED");

    expect(repository.claim).not.toHaveBeenCalled();
    expect(emailDelivery.send).not.toHaveBeenCalled();
  });

  it("marks failed SMTP delivery and propagates the error for retry", async () => {
    emailDelivery.send.mockRejectedValue(new Error("SMTP unavailable"));

    await expect(
      processor.process("evt-5", "UserEmailVerified", {
        recipientEmail: "buyer@example.com",
        firstName: "Ada"
      })
    ).rejects.toThrow("SMTP unavailable");

    expect(repository.markFailed).toHaveBeenCalledWith(
      "evt-5",
      "UserEmailVerified",
      "SMTP unavailable"
    );
  });
});
