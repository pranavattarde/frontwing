const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');
const {
  createInsights,
  pace,
  sampleLap,
  sampleRace,
  teams,
  calendarOrder
} = require('../src/services/insights');

const buckets = Array.from({ length: 50 }, (_, i) => ({
  speed: 180 + i,
  throttle: i < 30 ? 95 : 80,
  brake: i >= 40
}));

test('historical intervals fill eligible laps only, with one vote per lap and database corrections first', () => {
  const request = { sid: '2025_bahrain_gp_race', id: 'max_verstappen', code: 'VER', numbers: [22, 13] };
  const points = sampleRace(request, [{ lap: 22, buckets }]);
  assert.equal(points.length, 2);
  assert.equal(points[0].full, 60);
  assert.equal(points[1].bundled, true);
  assert.equal(points[1].brake, (100 * 18) / 52);
  assert.equal(sampleRace({ ...request, numbers: [] }, []).length, 0);
  assert.equal(sampleRace({ ...request, sid: 'unavailable' }, []).length, 0);
  assert.equal(
    sampleRace({ ...request, numbers: Array.from({ length: 90 }, (_, i) => i + 1) }, []).length,
    5
  );
});

test('classifications use calendar order without overwriting original race identities', () => {
  const rows = [
    { session_id: 'first', year: 2026, name: 'Earlier GP', round: 4 },
    { session_id: 'second', year: 2026, name: 'Later GP', round: 5 }
  ];
  const calendar = {
    gps: [
      { name: 'Later GP', year: 2026, round: 3 },
      { name: 'Earlier GP', year: 2025, round: 8 }
    ]
  };
  const result = calendarOrder(rows, calendar);
  assert.equal(result[0].session_id, 'second');
  assert.equal(result[0].archive_round, 5);
  assert.equal(result[1].round, 4);
  assert.equal(rows[1].round, 5);
  assert.deepEqual(calendarOrder(rows, null), rows);
});

test('pace and dispersion use matching-lap percentages and minimum coverage', () => {
  assert.deepEqual(pace([{ deltas: [-1, 0, 0, 1, 6] }]), { laps: 5, pace_pct: 0, consistency_pct: 1 });
  assert.equal(pace([{ deltas: [-1, -1, -2] }]).pace_pct, -1);
  assert.equal(pace([{ deltas: [-1, -1, -2] }]).consistency_pct, null);
  assert.equal(pace([{ deltas: [-1, -1] }]).pace_pct, null);
});

test('raw and downsampled laps use the same bucket definition and missing channels stay missing', () => {
  const raw = buckets.flatMap((b, i) => [
    [i * 2, i, b.speed, b.throttle, Number(b.brake)],
    [i * 2 + 1, i + 0.5, b.speed, b.throttle, 0]
  ]);
  const expected = { full: 60, brake: 20, peak: 229 };
  assert.deepEqual(sampleLap({ buckets }), expected);
  assert.deepEqual(sampleLap({ raw }), expected);
  assert.equal(sampleLap({ buckets: buckets.slice(0, 10) }), null);
  assert.equal(sampleLap({ buckets: buckets.map((p) => ({ ...p, brake: null })) }), null);
  assert.equal(sampleLap({ buckets: buckets.map((p) => ({ ...p, throttle: 110 })) }), null);
});

test('team aliases keep Racing Bulls separate from Red Bull and preserve the event roster', () => {
  const rows = ['red_bull', 'red_bull_racing', 'rb_f1_team', 'racing_bulls'].map((team_id, i) => ({
    session_id: 'race',
    year: 2026,
    team_id,
    team: team_id,
    code: ['VER', 'HAD', 'LAW', 'LIN'][i],
    points: [25, 15, 10, 8][i],
    position: [1, 3, 5, 6][i],
    deltas: [i, i, i]
  }));
  const [redBull, racingBulls] = teams(rows);
  assert.equal(redBull.points, 40);
  assert.equal(redBull.races, 1);
  assert.equal(redBull.podiums, 2);
  assert.deepEqual(
    racingBulls.rounds[0].drivers.map((d) => d.code),
    ['LAW', 'LIN']
  );
});

