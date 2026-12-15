import csv, os, shutil, statistics, sys, tempfile, unittest
from pathlib import Path
from unittest import mock
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import build_data

HINT = 'missing the names table and Hospital General Information'
TOP = ['meta', 'national', 'model', 'presets', 'hospitals', 'gapHist', 'content']

@unittest.skipUnless(build_data.NAMES.exists() or build_data.HGI.exists(), HINT)
class T(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out = build_data.build()
    def test_top_keys(self):
        self.assertEqual(list(self.out.keys()), TOP)
    def test_n_clean(self):
        self.assertEqual(self.out['meta']['nClean'], len(self.out['hospitals']))
    def test_meta_rules_come_from_clean(self):
        from ap import clean
        self.assertEqual(self.out['meta']['rules'], clean.rules())
        self.assertEqual(self.out['meta']['rules']['alos'], [2, 15])
    def test_cross_check(self):
        h = self.out['meta']['crossCheck']['hcris']
        m = self.out['meta']['crossCheck']['medpac']
        self.assertAlmostEqual(h['ma'], m['ma'], delta=0.2)
        self.assertAlmostEqual(h['ffs'], m['ffs'], delta=0.2)
    def test_each_shown_value_is_rounded_once(self):
        # The page rounds a share to a whole percent and a stay to a tenth (JS toFixed: exact binary value, ties up).
        # Published at DATA_DP decimals, every shown value must equal the full-precision value rounded once.
        from decimal import Decimal, ROUND_HALF_UP
        def shown(x, dp, mul=1):
            return Decimal(x * mul).quantize(Decimal(1).scaleb(-dp), rounding=ROUND_HALF_UP)
        latest = self.out['meta']['latestFy']
        ds = build_data.classify(build_data.load_extract())
        full = {(d['fy'], d['ccn']): d for d in ds if d['reason'] is None}
        fys = self.out['meta']['trendFys']
        checks = [('occ', 'occ', 0, 100), ('ma', 'ma_share', 0, 100), ('maAlos', 'ma_alos', 1, 1), ('ffsAlos', 'ffs_alos', 1, 1)]
        bad = []
        for h in self.out['hospitals']:
            d = full[(latest, h['id'])]
            bad += [(h['id'], k) for k, fk, dp, mul in checks if shown(h[k], dp, mul) != shown(d[fk], dp, mul)]
            for fy, t in zip(fys, h['trend']):
                if t:
                    f = full[(fy, h['id'])]
                    bad += [(h['id'], fy, i) for i, (fk, dp, mul) in enumerate((('ma_share', 0, 100), ('ma_alos', 1, 1), ('ffs_alos', 1, 1)))
                            if shown(t[i], dp, mul) != shown(f[fk], dp, mul)]
        self.assertEqual(bad, [])
    def test_line_8_to_12_only_hospital_included(self):
        self.assertIn('670025', {h['id'] for h in self.out['hospitals']})
    def test_committed_equals_fresh(self):
        with open(build_data.OUT_PATH, encoding='utf-8') as f:
            self.assertEqual(f.read(), build_data.dump(self.out))
    def test_hospital_bounds(self):
        fys = set(self.out['meta']['trendFys'])
        for h in self.out['hospitals']:
            self.assertTrue(0 <= h['ma'] <= 1, h['id'])
            self.assertTrue(2 <= h['maAlos'] <= 15, h['id'])
            self.assertEqual(len(h['trend']), len(fys), h['id'])
            self.assertTrue(all(t is None or len(t) == 3 for t in h['trend']), h['id'])
    def test_ranges_cover_hospitals(self):
        rg = self.out['model']['ranges']
        for h in self.out['hospitals']:
            self.assertTrue(rg['beds'][0] <= h['beds'] <= rg['beds'][1], h['id'])
            self.assertTrue(rg['dis'][0] <= h['dis'] <= rg['dis'][1], h['id'])
            if not h['occFlag']:
                self.assertTrue(rg['occ'][0] <= h['occ'] <= rg['occ'][1], (h['id'], h['occ']))
    def test_ma_stays_derived_from_content(self):
        sept = self.out['content']['medpac']['sept']
        self.assertEqual(self.out['national']['context']['maStays2023'],
                         round(sept['staysPer1000']['ma']['ach'] / 1000 * sept['sampleMillions']['ma'] * 1e6))
    def test_assumption_quotes_median_occupancy_from_the_data(self):
        fill = next(a for a in self.out['content']['assumptions'] if a['key'] == 'fill')
        # Occupancies flagged as implausible are not shown and stay out of the median.
        med = statistics.median(h['occ'] for h in self.out['hospitals'] if not h['occFlag'])
        self.assertNotIn('{', fill['why'])
        self.assertIn(f'is {med * 100:.1f}%', fill['why'])
    def test_side_quotes_irf_use_from_medpac_json(self):
        sept = self.out['content']['medpac']['sept']
        rate = sept['staysPer1000']
        it = next(i for items in self.out['content']['sides'].values() for i in items if i['key'] == 'irf-use-narrower')
        self.assertNotIn('{', it['text'])
        self.assertIn(f"({rate['ma']['irf']} vs {rate['ffs']['irf']} stays per 1,000 in {sept['year']})", it['text'])
    def test_hospital_discharge_counts_are_annual(self):
        rows = {(r['ccn']): r for r in build_data.load_extract() if int(r['fy']) == self.out['meta']['latestFy']}
        scaled = [h for h in self.out['hospitals'] if 'periodDays' in h]
        self.assertTrue(scaled, 'some FY reports are not a year long')
        for h in self.out['hospitals']:
            self.assertTrue(all(isinstance(h[k], int) for k in ('dis', 'maDis', 'ffsDis')), h['id'])
            r = rows[h['id']]
            k = 365 / float(r['period_days']) if 'periodDays' in h else 1
            self.assertEqual(h['dis'], round(float(r['tot_disch']) * k), h['id'])
            self.assertEqual(h['maDis'], round(float(r['ma_disch']) * k), h['id'])
            self.assertEqual(h['ffsDis'], round(float(r['ffs_disch']) * k), h['id'])
        lo, hi = self.out['meta']['rules']['yearDays']
        for h in scaled:
            self.assertFalse(lo <= h['periodDays'] <= hi, h['id'])
    def test_teaching_badge_and_academic_preset(self):
        t = self.out['meta']['rules']['teachFte']
        rows = {(r['ccn']): r for r in build_data.load_extract() if int(r['fy']) == self.out['meta']['latestFy']}
        for h in self.out['hospitals']:
            self.assertEqual(h['teach'], float(rows[h['id']]['resid_fte'] or 0) >= t, h['id'])
        academic = next(p for p in self.out['presets'] if p['id'] == 'academic')
        self.assertEqual(academic['note'], '600 or more beds with residents')
    def test_assumption_values_are_filled_from_the_model_and_medpac_json(self):
        a = {x['key']: x for x in self.out['content']['assumptions']}
        self.assertEqual([a[k]['value'] for k in ('t0', 't1', 'cvar', 'rate', 'cm')], ['2.5 days', '1.0 day', '$800', '$2,500', '$4,500'])
        self.assertEqual(a['mix']['value'], 'Home 65%, home health 17%, skilled nursing 15%, inpatient rehabilitation 3%')
        self.assertIn("From MedPAC's 2023 data: 65, 17 and 15 percent", a['mix']['why'])
        self.assertIn('(5 percent in traditional Medicare)', a['mix']['why'])
        for x in a.values():
            self.assertNotIn('{', x['value'] + x['why'], x['key'])

    def test_presets(self):
        self.assertEqual([p['id'] for p in self.out['presets']], ['community', 'regional', 'academic'])
    def test_national_series(self):
        self.assertEqual([s['fy'] for s in self.out['national']['series']], self.out['meta']['trendFys'])
    def test_check_data_flag_marks_but_keeps(self):
        hs = self.out['hospitals']
        flagged = [h for h in hs if 'checkData' in h]  # any count, including none, after a refresh
        self.assertTrue(all(h['checkData'] is True for h in flagged))  # omitted, never false
        self.assertEqual(self.out['meta']['nClean'], len(hs))  # flagged hospitals stay in the list and the count
    def test_exclusions_sum(self):
        m = self.out['meta']
        self.assertEqual(sum(m['exclusions'].values()) + m['nClean'], m['nAcute'])

class NamesTableTest(unittest.TestCase):
    RAW = 'Facility ID,Facility Name,City/Town,State\n010001,SOUTHEAST HEALTH MEDICAL CENTER,DOTHAN,AL\n999999,ELSEWHERE,X,AL\n'

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.raw = self.tmp / 'hgi.csv'
        self.table = self.tmp / 'names.csv'
        self.raw.write_text(self.RAW, encoding='utf-8-sig')

    def patched(self):
        return mock.patch.multiple(build_data, HGI=self.raw, NAMES=self.table)

    def test_table_is_the_raw_names_for_extract_ccns_only(self):
        with self.patched():
            rows = build_data.names_rows(build_data.read_raw_hgi(), {'010001', '020002'})
        self.assertEqual(rows, [{'ccn': '010001', 'name': 'SOUTHEAST HEALTH MEDICAL CENTER', 'city': 'DOTHAN'}])

    def test_committed_table_is_preferred_over_the_raw_file(self):
        self.table.write_text('ccn,name,city\n010001,PINNED NAME,PINNED CITY\n', encoding='utf-8')
        with self.patched():
            self.assertEqual(build_data.load_names()['010001']['name'], 'PINNED NAME')

    def test_raw_file_is_the_fallback_when_the_table_is_missing(self):
        with self.patched():
            got = build_data.load_names()
        self.assertEqual(got['010001'], {'ccn': '010001', 'name': 'SOUTHEAST HEALTH MEDICAL CENTER', 'city': 'DOTHAN'})

    def test_neither_present_fails_with_a_hint(self):
        self.raw.unlink()
        with self.patched(), self.assertRaises(SystemExit) as e:
            build_data.load_names()
        self.assertIn('--refresh-names', str(e.exception))

    def test_a_table_missing_hospitals_the_raw_file_lists_fails_when_the_raw_file_is_here(self):
        self.table.write_text('ccn,name,city\n999999,ELSEWHERE,X\n', encoding='utf-8')
        with self.patched(), self.assertRaises(SystemExit) as e:
            build_data.check_names_table(build_data.load_names(), {'010001', '999999', '020002'})
        self.assertIn('--refresh-names', str(e.exception))
        self.assertIn('1 hospital', str(e.exception))

    def test_a_renamed_hospital_fails_too(self):
        self.table.write_text('ccn,name,city\n010001,OLD NAME,DOTHAN\n', encoding='utf-8')
        with self.patched(), self.assertRaises(SystemExit) as e:
            build_data.check_names_table(build_data.load_names(), {'010001'})
        self.assertIn('010001', str(e.exception))

    def test_without_the_raw_file_the_table_is_trusted(self):
        self.table.write_text('ccn,name,city\n999999,ELSEWHERE,X\n', encoding='utf-8')
        self.raw.unlink()
        with self.patched():
            build_data.check_names_table(build_data.load_names(), {'010001', '999999'})  # no error

    def test_write_then_load_round_trips(self):
        rows = [{'ccn': '010001', 'name': 'A "QUOTED", NAME', 'city': 'X'}]
        with self.patched():
            build_data.write_names(rows)
            self.assertEqual(build_data.load_names(), {'010001': rows[0]})


@unittest.skipUnless(build_data.NAMES.exists() and build_data.HGI.exists(), 'needs data/raw/hospital_general_info')
class CommittedNamesTableTest(unittest.TestCase):
    def test_committed_table_matches_the_pinned_raw_file(self):
        ccns = {r['ccn'] for r in build_data.load_extract()}
        table = build_data.load_names()
        self.assertEqual(build_data.stale_names(table, build_data.read_raw_hgi(), ccns), ([], []),
                         'stale: run python3 -I pipeline/build_data.py --refresh-names')
        self.assertEqual(len(table), len(build_data.names_rows(build_data.read_raw_hgi(), ccns)), 'no extra rows')


class AssumptionFormatTest(unittest.TestCase):
    def test_days_and_percents(self):
        self.assertEqual(build_data.fmt_days(2.5), '2.5 days')
        self.assertEqual(build_data.fmt_days(1.0), '1.0 day')
        self.assertEqual(build_data.fmt_days(1.5), '1.5 days')
        self.assertEqual(build_data.fmt_days(1.04), '1.0 day')  # the label follows the number shown
        self.assertEqual(build_data.fmt_pct_number(0.65), '65')
        self.assertEqual(build_data.fmt_pct_number(0.025), '2.5')
        self.assertEqual(build_data.fmt_pct_number(0.07), '7')

    def test_the_content_file_types_no_number_the_build_computes(self):
        import json
        raw = {a['key']: a for a in json.loads((build_data.CONTENT_DIR / 'assumptions.json').read_text(encoding='utf-8'))}
        self.assertEqual(raw['t0']['value'], '{t0Days}')
        self.assertEqual(raw['t1']['value'], '{t1Days}')
        for k in ('cvar', 'rate', 'cm'):
            self.assertEqual(raw[k]['value'], '{%s}' % k)
        self.assertNotRegex(raw['mix']['value'], r'\d')


class DeriveMaStaysTest(unittest.TestCase):
    def test_follows_the_cited_numbers(self):
        m = {'sept': {'staysPer1000': {'ma': {'ach': 100}}, 'sampleMillions': {'ma': 10}}}
        self.assertEqual(build_data.derive_ma_stays(m), 1_000_000)

if __name__ == '__main__':
    unittest.main()
