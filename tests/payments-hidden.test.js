'use strict';
/** Payments hidden (PAYMENTS not 'on', the default): no Pricing, Promote or My orders, and Business listings publish for free. */
process.env.NODE_ENV = 'test';
delete process.env.PAYMENTS;
process.env.PHOTOS_ENABLED = 'false';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_unit_secret';
process.env.MANUAL_PAYMENT_INSTRUCTIONS = 'Send Mobile Money to 024 000 0000 (CampusFind).';
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-campusfind';
process.env.FIREBASE_PROJECT_ID = process.env.GCLOUD_PROJECT;
process.env.FIREBASE_STORAGE_BUCKET = process.env.FIREBASE_STORAGE_BUCKET || `${process.env.GCLOUD_PROJECT}.appspot.com`;
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
process.env.FIREBASE_STORAGE_EMULATOR_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';
process.env.ADMIN_EMAIL = 'hide-root@campus.test';
process.env.ADMIN_PASSWORD = 'Quartz-Lantern-Meadow-63';
process.env.GLOBAL_LIMIT_PER_MIN = '100000';
process.env.REGISTER_LIMIT_PER_HOUR = '500';
process.env.LOGIN_LIMIT_PER_15_MIN = '500';
process.env.BASE_URL = 'https://campusfind.example';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const config = require('../src/config');
const { init } = require('../src/bootstrap');
const { createApp } = require('../src/app');
const listings = require('../src/repo/listings');
const orders = require('../src/repo/orders');
const users = require('../src/repo/users');
const categories = require('../src/repo/categories');

let server; let base;
const RUN = Date.now().toString(36);
const PW = 'Meadow-Lantern-Quartz-7';
const DAY = 86_400_000;

class Client {
  constructor() { this.jar = new Map(); }
  async req(method, url, { form, raw, headers = {} } = {}) {
    const h = { ...headers };
    if (this.jar.size) h.cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    let body;
    if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
    if (raw !== undefined) { h['content-type'] = 'application/json'; body = raw; }
    const res = await fetch(base + url, { method, headers: h, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      this.jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    res.text = await res.text();
    return res;
  }
  get(u) { return this.req('GET', u); }
  async token(u) { return /name="_csrf" value="([^"]+)"/.exec((await this.get(u)).text)[1]; }
  async post(u, form, from = '/register') { return this.req('POST', u, { form: { _csrf: await this.token(from), ...form } }); }
}

async function member(name, tag = name.split(' ')[0].toLowerCase()) {
  const c = new Client();
  const email = `${tag}.${RUN}@campus.test`;
  const r = await c.post('/register', { name, email, password: PW, agree: '1', dob: '1998-05-14' }, '/register');
  assert.equal(r.status, 302, `register ${email}`);
  return { c, email };
}
const ADMIN = { email: `ops.${RUN}@campus.test`, password: 'Quartz-Lantern-Meadow-63' };
let adminReady = false;
async function admin() {
  // The first-run super admin only exists when the database was empty, so make a staff account for this file.
  if (!adminReady) {
    await require('../src/services/auth').createAccount({ name: 'Ops Admin', email: ADMIN.email, password: ADMIN.password, role: 'admin' });
    adminReady = true;
  }
  const c = new Client();
  const r = await c.post('/admin/login', { email: ADMIN.email, password: ADMIN.password, next: '/admin' }, '/admin/login');
  assert.equal(r.status, 302, 'staff login');
  return c;
}
async function newListing(c, over = {}) {
  const r = await c.post('/listings/new', { title: 'Business cards printing', category_id: '1', price_type: 'none', description: 'Fast, cheap printing on campus.', contact: 'Ask me', intent: 'publish', ...over }, '/listings/new');
  assert.equal(r.status, 302, r.text.slice(0, 200));
  return Number(/\/listings\/(\d+)/.exec(r.headers.get('location'))[1]);
}


test.before(async () => {
  await init();
  await new Promise((resolve) => { server = createApp().listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); setTimeout(() => process.exit(0), 200).unref(); });

test('payments are hidden by default: config says so', () => {
  assert.equal(config.payments.visible, false);
});

test('no Pricing or Payments links anywhere in the public layout', async () => {
  const home = (await new Client().get('/')).text;
  assert.doesNotMatch(home, /href="\/pricing"/);
  assert.doesNotMatch(home, /href="\/refunds"/);
  assert.doesNotMatch(home, />Pricing</);
  assert.match(home, /class="tabbar"/);
  assert.match(home, /href="\/lost-found" class="tab/, 'the tab bar shows Lost & found where Pricing was');
  const biz = (await new Client().get('/business')).text;
  assert.doesNotMatch(biz, /GH₵50/);
  assert.match(biz, /free for now/i);
  const sitemap = (await new Client().get('/sitemap.xml')).text;
  assert.doesNotMatch(sitemap, /\/pricing</);
});

test('member payment pages answer 404; Admin > Orders still opens for staff', async () => {
  const { c } = await member('Hidden Payer');
  for (const u of ['/pricing', '/orders', '/orders/1']) assert.equal((await c.get(u)).status, 404, u);
  const id = await newListing(c, { title: 'Desk lamp', category_id: String((await categories.all(true)).find((x) => x.slug !== 'business').category_id) });
  assert.equal((await c.get(`/listings/${id}/promote`)).status, 404);
  const page = (await c.get(`/listings/${id}`)).text;
  assert.doesNotMatch(page, /\/promote"/, 'no Promote button on the owner view');
  assert.doesNotMatch((await c.get('/my/listings')).text, /\/promote"|My orders/);
  const staff = await admin();
  assert.equal((await staff.get('/admin/orders')).status, 200);
});

test('a Business listing goes live straight away while payments are hidden', async () => {
  const { c } = await member('Free Biz');
  const bizId = (await categories.all(true)).find((x) => x.slug === 'business').category_id;
  const id = await newListing(c, { title: `Campus Prints ${RUN}`, category_id: String(bizId), business_type: 'shop' });
  const l = await listings.get(id);
  assert.equal(l.status, 'active');
  assert.ok(!l.awaiting_payment);
  assert.ok((await new Client().get('/business')).text.includes(`/listings/${id}`), 'shown in the directory');
});
