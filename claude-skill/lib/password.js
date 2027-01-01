import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
const run = (pw, salt) => new Promise((ok, no) => scrypt(pw.normalize('NFKC'), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 2 ** 26 }, (e, k) => (e ? no(e) : ok(k))));
export const sha = (s) => createHash('sha256').update(s).digest('hex');
export async function hashPassword(pw) { const salt = randomBytes(16); return `${salt.toString('hex')}:${(await run(pw, salt)).toString('hex')}`; }
export async function checkPassword(pw, saved) { const [s, h] = saved.split(':'); return timingSafeEqual(await run(pw, Buffer.from(s, 'hex')), Buffer.from(h, 'hex')); }
