import nodemailer, { Transporter } from "nodemailer";
import { env } from "../config/env";

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: EmailAttachment[];
}

export interface EmailDeliveryResult {
  messageId: string | null;
}

export class EmailDeliveryService {
  private readonly transporter: Transporter;

  constructor(transporter?: Transporter) {
    this.transporter =
      transporter ??
      nodemailer.createTransport({
        host: env.smtp.host,
        port: env.smtp.port,
        secure: env.smtp.secure,
        auth: {
          user: env.smtp.user,
          pass: env.smtp.password
        }
      });
  }

  async send(email: OutgoingEmail): Promise<EmailDeliveryResult> {
    const result = await this.transporter.sendMail({
      from: `"${env.smtp.fromName}" <${env.smtp.fromEmail}>`,
      to: email.to,
      subject: email.subject,
      html: email.html,
      text: email.text,
      attachments: email.attachments
    });
    return { messageId: result.messageId ?? null };
  }

  async verify(): Promise<void> {
    await this.transporter.verify();
  }
}
