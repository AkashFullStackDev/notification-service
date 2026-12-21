import { env } from "../config/env";
import {
  EmailDeliveryService,
  OutgoingEmail
} from "./email-delivery.service";
import {
  EmailTemplate,
  renderEmailTemplate
} from "./email-template.service";
import {
  generateInvoicePdf,
  InvoiceOrder
} from "./invoice-pdf.service";
import {
  NotificationRepository
} from "../repositories/notification.repository";

type JsonRecord = Record<string, unknown>;

export class NotificationBusyError extends Error {
  constructor() {
    super("Notification delivery is already in progress");
    this.name = "NotificationBusyError";
  }
}

export class NotificationPrerequisiteFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotificationPrerequisiteFailedError";
  }
}

interface NotificationContent {
  type: string;
  recipientEmail: string;
  content: EmailTemplate;
  attachment?: OutgoingEmail["attachments"];
}

const asRecord = (value: unknown): JsonRecord | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;

const requiredString = (value: unknown, field: string): string => {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Notification event requires ${field}`);
  }
  return value.trim();
};

const optionalString = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const numeric = (value: unknown, field: string): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Notification event requires numeric ${field}`);
  }
  return parsed;
};

const recipient = (payload: JsonRecord): string =>
  requiredString(payload.recipientEmail, "recipientEmail");

const name = (payload: JsonRecord): string =>
  optionalString(payload.recipientName) ||
  optionalString(payload.firstName) ||
  "there";

const formatMoney = (value: unknown, currency: unknown = "INR"): string =>
  `${optionalString(currency) || "INR"} ${numeric(value, "amount").toFixed(2)}`;

const orderNumber = (payload: JsonRecord): string =>
  optionalString(payload.orderNumber) || requiredString(payload.orderId, "orderId");

const orderUrl = (orderId: string): string =>
  `${env.customerFrontendUrl}/orders?orderId=${encodeURIComponent(orderId)}`;

const buildOrderInvoice = (payload: JsonRecord): InvoiceOrder => {
  const items = payload.items;
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Order confirmation event requires order items");
  }
  const invoiceItems = items.map((item, index) => {
    const row = asRecord(item);
    if (!row) throw new Error(`Order item ${index + 1} is invalid`);
    return {
      productName: requiredString(row.productName, `items[${index}].productName`),
      sku: optionalString(row.sku),
      quantity: numeric(row.quantity, `items[${index}].quantity`),
      unitPrice: numeric(row.unitPrice, `items[${index}].unitPrice`),
      lineTotal: numeric(row.lineTotal, `items[${index}].lineTotal`)
    };
  });
  return {
    orderNumber: orderNumber(payload),
    orderId: optionalString(payload.orderId),
    createdAt: typeof payload.createdAt === "string" ? payload.createdAt : undefined,
    subtotal: numeric(payload.subtotal, "subtotal"),
    discount: numeric(payload.discount ?? 0, "discount"),
    shippingCharges: numeric(payload.shippingCharges ?? 0, "shippingCharges"),
    total: numeric(payload.total, "total"),
    paymentMethod: optionalString(payload.paymentMethod),
    currency: optionalString(payload.currency) || "INR",
    items: invoiceItems,
    deliveryAddress: optionalString(payload.deliveryAddress) || null,
    receiverName: optionalString(payload.receiverName) || null
  };
};

