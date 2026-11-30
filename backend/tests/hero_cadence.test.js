const assert = require('node:assert/strict');
const { HeroService, publicSnapshot } = require('../src/services/hero.service');

assert.equal(HeroService.getRefreshIntervalMs(), 4 * 60 * 60 * 1000);
const seasonOpener = { round_number: 1, last_updated: new Date(), last_race_results: null, source: 'fastf1_classification_v2' };
assert.equal(publicSnapshot(seasonOpener).freshness, 'fresh');
assert.equal(publicSnapshot(seasonOpener).last_race_results, null);
const historic = publicSnapshot({ ...seasonOpener, last_updated: '2024-12-08T12:00:00Z' });
assert.equal(historic.freshness, 'stale');
const legacy = publicSnapshot({ ...seasonOpener, source: 'fastf1_official', track_length_km: 5, last_race_results: {} });
assert.equal(legacy.track_length_km, null);
assert.equal(legacy.last_race_results, null);
console.log('Passed schedule freshness and classification provenance checks');
