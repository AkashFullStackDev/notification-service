import dotenv from "dotenv";

dotenv.config({ quiet: true });

const required = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
};

const positiveInteger = (name: string, fallback: number): number => {
  const value = process.env[name];
  if (!value?.trim()) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
};

const smtpPort = positiveInteger("SMTP_PORT", 587);

export const env = {
  port: positiveInteger("PORT", 8010),
  db: {
    host: required("DB_HOST"),
    port: positiveInteger("DB_PORT", 3306),
    name: required("DB_NAME"),
    user: required("DB_USER"),
    password: process.env.DB_PASSWORD ?? "",
    connectionLimit: positiveInteger("DB_CONNECTION_LIMIT", 10)
  },
  rabbitmqUrl: required("RABBITMQ_URL"),
  rabbitmqExchange: process.env.RABBITMQ_EXCHANGE?.trim() || "quantumcart.events",
  rabbitmqQueue: process.env.RABBITMQ_QUEUE?.trim() || "quantumcart.notifications",
  retryDelayMs: positiveInteger("RABBITMQ_RETRY_DELAY_MS", 30_000),
  maxRetries: positiveInteger("RABBITMQ_MAX_RETRIES", 3),
  smtp: {
    host: required("SMTP_HOST"),
    port: smtpPort,
    secure: process.env.SMTP_SECURE === "true",
    user: required("SMTP_USER"),
    password: required("SMTP_PASSWORD"),
    fromEmail: process.env.SMTP_FROM_EMAIL?.trim() || required("SMTP_USER"),
    fromName: process.env.SMTP_FROM_NAME?.trim() || "QuantumCart"
  },
  customerFrontendUrl: (
    process.env.QUANTUMCART_CUSTOMER_URL?.trim() || "http://localhost:4201"
  ).replace(/\/+$/, "")
};
