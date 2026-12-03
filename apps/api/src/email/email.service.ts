import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ApiEnv } from '@hiremind/shared';
import nodemailer, { type Transporter } from 'nodemailer';
import { API_ENV } from '../config.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Correo detrás de una interfaz: SMTP (Mailpit en local) o en memoria en los tests. */
export abstract class EmailService {
  abstract send(message: EmailMessage): Promise<void>;
}

@Injectable()
export class SmtpEmailService extends EmailService implements OnModuleDestroy {
  private readonly transport: Transporter;
  private readonly from: string;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    super();
    this.from = env.EMAIL_FROM;
    this.transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      // Fuera de local, STARTTLS obligatorio si el puerto no es TLS directo.
      requireTLS: env.NODE_ENV === 'production' && !env.SMTP_SECURE,
      ...(env.SMTP_USER === undefined
        ? {}
        : { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? '' } }),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      // Nada de registrar el contenido del correo (lleva PII y links de acceso).
      logger: false,
      debug: false,
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      // Sin seguimiento: ni pixeles ni links reescritos.
      disableUrlAccess: true,
      disableFileAccess: true,
    });
  }

  onModuleDestroy(): void {
    this.transport.close();
  }
}

/** Buzón en memoria para tests: guarda los mensajes enviados. */
export class MemoryEmailService extends EmailService {
  readonly sent: EmailMessage[] = [];
  failNext = false;

  send(message: EmailMessage): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('SMTP unavailable'));
    }
    this.sent.push(message);
    return Promise.resolve();
  }

  /** Último mensaje enviado a `to`. */
  lastTo(to: string): EmailMessage | undefined {
    return this.sent.filter((m) => m.to === to).at(-1);
  }
}
