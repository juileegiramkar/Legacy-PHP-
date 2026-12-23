'use strict';

const $ = (id) => document.getElementById(id);
const NAMES = {
  'carts.create': 'Create cart',
  'carts.show': 'Show cart',
  'carts.items.add': 'Add item',
  'carts.items.remove': 'Remove item',
  'carts.coupon': 'Apply coupon',
  'checkout.quote': 'Price the cart',
  'checkout.create': 'Pay',
  'orders.show': 'Show order',
};
const READS = ['carts.show', 'checkout.quote', 'orders.show'];
const LOG_LIMIT = 60;

let cart = null;
let quote = null;
let flags = {};
let showsPayments = false;
/** Kept while the outcome of a payment is unknown, so trying again is a retry and not a new payment. */
let idempotencyKey = null;
let paying = false;
let finished = false;
let pending = 0;
let queue = Promise.resolve();

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}
const dollars = (amount) => `$${amount}`;
const cents = (amount) => dollars((amount / 100).toFixed(2));
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Calls the shop and records which version answered. */
async function shop(endpoint, method, path, body, headers = {}) {
  const started = performance.now();
  const response = await fetch(`/api${path}`, {
    method,
    headers: { accept: 'application/json', 'content-type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  const servedBy = response.headers.get('x-served-by') ?? 'legacy';
  logRequest(endpoint, servedBy, response, Math.round(performance.now() - started), data);
  return { ok: response.ok, status: response.status, data, servedBy };
}

function logRequest(endpoint, servedBy, response, ms, data) {
  const notes = [response.status, `${ms} ms`];
  if (response.headers.get('idempotent-replayed')) notes.push('repeat of the first answer');
  if (!response.ok) notes.push(data.message);
  const row = element('li', { className: servedBy }, NAMES[endpoint], element('small', { textContent: notes.join(' · ') }));
  row.classList.toggle('failed', !response.ok);
  $('log').prepend(row);
  while ($('log').children.length > LOG_LIMIT) $('log').lastChild.remove();
  const count = $(`count-${servedBy}`);
  count.value = Number(count.value) + 1;
}

/** Runs shopping actions one after another, in the order they were clicked. */
function act(work) {
  document.querySelector('main').ariaBusy = String(++pending > 0);
  queue = queue.then(async () => {
    try {
      await work();
    } catch (error) {
      showResult('bad', 'Could not reach the shop', 'Check that all the services are running, then try again.');
      console.error(error);
    }
    render();
    document.querySelector('main').ariaBusy = String(--pending > 0);
  });
  return queue;
}

/** An action that changes the cart, and so its price. */
const change = (work) =>
  act(async () => {
    $('result').replaceChildren();
    await work();
    await price();
  });

async function newCart() {
  finished = false;
  idempotencyKey = null;
  quote = null;
  $('result').replaceChildren();
  cart = (await shop('carts.create', 'POST', '/carts')).data;
  sessionStorage.setItem('cart', cart.id);
}

async function addItem(productId, quantity = 1) {
  const reply = await shop('carts.items.add', 'POST', `/carts/${cart.id}/items`, { product_id: productId, quantity });
  if (!reply.ok) return showResult('bad', reply.data.message, '');
  cart = reply.data;
}

/** Picks up the cart from before a reload, if it can still be used. */
async function restoreCart() {
  const id = sessionStorage.getItem('cart');
  if (!id) return false;
  const reply = await shop('carts.show', 'GET', `/carts/${id}`);
  if (reply.ok && reply.data.status === 'open') cart = reply.data;
  return cart !== null;
}

async function price() {
  quote = null;
  if (cart.items.length === 0) return;
  const reply = await shop('checkout.quote', 'GET', `/checkout/${cart.id}/quote?state=${$('state').value}`);
  if (reply.ok) quote = reply.data;
}

async function pay(times) {
  idempotencyKey ??= crypto.randomUUID();
  const request = {
    cart_id: cart.id,
    email: 'demo@example.com',
    state: $('state').value,
    payment_method: $('card').value,
  };
  $('result').className = '';
  $('result').replaceChildren('Paying…');
  paying = true;
  render();
  const send = () => shop('checkout.create', 'POST', '/checkout', request, { 'idempotency-key': idempotencyKey });
  const replies = await Promise.all(Array.from({ length: times }, send)).finally(() => (paying = false));

  const orders = new Set(replies.filter((reply) => reply.status === 201).map((reply) => reply.data.id)).size;
  const payments = showsPayments ? await (await fetch(`/demo/payments?cart=${cart.id}`)).json() : null;
  explain(replies, orders, payments);
  const paid = replies.find((reply) => reply.status === 201);
  if (paid) await shop('orders.show', 'GET', `/orders/${paid.data.id}`);

  finished = orders > 0;
  const unknown = replies.some((reply) => reply.status >= 500);
  if (!unknown) idempotencyKey = null;
}

function explain(replies, orders, payments) {
  const version = replies[0].servedBy;
  const who = version === 'service' ? 'The service' : 'PHP';
  const charged = payments?.length ?? orders;
  const total = payments ? cents(payments.reduce((sum, payment) => sum + payment.amount, 0)) : '';

  if (charged > 1) {
    return showResult('bad', `Charged ${charged} times: ${total}`.replace(/: $/, ''), `${who} made ${plural(orders, 'order')} and took ${plural(charged, 'payment')} for one cart.`);
  }
  if (charged === 1 && orders === 0) {
    const next = version === 'service' ? 'Press Pay again to finish the order without a second charge.' : 'Press Pay again and the card is charged a second time.';
    return showResult('bad', `Charged ${total}, but there is no order yet`, `${who} never heard back from Stripe. ${next}`);
  }
  if (orders === 1) {
    const lost = $('card').value.startsWith('pm_stub_drop');
    const detail = lost
      ? 'Stripe’s first answer was lost, and the order still went through without a second charge.'
      : replies.length > 1
        ? `${plural(replies.length, 'request')} arrived together. Only one was allowed to pay.`
        : `${who} took the payment.`;
    return showResult(version === 'service' ? '' : 'php', `1 order, 1 payment${total && `: ${total}`}`, detail);
  }
  const failure = replies.find((reply) => !reply.ok);
  showResult(version === 'service' ? '' : 'php', failure.data.message, failure.status === 402 ? 'Nothing was charged. The cart is still open.' : '');
}

function showResult(kind, title, detail) {
  $('result').className = kind;
  $('result').replaceChildren(element('strong', { textContent: title }), detail);
  $('result').scrollIntoView({ block: 'nearest' });
}

async function setFlags(changes) {
  const response = await fetch('/demo/flags', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(changes),
  });
  if (response.ok) flags = await response.json();
  renderFlags();
}

const preset = (name) =>
  Object.fromEntries(Object.keys(NAMES).map((endpoint) => [endpoint, name === 'service' || (name === 'reads' && READS.includes(endpoint)) ? 100 : 0]));

function render() {
  const open = cart && !finished && !paying;
  const lines = (cart?.items ?? []).map((item) =>
    element(
      'li',
      {},
      element('span', {}, item.name, element('small', { textContent: `${item.quantity} × ${dollars(item.unit_price)}` })),
      element('b', { textContent: dollars(item.line_total) }),
      element('button', {
        textContent: 'Remove',
        ariaLabel: `Remove ${item.name}`,
        disabled: !open,
        onclick: () =>
          change(async () => {
            const reply = await shop('carts.items.remove', 'DELETE', `/carts/${cart.id}/items/${item.id}`);
            if (reply.ok) cart = reply.data;
          }),
      }),
    ),
  );
  $('lines').replaceChildren(...(lines.length ? lines : [element('li', { className: 'empty', textContent: 'Add a product to get started.' })]));

  const rows = quote
    ? [
        ['Subtotal', dollars(quote.subtotal)],
        ...(quote.coupon_code ? [[`Coupon ${quote.coupon_code}`, `−${dollars(quote.discount)}`]] : []),
        ['Tax', dollars(quote.tax)],
        ['Shipping', quote.shipping === '0.00' ? 'Free' : dollars(quote.shipping)],
        ['Total', dollars(quote.total)],
      ]
    : [];
  $('totals').replaceChildren(...rows.flatMap(([name, value]) => [element('dt', { textContent: name }), element('dd', { textContent: value })]));

  for (const button of document.querySelectorAll('#products button')) button.disabled = !open;
  for (const id of ['state', 'coupon', 'card']) $(id).disabled = !open;
  // The shop can swap a coupon but not take it off again.
  $('coupon').value = cart?.coupon_code ?? '';
  $('coupon').options[0].disabled = Boolean(cart?.coupon_code);
  $('pay').disabled = $('pay-five').disabled = !open || !quote;
  $('pay').textContent = quote ? `Pay ${dollars(quote.total)}` : 'Pay';
  $('new-cart').disabled = !cart || paying;
}

function renderFlags() {
  for (const [endpoint, percent] of Object.entries(flags)) {
    $(`flag-${endpoint}`).value = percent;
    $(`percent-${endpoint}`).value = `${percent}%`;
  }
  for (const button of document.querySelectorAll('[data-preset]')) {
    const wanted = preset(button.dataset.preset);
    button.ariaPressed = String(Object.keys(NAMES).every((endpoint) => flags[endpoint] === wanted[endpoint]));
  }
}

async function start() {
  const setup = await (await fetch('/demo/setup')).json();
  flags = setup.flags;
  showsPayments = setup.showsPayments;
  if (!showsPayments) document.querySelector('option[data-stub]').remove();

  $('products').replaceChildren(
    ...setup.products.map((product) => {
      const tiers = (product.tiers ?? []).map((tier) => `${tier.quantity}+ ${dollars(tier.price)}`).join(', ');
      return element(
        'li',
        {},
        element('span', {}, product.name, element('small', { textContent: tiers ? `${dollars(product.price)}, ${tiers}` : dollars(product.price) })),
        element('button', {
          textContent: 'Add',
          ariaLabel: `Add ${product.name}`,
          onclick: () => change(() => addItem(product.id)),
        }),
      );
    }),
  );
  $('flags').replaceChildren(
    ...Object.keys(NAMES).map((endpoint) =>
      element(
        'label',
        { className: 'flag' },
        NAMES[endpoint],
        element('input', {
          type: 'range',
          id: `flag-${endpoint}`,
          max: 100,
          step: 5,
          oninput: (event) => ($(`percent-${endpoint}`).value = `${event.target.value}%`),
          onchange: (event) => setFlags({ [endpoint]: Number(event.target.value) }),
        }),
        element('output', { id: `percent-${endpoint}` }),
      ),
    ),
  );
  renderFlags();

  for (const button of document.querySelectorAll('[data-preset]')) button.onclick = () => setFlags(preset(button.dataset.preset));
  $('state').onchange = () => change(() => {});
  $('coupon').onchange = () => {
    const code = $('coupon').value;
    change(async () => {
      const reply = await shop('carts.coupon', 'POST', `/carts/${cart.id}/coupon`, { code });
      if (reply.ok) cart = reply.data;
      else showResult('bad', reply.data.message, '');
    });
  };
  $('card').onchange = () => (idempotencyKey = null);
  $('pay').onclick = () => act(() => pay(1));
  $('pay-five').onclick = () => act(() => pay(5));
  $('new-cart').onclick = () => act(newCart);

  await change(async () => {
    if (await restoreCart()) return;
    await newCart();
    await addItem(1, 6);
    await addItem(3);
  });
}

start().catch((error) => {
  console.error(error);
  showResult('bad', 'The demo could not start', 'Check that all the services are running, then reload.');
});
