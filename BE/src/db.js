import mysql from 'mysql2/promise';
import { config } from './config.js';
import { logger } from './lib/logger.js';

if (config.nodeEnv === 'test' && !/_test$/.test(config.db.database)) {
  throw new Error(`Từ chối kết nối: NODE_ENV=test nhưng DB_NAME="${config.db.database}" không kết thúc bằng "_test"`);
}

export const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  timezone: 'Z',
  decimalNumbers: true,
  charset: 'utf8mb4',
});

pool.pool.on('connection', (c) => c.query("SET time_zone = '+00:00'"));

export async function query(sql, params = [], conn = pool) {
  const [rows] = await conn.query(sql, params);
  return rows;
}

export const reportQuery = (sql, params = []) => query(sql.replace(/^\s*SELECT/i, `SELECT /*+ MAX_EXECUTION_TIME(${config.reportTimeoutMs}) */`), params);

export async function drain(sql, params = [], batch = 5000) {
  let n;
  do n = (await query(`${sql} LIMIT ${batch}`, params)).affectedRows;
  while (n === batch);
}

export async function withTx(fn) {
  for (let attempt = 1; ; attempt++) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await fn(conn);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback().catch(() => {});
      if (err.errno !== 1213 || attempt >= 3) throw err;
    } finally {
      conn.release();
    }
  }
}

export async function withNamedLock(name, fn, waitSec = 0) {
  const conn = await pool.getConnection();
  try {
    const [[{ got }]] = await conn.query('SELECT GET_LOCK(?, ?) AS got', [name.slice(0, 64), waitSec]);
    if (got !== 1) return null;
    try {
      return await fn(conn);
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [name.slice(0, 64)]).catch((err) => logger.warn({ err, name }, 'không nhả được khóa'));
    }
  } finally {
    conn.release();
  }
}
