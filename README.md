# Notification Service

Notification Service consumes durable events from the `quantumcart.events` topic exchange, sends QuantumCart-branded email through SMTP, and records each delivery in its own MySQL database.

## Setup

Copy `.env.example` to `.env`, configure MySQL, RabbitMQ, and SMTP, then run:

```sh
npm install
npm run migrate
npm run build
npm start
```

`/health` reports process readiness. SMTP failures are retried asynchronously; after the configured retry count, messages go to the durable `quantumcart.notifications.dead` queue.

Configure the same `RABBITMQ_URL` and `RABBITMQ_EXCHANGE` in Identity, Order, and Payment Services. Start Notification Service before enabling those publishers for the first time so its durable queue is bound before events are emitted.

Identity commits `UserDeletionRequested` to its outbox before downstream cleanup and permanent identity-row removal. The email delivery remains asynchronous and does not block deletion.

## Replaying a dead-lettered event

After restoring database and SMTP connectivity, replay a **copy** of the original message to the configured event exchange with its original `messageId`, event `type`, event-type routing key (for example, `PaymentSucceeded`), and body. Reset `x-notification-attempt` to `0` for a fresh retry budget. Leave the source message in `quantumcart.notifications.dead`; do not acknowledge or purge it as part of replay. A prior `DEAD_LETTER` history row can be claimed again, while a `SENT` row remains idempotently suppressed.

## Notification event contracts

Supported events are `UserEmailVerified`, `UserStatusChanged`, `UserDeletionRequested`, `OrderConfirmed`, `OrderCancelled`, `OrderDeliveryStatusChanged`, `PaymentSucceeded`, `PaymentFailed`, `RefundInitiated`, `RefundCompleted`, `ReturnRequested`, `ReturnApproved`, and `ReturnRejected`.

Every supported event uses a RabbitMQ `messageId` as its idempotency key and includes `recipientEmail`. `recipientName` is optional. Order events also include `orderId` and `orderNumber`. `OrderConfirmed` includes `subtotal`, `discount`, `shippingCharges`, `total`, `paymentMethod`, `currency`, `items` (`productName`, `sku`, `quantity`, `unitPrice`, `lineTotal`) and delivery details; the service creates and attaches the PDF invoice. The current order pricing workflow has no discount or shipping charges, so the order event reports both as zero. `PaymentSucceeded` and `PaymentFailed` can include the same `orderDetails` snapshot for complete payment emails. Cancellation events include `reason`. Delivery events include `deliveryStatus`. Payment/refund events include `amount` and `currency`; returns include `returnId`, `orderId`, and optionally `reason`.

Order events carry a predecessor event ID after the first event for that order. `RefundCompleted` carries the `RefundInitiated` event ID. The consumer sends a dependent email only after its predecessor is recorded as `SENT`; pending predecessors are retried without consuming the delivery retry budget, and a dead-lettered predecessor sends the dependent message to the DLQ as well. Order and Payment outbox publishers use a durable sequence number and do not publish later events for an aggregate while an earlier event remains unpublished.

Apply the Order and Payment Service migrations before deploying these publisher queries: run `npm run migrate` from `services/order-service` and `services/payment-service`.

The current application has no return-request domain flow. The service accepts the documented return event contracts when a return publisher is added; no return publisher or workflow is introduced here.

## Environment

Required values are `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `RABBITMQ_URL`, `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASSWORD`. `DB_PORT`, `PORT`, SMTP port/security/from fields, exchange/queue names, retry delay/count, connection limit, and `QUANTUMCART_CUSTOMER_URL` have defaults documented in `.env.example`.
