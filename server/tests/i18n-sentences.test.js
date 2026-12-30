import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import mn from '../../src/i18n/mn.js';
import { SENTENCES, translateSentence } from '../../src/i18n/sentences.js';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('every sentence template has a Mongolian translation with the same values', () => {
  const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const template of SENTENCES) {
    assert.ok(mn[template], `no translation: ${template}`);
    assert.deepEqual(names(mn[template]), names(template), template);
  }
});

test('sentences the server writes with values filled in are translated', () => {
  assert.equal(translateSentence('Vehicle 4402 УБЕ insurance expires in 24 days.', mn), '4402 УБЕ машины даатгал 24 хоногийн дараа дуусна.');
  assert.equal(translateSentence('Cannot start a trip that is already Completed', mn), 'Рейсийг эхлүүлэх боломжгүй. Одоогийн төлөв: Дууссан');
  assert.match(translateSentence('Regular Service booked for 8821 УБА at Налайх төв (₮5000)', mn), /^8821 УБА: Тогтмол үйлчилгээ .*Налайх төв.*₮5000/);
  const trip = translateSentence('Trip TRIP-1016 scheduled: 8821 УБА assigned to Г.Төмөр (Агуулах (хойд) -> Дархан)', mn);
  assert.match(trip, /TRIP-1016.*8821 УБА.*Г\.Төмөр.*Агуулах \(хойд\) → Дархан/);
  assert.equal(translateSentence('Fuel refill 50L (Diesel) at МСС', mn), 'Шатахуун дүүргэлт 50 л (Дизель), МСС');
  assert.equal(translateSentence('Fuel refill 50L (Diesel)', mn), 'Шатахуун дүүргэлт 50 л (Дизель)');
  assert.equal(translateSentence('Regular Service: Тос солих at Налайх', mn), 'Тогтмол үйлчилгээ: Тос солих, Налайх');
  assert.equal(translateSentence('My note: meet at noon', mn), undefined);
  assert.equal(translateSentence('Some other text', mn), undefined);
  assert.equal(translateSentence(undefined, mn), undefined);
});

// The server's wording and the templates must change together, or the app shows English again.
test('the fixed parts of each server sentence still exist in the server source', () => {
  const source = ['controllers/notificationController.js', 'controllers/tripController.js', 'controllers/maintenanceController.js', 'controllers/fuelController.js', 'services/tripLifecycle.js'].map(read).join('\n')
    .replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '{}');
  for (const template of SENTENCES.filter((s) => !s.startsWith('Request failed'))) {
    assert.ok(source.includes(template.replace(/\{\w+\}/g, '{}')), `not in the server source: ${template}`);
  }
});
