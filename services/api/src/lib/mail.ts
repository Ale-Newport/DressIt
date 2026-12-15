import type { Config } from '../config.ts';
import { unavailable } from './errors.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export const mailConfigured = (cfg: Pick<Config, 'MAIL_URL' | 'MAIL_FROM'>) => !!(cfg.MAIL_URL && cfg.MAIL_FROM);

/**
 * Sends a plain-text email through MAIL_URL. In the cloud that is http://mail.internal: the Worker hands it to
 * Cloudflare Email Service (`send_email` binding), so the container holds no mail credential.
 */
export async function sendMail(cfg: Pick<Config, 'MAIL_URL' | 'MAIL_FROM'>, mail: Mail, fetcher: typeof fetch = fetch): Promise<void> {
  if (!mailConfigured(cfg)) throw unavailable('El envío de correos no está configurado.');
  const res = await fetcher(cfg.MAIL_URL!, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ from: cfg.MAIL_FROM, ...mail }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw unavailable(`No se ha podido enviar el correo (${res.status}).`);
}
