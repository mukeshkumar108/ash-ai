import { expect, test } from '@playwright/test';

import { ownsObject, userObjectPrefix } from '../../lib/object-ownership';

test('a person can only name their own objects', () => {
  expect(ownsObject('ann', `${userObjectPrefix('ann')}lease.pdf`)).toBe(true);
  expect(ownsObject('ann', 'u/bob/lease.pdf')).toBe(false);
  expect(ownsObject('ann', 'u/annabel/lease.pdf')).toBe(false);
  expect(ownsObject('ann', 'u/ann/../bob/lease.pdf')).toBe(false);
  expect(ownsObject('ann', 'voice/abc/turn-1.mp3')).toBe(false);
  expect(ownsObject('ann', undefined)).toBe(false);
});
