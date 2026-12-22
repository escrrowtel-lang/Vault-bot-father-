'use strict';

class SupportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SupportError';
    this.code = code;
  }
}

const MAX_MESSAGE = 2000;

/**
 * Support tickets between customers and the owner. In-memory until the database is wired.
 * @param {{ clock?: () => Date }} [opts]
 */
function createSupport({ clock = () => new Date() } = {}) {
  let seq = 0;
  const tickets = new Map();

  function open({ customerId, text }) {
    const body = String(text || '').trim();
    if (!body) throw new SupportError('empty', 'Message is empty.');
    if (body.length > MAX_MESSAGE) throw new SupportError('too_long', `Keep it under ${MAX_MESSAGE} characters.`);
    const now = clock();
    const t = {
      id: ++seq,
      customerId: String(customerId),
      status: 'open',
      messages: [{ from: 'customer', text: body, at: now }],
      createdAt: now,
    };
    tickets.set(t.id, t);
    return snapshot(t);
  }

  function reply({ ticketId, text }) {
    const t = tickets.get(Number(ticketId));
    if (!t) throw new SupportError('not_found', 'Ticket not found.');
    if (t.status !== 'open') throw new SupportError('closed', 'Ticket is closed.');
    const body = String(text || '').trim();
    if (!body) throw new SupportError('empty', 'Reply is empty.');
    t.messages.push({ from: 'owner', text: body, at: clock() });
    return snapshot(t);
  }

  function close(ticketId) {
    const t = tickets.get(Number(ticketId));
    if (!t) throw new SupportError('not_found', 'Ticket not found.');
    t.status = 'closed';
    return snapshot(t);
  }

  const get = (id) => (tickets.has(Number(id)) ? snapshot(tickets.get(Number(id))) : null);
  const listOpen = () => [...tickets.values()].filter((t) => t.status === 'open').map(snapshot);

  function snapshot(t) {
    return { ...t, messages: t.messages.map((m) => ({ ...m })) };
  }

  return { open, reply, close, get, listOpen };
}

module.exports = { createSupport, SupportError };
