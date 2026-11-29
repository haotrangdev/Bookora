import nodemailer from 'nodemailer';
import PQueue from 'p-queue';
import { config } from '../config.js';
import { query } from '../db.js';
import { uuid } from '../utils/security.js';
import { getInt, getList } from './params.js';
import { logger } from './logger.js';

const transporter =
  config.smtp.host && config.nodeEnv !== 'test'
    ? nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
        pool: true,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      })
    : null;

export async function enqueueEmail(conn, { dedupeKey, to, subject, body }) {
  if (!to || /\.invalid$/i.test(to)) return;
  await query(`INSERT IGNORE INTO EmailOutbox (emailId, dedupeKey, toEmail, subject, body) VALUES (?,?,?,?,?)`, [uuid(), dedupeKey, to, subject, body], conn);
}

const isSuppressed = (to) => config.smtp.suppressDomains.includes(to.split('@').pop().toLowerCase());

async function deliver(mail) {
  if (!transporter || isSuppressed(mail.toEmail)) {
    if (config.nodeEnv !== 'test') logger.info({ scope: 'mail:dev', to: mail.toEmail, subject: mail.subject, body: mail.body }, 'mail dev');
    return;
  }
  await transporter.sendMail({ from: config.smtp.from, to: mail.toEmail, subject: mail.subject, text: mail.body });
}

export async function processOutbox(limit = 20) {
  const maxRetries = await getInt('RETRY_MAX_ATTEMPTS');
  const backoff = (await getList('RETRY_BACKOFF_MINUTES')).map(Number);
  const due = await query(
    `SELECT emailId, toEmail, subject, body, attempts FROM EmailOutbox WHERE status='PENDING' AND nextAttemptAt <= NOW() ORDER BY createdAt LIMIT ?`,
    [limit],
  );
  const send = async (mail) => {
    const claim = await query(
      `UPDATE EmailOutbox SET nextAttemptAt = NOW() + INTERVAL 5 MINUTE
       WHERE emailId=? AND status='PENDING' AND nextAttemptAt <= NOW()`,
      [mail.emailId],
    );
    if (claim.affectedRows !== 1) return;
    try {
      await deliver(mail);
      await query(`UPDATE EmailOutbox SET status='SENT', sentAt=NOW(), attempts=attempts+1 WHERE emailId=?`, [mail.emailId]);
    } catch (err) {
      const attempts = mail.attempts + 1;
      if (attempts > maxRetries) {
        await query(`UPDATE EmailOutbox SET status='FAILED', attempts=?, lastError=? WHERE emailId=?`, [
          attempts,
          String(err.message).slice(0, 500),
          mail.emailId,
        ]);
      } else {
        const wait = backoff[Math.min(attempts - 1, backoff.length - 1)] ?? 15;
        await query(`UPDATE EmailOutbox SET attempts=?, lastError=?, nextAttemptAt = NOW() + INTERVAL ? MINUTE WHERE emailId=?`, [
          attempts,
          String(err.message).slice(0, 500),
          wait,
          mail.emailId,
        ]);
      }
    }
  };
  await new PQueue({ concurrency: 5 }).addAll(due.map((mail) => () => send(mail)));
}
