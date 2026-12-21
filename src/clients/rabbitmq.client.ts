import amqp, {
  ChannelModel,
  ConfirmChannel,
  ConsumeMessage
} from "amqplib";
import { env } from "../config/env";
import {
  NotificationBusyError,
  NotificationPrerequisiteFailedError,
  NotificationProcessor
} from "../services/notification-processor.service";

const RETRY_EXCHANGE = "quantumcart.notifications.retry";
const RETRY_QUEUE = "quantumcart.notifications.retry";
const DEAD_EXCHANGE = "quantumcart.notifications.dead";
const DEAD_QUEUE = "quantumcart.notifications.dead";
const RETRY_ROUTING_KEY = "notification.retry";
const DEAD_ROUTING_KEY = "notification.dead";

const delay = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export class NotificationConsumer {
  private running = false;
  private connection: ChannelModel | null = null;
  private channel: ConfirmChannel | null = null;

  constructor(private readonly processor: NotificationProcessor) {}

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    while (this.running) {
      try {
        await this.consumeUntilDisconnected();
      } catch (error) {
        if (this.running) {
          console.error("Notification consumer connection failed:", error);
        }
      }
      if (this.running) await delay(5_000);
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    const channel = this.channel;
    const connection = this.connection;
    this.channel = null;
    this.connection = null;
    await channel?.close();
    await connection?.close();
  }

  private async consumeUntilDisconnected(): Promise<void> {
    const connection = await amqp.connect(env.rabbitmqUrl);
    this.connection = connection;
    connection.on("error", (error) => {
      console.error("Notification RabbitMQ connection error:", error);
    });

    const channel = await connection.createConfirmChannel();
    this.channel = channel;
    await this.configureTopology(channel);
    await channel.prefetch(1);
    await channel.consume(env.rabbitmqQueue, (message) => {
      if (message) void this.handleMessage(channel, message);
    });

    console.log(`Notification consumer listening on ${env.rabbitmqQueue}`);
    await new Promise<void>((resolve) => {
      connection.once("close", resolve);
      channel.once("close", resolve);
    });
    if (this.connection === connection) {
      this.connection = null;
      this.channel = null;
    }
  }

  private async configureTopology(channel: ConfirmChannel): Promise<void> {
    await channel.assertExchange(env.rabbitmqExchange, "topic", { durable: true });
    await channel.assertExchange(RETRY_EXCHANGE, "direct", { durable: true });
    await channel.assertExchange(DEAD_EXCHANGE, "direct", { durable: true });
    await channel.assertQueue(env.rabbitmqQueue, { durable: true });
    await channel.assertQueue(RETRY_QUEUE, {
      durable: true,
      arguments: {
        "x-message-ttl": env.retryDelayMs,
        "x-dead-letter-exchange": env.rabbitmqExchange,
        "x-dead-letter-routing-key": RETRY_ROUTING_KEY
      }
    });
    await channel.assertQueue(DEAD_QUEUE, { durable: true });
    await channel.bindQueue(env.rabbitmqQueue, env.rabbitmqExchange, "#");
    await channel.bindQueue(RETRY_QUEUE, RETRY_EXCHANGE, RETRY_ROUTING_KEY);
    await channel.bindQueue(DEAD_QUEUE, DEAD_EXCHANGE, DEAD_ROUTING_KEY);
  }

  private async handleMessage(
    channel: ConfirmChannel,
    message: ConsumeMessage
  ): Promise<void> {
    let payload: unknown;
    let eventType = message.properties.type || message.fields.routingKey;
    let eventId = message.properties.messageId || "";
    try {
      payload = JSON.parse(message.content.toString("utf8")) as unknown;
      if (
        !eventId &&
        payload !== null &&
        typeof payload === "object" &&
        "eventId" in payload &&
        typeof payload.eventId === "string"
      ) {
        eventId = payload.eventId;
      }
      if (!eventType.trim()) throw new Error("RabbitMQ event type is missing");
      if (!eventId.trim()) throw new Error("RabbitMQ event messageId is missing");
      await this.processor.process(eventId, eventType, payload);
      channel.ack(message);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      const attempt = Number(message.properties.headers?.["x-notification-attempt"] ?? 0);
      const deliveryBusy = error instanceof NotificationBusyError;
      const prerequisiteFailed =
        error instanceof NotificationPrerequisiteFailedError;
      try {
        if (!prerequisiteFailed && (deliveryBusy || attempt < env.maxRetries)) {
          channel.publish(
            RETRY_EXCHANGE,
            RETRY_ROUTING_KEY,
            message.content,
            {
              persistent: true,
              contentType: "application/json",
              messageId: eventId || undefined,
              type: eventType || undefined,
              headers: {
                ...message.properties.headers,
                "x-notification-attempt": deliveryBusy ? attempt : attempt + 1
              }
            }
          );
          await channel.waitForConfirms();
        } else {
          channel.publish(DEAD_EXCHANGE, DEAD_ROUTING_KEY, message.content, {
            persistent: true,
            contentType: "application/json",
            messageId: eventId || undefined,
            type: eventType || undefined,
            headers: {
              ...message.properties.headers,
              "x-notification-attempt": attempt,
              "x-notification-error": messageText.slice(0, 1000)
            }
          });
          await channel.waitForConfirms();
          try {
            await this.processor.markDeadLetter(
              eventId,
              eventType,
              payload,
              messageText
            );
          } catch (historyError) {
            console.error(
              "Could not update notification history for dead-lettered event:",
              historyError
            );
          }
          console.error(
            `Notification event dead-lettered after ${attempt} retries: ${eventType} (${eventId})`,
            error
          );
        }
        channel.ack(message);
      } catch (publishError) {
        console.error("Failed to route notification event for retry:", publishError);
        channel.nack(message, false, true);
      }
    }
  }
}