const createContent = (eventType: string, payload: JsonRecord): NotificationContent | null => {
  const supportedEvents = new Set([
    "UserEmailVerified",
    "UserStatusChanged",
    "UserDeletionRequested",
    "OrderPlaced",
    "OrderConfirmed",
    "OrderCancelled",
    "OrderDeliveryStatusChanged",
    "PaymentSucceeded",
    "PaymentFailed",
    "RefundInitiated",
    "RefundCompleted",
    "ReturnRequested",
    "ReturnApproved",
    "ReturnRejected"
  ]);
  if (!supportedEvents.has(eventType)) return null;
  if (
    eventType === "OrderDeliveryStatusChanged" &&
    payload.deliveryStatus !== "SHIPPED" &&
    payload.deliveryStatus !== "DELIVERED"
  ) {
    return null;
  }

  const to = recipient(payload);
  const recipientName = name(payload);
  const orderId = optionalString(payload.orderId);
  const needsOrderNumber = [
    "OrderPlaced",
    "OrderConfirmed",
    "OrderCancelled",
    "OrderDeliveryStatusChanged",
    "PaymentSucceeded",
    "PaymentFailed",
    "RefundInitiated",
    "RefundCompleted",
    "ReturnRequested",
    "ReturnApproved",
    "ReturnRejected"
  ].includes(eventType);
  const orderDetails = asRecord(payload.orderDetails);
  const orderPayload = orderDetails ? { ...payload, ...orderDetails } : payload;
  const orderNo = needsOrderNumber ? orderNumber(orderPayload) : "";
  const cta = orderId
    ? { label: "View your order", url: orderUrl(orderId) }
    : { label: "Visit QuantumCart", url: env.customerFrontendUrl };
  let template: Parameters<typeof renderEmailTemplate>[0];
  let type = eventType;
  let attachment: OutgoingEmail["attachments"];

  switch (eventType) {
    case "UserEmailVerified":
      template = {
        recipientName,
        title: "Welcome to QuantumCart",
        message: "Your email is verified and your account is ready. We're glad you're here.",
        cta: { label: "Start shopping", url: env.customerFrontendUrl },
        preheader: "Your QuantumCart account is ready."
      };
      break;
    case "UserStatusChanged": {
      const status = requiredString(payload.status, "status").toUpperCase();
      if (status === "ACTIVE") {
        template = {
          recipientName,
          title: "Your account is active",
          message: "Your QuantumCart account has been activated. You can sign in and continue shopping.",
          cta: { label: "Sign in", url: `${env.customerFrontendUrl}/login` }
        };
      } else if (status === "BLOCKED" || status === "INACTIVE") {
        template = {
          recipientName,
          title: "Your account has been deactivated",
          message: "Your QuantumCart account is currently deactivated. Contact our support team if you think this is a mistake."
        };
      } else {
        return null;
      }
      break;
    }
    case "UserDeletionRequested":
      template = {
        recipientName,
        title: "Your account deletion is being processed",
        message: "We've received your request to delete your QuantumCart account. Account data removal is being processed."
      };
      break;
    case "OrderPlaced": {
      const invoice = buildOrderInvoice(payload);
      type = "OrderPlaced";
      const currency = invoice.currency || "INR";
      const rows = invoice.items.map((item) => [
        item.productName,
        String(item.quantity),
        formatMoney(item.unitPrice, currency),
        formatMoney(item.lineTotal, currency)
      ] as [string, string, string, string]);
      template = {
        recipientName,
        title: `Order ${invoice.orderNumber} placed`,
        message: "We received your order and are waiting for payment confirmation. We'll email you again once it's confirmed.",
        itemRows: rows,
        details: [
          ["Order number", invoice.orderNumber],
          ["Subtotal", formatMoney(invoice.subtotal, currency)],
          ["Discount", formatMoney(invoice.discount, currency)],
          ["Shipping charges", formatMoney(invoice.shippingCharges, currency)],
          ["Order total", formatMoney(invoice.total, currency)],
          ...(optionalString(payload.deliveryAddress)
            ? [["Delivery address", optionalString(payload.deliveryAddress)] as [string, string]]
            : [])
        ],
        cta,
        preheader: `Order ${invoice.orderNumber} was placed.`
      };
      break;
    }
    case "OrderConfirmed": {
      const invoice = buildOrderInvoice(payload);
      type = "OrderConfirmed";
      const currency = invoice.currency || "INR";
      const rows = invoice.items.map((item) => [
        item.productName,
        String(item.quantity),
        formatMoney(item.unitPrice, currency),
        formatMoney(item.lineTotal, currency)
      ] as [string, string, string, string]);
      template = {
        recipientName,
        title: `Order ${invoice.orderNumber} confirmed`,
        message: "Your payment is confirmed and we're preparing your order. Your invoice is attached.",
        itemRows: rows,
        details: [
          ["Order number", invoice.orderNumber],
          ["Subtotal", formatMoney(invoice.subtotal, currency)],
          ["Discount", formatMoney(invoice.discount, currency)],
          ["Shipping charges", formatMoney(invoice.shippingCharges, currency)],
          ["Grand total", formatMoney(invoice.total, currency)],
          ["Payment method", invoice.paymentMethod || "Not available"],
          ...(optionalString(payload.deliveryAddress)
            ? [["Delivery address", optionalString(payload.deliveryAddress)] as [string, string]]
            : [])
        ],
        cta,
        preheader: `Order ${invoice.orderNumber} is confirmed.`
      };
      attachment = [{
        filename: `invoice-${invoice.orderNumber}.pdf`,
        content: generateInvoicePdf(invoice),
        contentType: "application/pdf"
      }];
      break;
    }
    case "OrderCancelled": {
      const details: [string, string][] = [
        ["Order number", orderNo]
      ];
      if (optionalString(payload.reason)) {
        details.push(["Reason", optionalString(payload.reason)]);
      }
      if (payload.total !== undefined && payload.total !== null && payload.total !== "") {
        details.push(["Order total", formatMoney(payload.total, payload.currency)]);
      }
      if (optionalString(payload.deliveryAddress)) {
        details.push(["Delivery address", optionalString(payload.deliveryAddress)]);
      }
      const items = Array.isArray(payload.items)
        ? payload.items
            .map((item) => asRecord(item))
            .filter((item): item is JsonRecord => item !== null)
            .map((item) => [
              optionalString(item.productName) || "Item",
              String(numeric(item.quantity, "items.quantity")),
              formatMoney(item.unitPrice, payload.currency),
              formatMoney(item.lineTotal, payload.currency)
            ] as [string, string, string, string])
        : undefined;
      template = {
        recipientName,
        title: `Order ${orderNo} cancelled`,
        message: "Your order has been cancelled.",
        details,
        ...(items && items.length > 0 ? { itemRows: items } : {}),
        cta
      };
      break;
    }
    case "OrderDeliveryStatusChanged": {
      const status = requiredString(payload.deliveryStatus, "deliveryStatus").toUpperCase();
      if (status !== "SHIPPED" && status !== "DELIVERED") return null;
      template = {
        recipientName,
        title: status === "SHIPPED" ? `Order ${orderNo} is on its way` : `Order ${orderNo} has been delivered`,
        message: status === "SHIPPED"
          ? "Good news - your QuantumCart order has been shipped."
          : "Your QuantumCart order has been marked as delivered.",
        details: [
          ["Order number", orderNo],
          ["Delivery status", status]
        ],
        cta
      };
      break;
    }
    case "PaymentSucceeded":
    case "PaymentFailed": {
      const succeeded = eventType === "PaymentSucceeded";
      const invoice = orderDetails
        ? buildOrderInvoice(orderPayload)
        : null;
      template = {
        recipientName,
        title: succeeded ? `Payment received for order ${orderNo}` : `Payment failed for order ${orderNo}`,
        message: succeeded
          ? "We've received your payment. Thank you for your purchase."
          : "We couldn't complete your payment. Please review the payment details and try again.",
        ...(invoice
          ? {
                itemRows: invoice.items.map((item) => [
                  item.productName,
                  String(item.quantity),
                  formatMoney(item.unitPrice, invoice.currency),
                  formatMoney(item.lineTotal, invoice.currency)
                ] as [string, string, string, string]),
                details: [
                  ["Order number", invoice.orderNumber],
                  ["Subtotal", formatMoney(invoice.subtotal, invoice.currency)],
                  ["Discount", formatMoney(invoice.discount, invoice.currency)],
                  ["Shipping charges", formatMoney(invoice.shippingCharges, invoice.currency)],
                  ["Grand total", formatMoney(invoice.total, invoice.currency)],
                  ["Payment method", invoice.paymentMethod],
                  ...(!succeeded && optionalString(payload.failureReason)
                    ? [["Reason", optionalString(payload.failureReason)] as [string, string]]
                    : [])
                ]
            }
          : {
                details: [
                  ["Order number", orderNo],
                  ["Amount", formatMoney(payload.amount, payload.currency)],
                  ...(optionalString(payload.paymentMethod)
                    ? [["Payment method", optionalString(payload.paymentMethod)] as [string, string]]
                    : []),
                  ...(!succeeded && optionalString(payload.failureReason)
                    ? [["Reason", optionalString(payload.failureReason)] as [string, string]]
                    : [])
                ]
            }),
        cta
      };
      break;
    }
    case "RefundInitiated":
    case "RefundCompleted": {
      const completed = eventType === "RefundCompleted";
      template = {
        recipientName,
        title: completed ? `Refund completed for order ${orderNo}` : `Refund initiated for order ${orderNo}`,
        message: completed
          ? "Your refund has been completed. The time it takes to appear depends on your payment provider."
          : "We've started processing your refund.",
        details: [
          ["Order number", orderNo],
          ["Refund amount", formatMoney(payload.amount, payload.currency)],
          ...(optionalString(payload.reason)
            ? [["Reason", optionalString(payload.reason)] as [string, string]]
            : [])
        ],
        cta
      };
      break;
    }
    case "ReturnRequested":
    case "ReturnApproved":
    case "ReturnRejected": {
      const returnId = requiredString(payload.returnId, "returnId");
      const requested = eventType === "ReturnRequested";
      const approved = eventType === "ReturnApproved";
      template = {
        recipientName,
        title: requested
          ? `Return request received for order ${orderNo}`
          : approved
            ? `Return approved for order ${orderNo}`
            : `Return request update for order ${orderNo}`,
        message: requested
          ? "We've received your return request and will review it shortly."
          : approved
            ? "Your return request has been approved. We'll share the next steps soon."
            : "Your return request was not approved.",
        details: [
          ["Order number", orderNo],
          ["Return reference", returnId],
          ...(!approved && optionalString(payload.reason)
            ? [["Reason", optionalString(payload.reason)] as [string, string]]
            : [])
        ],
        cta
      };
      break;
    }
    default:
      return null;
  }

  return {
    type,
    recipientEmail: to,
    content: renderEmailTemplate(template),
    attachment
  };
};

