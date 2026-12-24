import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerSchema } from '../src/validation.mjs';

test('registration accepts matching password confirmation', () => {
  const parsed = registerSchema.parse({
    email: 'artist@example.com',
    password: 'a-long-development-password',
    confirmPassword: 'a-long-development-password'
  });

  assert.equal(parsed.confirmPassword, parsed.password);
});

test('registration accepts a matching 6-character password', () => {
  const parsed = registerSchema.parse({
    email: 'artist@example.com',
    password: 'abc123',
    confirmPassword: 'abc123'
  });

  assert.equal(parsed.password, 'abc123');
});

test('registration rejects passwords shorter than 6 characters', () => {
  const result = registerSchema.safeParse({
    email: 'artist@example.com',
    password: 'abc12',
    confirmPassword: 'abc12'
  });

  assert.equal(result.success, false);
  assert.match(result.error.issues[0].message, /6 caractères/);
});

test('registration rejects mismatched password confirmation', () => {
  const result = registerSchema.safeParse({
    email: 'artist@example.com',
    password: 'a-long-development-password',
    confirmPassword: 'a-different-development-password'
  });

  assert.equal(result.success, false);
  assert.deepEqual(result.error.issues[0].path, ['confirmPassword']);
  assert.equal(result.error.issues[0].message, 'Les mots de passe ne correspondent pas.');
});
