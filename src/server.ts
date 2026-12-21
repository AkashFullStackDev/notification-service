import { createServer } from "node:http";
import pool from "./config/database";
import { env } from "./config/env";
import { NotificationConsumer } from "./clients/rabbitmq.client";
import { EmailDeliveryService } from "./services/email-delivery.service";
import { NotificationProcessor } from "./services/notification-processor.service";
import { NotificationRepository } from "./repositories/notification.repository";

const emailDelivery = new EmailDeliveryService();
const processor = new NotificationProcessor(
  new NotificationRepository(),
  emailDelivery
);
const consumer = new NotificationConsumer(processor);

const healthServer = createServer((request, response) => {
  if (request.url !== "/health") {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({
    success: true,
    data: { service: "notification-service", status: "UP" }
  }));
});

const shutdown = async (): Promise<void> => {
  healthServer.close();
  await consumer.stop();
  await pool.end();
  process.exit(0);
};

healthServer.listen(env.port, () => {
  console.log(`Notification Service health endpoint listening on ${env.port}`);
});

void emailDelivery.verify().then(() => {
  console.log("SMTP connection verified");
}).catch((error: unknown) => {
  console.error("SMTP verification failed; deliveries will retry:", error);
});

void consumer.start();

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