export class NotificationProcessor {
  constructor(
    private readonly repository: Pick<
      NotificationRepository,
      "claim" | "getStatus" | "markSent" | "markFailed" | "markDeadLetter"
    >,
    private readonly emailDelivery: Pick<EmailDeliveryService, "send">
  ) {}

  async process(
    eventId: string,
    eventType: string,
    payload: unknown
  ): Promise<"SENT" | "DUPLICATE" | "IGNORED"> {
    if (!eventId.trim()) throw new Error("Notification event messageId is missing");
    const record = asRecord(payload);
    if (!record) throw new Error("Notification event payload must be an object");

    const notification = createContent(eventType, record);
    if (!notification) return "IGNORED";

    const previousEventId = optionalString(record.previousEventId);
    const previousEventType = optionalString(record.previousEventType);
    if (previousEventId || previousEventType) {
      if (!previousEventId || !previousEventType) {
        throw new Error("Notification predecessor requires both event ID and type");
      }
      const previousStatus = await this.repository.getStatus(
        previousEventId,
        previousEventType
      );
      if (previousStatus === "DEAD_LETTER") {
        throw new NotificationPrerequisiteFailedError(
          `Preceding notification is dead-lettered: ${previousEventType} (${previousEventId})`
        );
      }
      if (previousStatus !== "SENT") {
        throw new NotificationBusyError();
      }
    }

    const claim = await this.repository.claim(
      eventId,
      notification.type,
      notification.recipientEmail
    );
    if (claim === "SENT") return "DUPLICATE";
    if (claim === "BUSY") throw new NotificationBusyError();

    try {
      const result = await this.emailDelivery.send({
        to: notification.recipientEmail,
        ...notification.content,
        attachments: notification.attachment
      });
      await this.repository.markSent(eventId, notification.type, result.messageId);
      return "SENT";
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.repository.markFailed(eventId, notification.type, message);
      throw error;
    }
  }

  async markDeadLetter(
    eventId: string,
    eventType: string,
    payload: unknown,
    error: string
  ): Promise<void> {
    const record = asRecord(payload);
    if (!record) return;
    const notification = createContent(eventType, record);
    if (!notification) return;
    await this.repository.markDeadLetter(
      eventId,
      notification.type,
      notification.recipientEmail,
      error
    );
  }
}
