/**
 * In-memory user store — dùng cho Pact provider states + E2E.
 * (Lab nâng cao: thay bằng PostgreSQL + Testcontainers — xem README.)
 */

const users = new Map([
  ['42', { id: '42', name: 'Ada Lovelace', email: 'ada@example.com' }],
  ['7', { id: '7', name: 'Grace Hopper', email: 'grace@example.com' }],
]);

export function getUser(id) {
  return users.get(String(id)) ?? null;
}

export function listUsers() {
  return [...users.values()];
}

/** Dùng cho Pact `given('user 42 exists')` etc. */
export function seedUser(user) {
  users.set(String(user.id), user);
  return user;
}

export function resetUsers() {
  users.clear();
  seedUser({ id: '42', name: 'Ada Lovelace', email: 'ada@example.com' });
  seedUser({ id: '7', name: 'Grace Hopper', email: 'grace@example.com' });
}