test('single-flight cache retries failures and does not silently switch seasons or drivers', async () => {
  let calls = 0;
  const read = createInsights({
    query: async () => {
      if (++calls === 1) throw Error('busy');
      return { rows: [{ year: 2025, code: 'VER', driver_name: 'Max Verstappen' }] };
    }
  });
  await assert.rejects(() => read('teams', {}), /busy/);
  assert.deepEqual(await Promise.all([read('dna', { driver: 'XYZ' }), read('teams', { year: 2024 })]), [
    null,
    null
  ]);
  assert.equal(calls, 2);
});

test(
  'PostgreSQL season archive handles team changes, legacy IDs, pit laps and sparse telemetry',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      // An isolated search path prevents fixture writes to persistent tables.
      await client.query(`
        BEGIN;
        SET LOCAL search_path=pg_temp;
        CREATE TEMP TABLE circuits(id text,name text);
        CREATE TEMP TABLE races(id text,year int,round int,name text,circuit_id text);
        CREATE TEMP TABLE sessions(id text PRIMARY KEY,race_id text,type text,date date,data_revision int);
        CREATE TEMP TABLE drivers(id text,first_name text,last_name text,code text);
        CREATE TEMP TABLE constructors(id text,name text);
        CREATE TEMP TABLE race_results(id serial,session_id text,driver_id text,constructor_id text,
          position int,grid_position int,points numeric,created_at date DEFAULT CURRENT_DATE);
        CREATE TEMP TABLE laps(session_id text,driver_id text,lap_number int,lap_time_ms int,
          is_valid boolean,is_pit_out_lap boolean,compound text);
        CREATE TEMP TABLE stints(session_id text,driver_id text,stint_number int,start_lap int);
        CREATE TEMP TABLE lap_evidence(session_id text,driver text,lap int,timing jsonb,car boolean,samples jsonb);
        CREATE TEMP TABLE telemetry_metadata(session_id text,driver_id text,lap_number int,sample_data jsonb);
        INSERT INTO constructors VALUES ('a','Alpha'),('b','Beta');
        INSERT INTO circuits VALUES ('track','Circuit');
        INSERT INTO races SELECT y::text,y,1,'Grand Prix','track' FROM generate_series(2022,2025) y;
        INSERT INTO sessions SELECT id,id,'Race',CURRENT_DATE,1 FROM races;
        INSERT INTO sessions VALUES ('sprint','2025','Sprint',CURRENT_DATE,1);
        INSERT INTO drivers SELECT n::text,'Test',n::text,'D'||n FROM generate_series(1,5) n;
        INSERT INTO drivers VALUES ('alias','Test','One','D1');
        INSERT INTO race_results(session_id,driver_id,constructor_id,position,grid_position,points)
          SELECT s.id,CASE WHEN n=1 THEN 'alias' ELSE n::text END,
          CASE WHEN n=1 AND s.id='2025' THEN 'b' ELSE 'a' END,n,n,26-n
          FROM sessions s CROSS JOIN generate_series(1,5) n;
        INSERT INTO laps SELECT id,n::text,i,100000+(n-3)*500,true,
          n=1 AND i=4,CASE WHEN n=1 AND i=5 THEN 'WET' ELSE 'MEDIUM' END
          FROM sessions CROSS JOIN generate_series(1,5) n CROSS JOIN generate_series(1,12) i;
        INSERT INTO lap_evidence VALUES ('2025','D1',6,'{"in":true}',false,NULL);
        UPDATE laps SET lap_time_ms=170000 WHERE driver_id='1' AND lap_number=7;
      `);
      await client.query("INSERT INTO telemetry_metadata VALUES ('2025','1',8,$1)", [
        JSON.stringify(buckets)
      ]);
      // Production uses a connection pool. Serialize the three seasonal
      // reads on this test's one connection to share its temporary tables.
      let previous = Promise.resolve();
      const read = createInsights({
        query(...args) {
          previous = previous.then(() => client.query(...args));
          return previous;
        }
      });
      const result = await read('dna', { driver: 'D1' });
      assert.deepEqual(
        result.seasons.map((s) => s.year),
        [2025, 2024, 2023]
      );
      const [latest, prior] = result.seasons;
      assert.equal(latest.races, 1);
      assert.equal(latest.laps, 6);
      assert.equal(latest.pace_pct, -1);
      assert.equal(latest.rounds[0].team, 'Beta');
      assert.equal(prior.rounds[0].team, 'Alpha');
      assert.equal(latest.full_throttle_pct, 60);
      assert.equal(prior.full_throttle_pct, null);
      const table = await read('teams', { year: 2025 });
      assert.equal(table.teams.find((t) => t.id === 'b').points, 25);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  }
);
